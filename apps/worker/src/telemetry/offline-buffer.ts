/**
 * Bounded Local Offline Telemetry Buffer
 *
 * Persists unsent `AgentTelemetryReport` snapshots in an owner-only (`0600`) regular file
 * (rejecting symlinks) so health breaches and recoveries captured while the device is offline
 * or disconnected survive temporary network drops and agent restarts, flushing cleanly in
 * chronological order with fresh replay-protected signatures on reconnect.
 */

import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replace-file.ts';
import type { AgentTelemetryReport } from '../../../../packages/shared/src/index.ts';

export interface OfflineTelemetryBufferOptions {
  /** Optional `0600` file path for durable persistence across restarts. In-memory if omitted. */
  filePath?: string;
  /** Maximum buffered reports retained (default: 64). */
  maxItems?: number;
  /** Maximum age of buffered reports in milliseconds before pruning (default: 1 hour). */
  maxAgeMs?: number;
  now?: () => number;
}

interface PersistedBufferPayload {
  schemaVersion: '1.0';
  lastSequenceNumber: number;
  items: AgentTelemetryReport[];
}

export class OfflineTelemetryBuffer {
  private readonly filePath?: string;
  private readonly maxItems: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;
  private sequenceNumber = 0;
  private items: AgentTelemetryReport[] = [];

  constructor(options: OfflineTelemetryBufferOptions = {}) {
    this.filePath = options.filePath ? path.resolve(options.filePath) : undefined;
    this.maxItems = Math.max(2, Math.min(512, options.maxItems ?? 64));
    this.maxAgeMs = Math.max(10_000, options.maxAgeMs ?? 60 * 60_000);
    this.now = options.now ?? (() => Date.now());
    if (this.filePath && fs.existsSync(this.filePath)) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.filePath) return;
    const st = fs.lstatSync(this.filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('TELEMETRY_BUFFER_SYMLINK_DENIED: Buffer path must be a regular non-symlink file.');
    }
    if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
      throw new Error('TELEMETRY_BUFFER_INSECURE_PERMISSIONS: Buffer file must have 0600 permissions.');
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedBufferPayload>;
      if (typeof parsed.lastSequenceNumber === 'number' && Number.isSafeInteger(parsed.lastSequenceNumber) && parsed.lastSequenceNumber > 0) {
        this.sequenceNumber = parsed.lastSequenceNumber;
      }
      if (Array.isArray(parsed.items)) {
        this.items = parsed.items.filter(item => item && typeof item.sampledAt === 'string' && typeof item.sequenceNumber === 'number');
        this.pruneExpired();
      }
    } catch {
      // Corrupt partial file resets buffer cleanly without crashing monitoring
      this.items = [];
    }
  }

  /** Readings stay in memory when the disk is full or the file is busy: monitoring must go on exactly then. */
  private saveToDisk(): void {
    try { this.writeFile(); } catch (error) {
      if (error instanceof Error && error.message.startsWith('TELEMETRY_BUFFER_SYMLINK_DENIED')) throw error;
    }
  }

  private writeFile(): void {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fs.existsSync(this.filePath) && fs.lstatSync(this.filePath).isSymbolicLink()) {
      throw new Error('TELEMETRY_BUFFER_SYMLINK_DENIED: Refusing to write telemetry buffer through a symlink.');
    }
    const payload: PersistedBufferPayload = {
      schemaVersion: '1.0',
      lastSequenceNumber: this.sequenceNumber,
      items: this.items,
    };
    const tmpPath = `${this.filePath}.${process.pid}.${this.now()}.tmp`;
    const fd = fs.openSync(tmpPath, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(payload), 'utf8');
      fs.fsyncSync(fd);
    } catch (error) {
      fs.rmSync(tmpPath, { force: true });
      throw error;
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(tmpPath, 0o600);
    replaceFile(tmpPath, this.filePath);
  }

  public pruneExpired(nowMs = this.now()): number {
    const before = this.items.length;
    this.items = this.items.filter(item => {
      const sampledMs = Date.parse(item.sampledAt);
      return Number.isFinite(sampledMs) && nowMs - sampledMs <= this.maxAgeMs;
    });
    return before - this.items.length;
  }

  public nextSequenceNumber(): number {
    this.sequenceNumber += 1;
    return this.sequenceNumber;
  }

  public getLastSequenceNumber(): number {
    return this.sequenceNumber;
  }

  public size(): number {
    return this.items.length;
  }

  public enqueue(report: Omit<AgentTelemetryReport, 'sequenceNumber'> & { sequenceNumber?: number }): AgentTelemetryReport {
    const nowMs = this.now();
    this.pruneExpired(nowMs);
    const seq = report.sequenceNumber && report.sequenceNumber > this.sequenceNumber
      ? (this.sequenceNumber = report.sequenceNumber)
      : this.nextSequenceNumber();

    const full: AgentTelemetryReport = {
      ...report,
      sequenceNumber: seq,
    };
    this.items.push(full);
    if (this.items.length > this.maxItems) {
      this.items.splice(0, this.items.length - this.maxItems);
    }
    this.saveToDisk();
    return full;
  }

  /**
   * Returns up to `limit` buffered reports in chronological order, marking previously failed
   * reports (`index < items.length - 1` or retried) with `buffered: true`.
   */
  public peekBatch(limit = 16, nowMs = this.now()): AgentTelemetryReport[] {
    const pruned = this.pruneExpired(nowMs);
    if (pruned > 0) this.saveToDisk();
    return this.items.slice(0, Math.max(1, limit)).map(item => ({ ...item }));
  }

  public markAllRemainingBuffered(): void {
    let changed = false;
    for (const item of this.items) {
      if (!item.buffered) {
        item.buffered = true;
        changed = true;
      }
    }
    if (changed) this.saveToDisk();
  }

  public acknowledgeUpToSequence(sequenceNumber: number): number {
    const before = this.items.length;
    this.items = this.items.filter(item => item.sequenceNumber > sequenceNumber);
    if (this.items.length !== before) {
      this.saveToDisk();
    }
    return before - this.items.length;
  }
}
