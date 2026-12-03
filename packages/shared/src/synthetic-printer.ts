import { networkRunbook, sameNetworkTarget, type SyntheticNetworkTarget } from './synthetic-network.ts';

export const printerRunbook = {
  ...networkRunbook,
  id: 'synthetic.printer.queue.diagnostic',
  category: 'printer-queue-diagnostic',
  tool: 'diag_synthetic_printer_queue',
} as const;

export type PrinterFault = 'PRINTER_UNAVAILABLE' | 'PRINT_QUEUE_UNAVAILABLE';

export interface SyntheticPrinterTarget extends SyntheticNetworkTarget {
  printerId: string;
}

export interface SyntheticPrinterEvidence extends SyntheticPrinterTarget {
  revision: number;
  observedAt: number;
  printer: 'AVAILABLE' | 'UNAVAILABLE';
  queue: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';
}

export function printerTarget(segment: SyntheticNetworkTarget): SyntheticPrinterTarget {
  return { fixtureId: segment.fixtureId, sbuId: segment.sbuId, segmentId: segment.segmentId, printerId: 'printer:' + segment.segmentId };
}

export function printerSymptom(text: string): PrinterFault | null {
  if (/\b(configur\w*|install\w*|reassign\w*|chang\w*|admin\w*|restart\w*|reboot\w*|reset\w*|clear\w*|delet\w*|purge\w*|driver\w*|deploy\w*|remov\w*|creat\w*|cancel\w*|add\w*|set[ -]?up|manag\w*|mov\w*)\b/i.test(text)) return null;
  if (/\bqueue\b/i.test(text) && /\b(unavailable|offline|stuck|down|fail\w*|blocked|not working)\b/i.test(text)) return 'PRINT_QUEUE_UNAVAILABLE';
  if (/\b(printer|printing)\b/i.test(text) && /\b(unavailable|offline|unreachable|down|not responding|not printing)\b/i.test(text)) return 'PRINTER_UNAVAILABLE';
  return null;
}

export function validatePrinterEvidence(value: unknown, target: SyntheticPrinterTarget, now: number): SyntheticPrinterEvidence | null {
  if (!value || typeof value !== 'object') return null;
  const evidence = value as SyntheticPrinterEvidence;
  if (!sameNetworkTarget(evidence, target) || evidence.printerId !== target.printerId ||
      !Number.isSafeInteger(evidence.revision) || evidence.revision < 0 ||
      !Number.isSafeInteger(evidence.observedAt) || evidence.observedAt > now || now - evidence.observedAt > printerRunbook.evidenceAgeMs ||
      !['AVAILABLE', 'UNAVAILABLE'].includes(evidence.printer) ||
      !['AVAILABLE', 'UNAVAILABLE', 'UNKNOWN'].includes(evidence.queue) ||
      (evidence.printer === 'UNAVAILABLE' && evidence.queue !== 'UNKNOWN')) return null;
  return { ...target, revision: evidence.revision, observedAt: evidence.observedAt, printer: evidence.printer, queue: evidence.queue };
}

export function classifyPrinterObservation(evidence: SyntheticPrinterEvidence): PrinterFault | 'PRINTER_HEALTHY' | 'UNKNOWN' {
  if (evidence.printer === 'UNAVAILABLE') return 'PRINTER_UNAVAILABLE';
  if (evidence.queue === 'UNAVAILABLE') return 'PRINT_QUEUE_UNAVAILABLE';
  return evidence.queue === 'AVAILABLE' ? 'PRINTER_HEALTHY' : 'UNKNOWN';
}
