import type { AutomationRepository, ObservationResult } from '../../api/src/automation-repository.ts';
import { resolveRunbook } from '../../../packages/shared/src/automation-runbooks.ts';

export class AutomationWorker {
  private readonly repository: AutomationRepository;

  constructor(repository: AutomationRepository) { this.repository = repository; }

  async runOnce(shutdown?: AbortSignal): Promise<boolean> {
    if (shutdown?.aborted) return false;
    if (await this.repository.unlock?.sweep()) return true;
    const claim = await this.repository.claim();
    if (!claim) return false;
    if (shutdown?.aborted || !await this.repository.authorize(claim)) return true;

    const runbook = resolveRunbook(claim.runbookId, claim.runbookVersion);
    if (!runbook) return true;
    const timeout = AbortSignal.timeout(runbook.timeoutMs);
    const signal = shutdown ? AbortSignal.any([timeout, shutdown]) : timeout;
    let abort!: () => void;
    const interrupted = new Promise<null>(resolve => { abort = () => resolve(null); });
    signal.addEventListener('abort', abort, { once: true });
    const unavailable = runbook.kind === 'outlook' ? 'EXECUTION_FAILED' : 'SIMULATOR_UNAVAILABLE';
    let result: ObservationResult;
    try {
      signal.throwIfAborted();
      const observation = await Promise.race([this.repository.execute(claim, signal), interrupted]);
      result = observation && !signal.aborted ? observation : { failure: timeout.aborted ? 'TIMEOUT' : unavailable };
    } catch {
      result = { failure: timeout.aborted ? 'TIMEOUT' : unavailable };
    } finally {
      signal.removeEventListener('abort', abort);
    }
    if (!shutdown?.aborted) await this.repository.finish(claim, result);
    return true;
  }
}
