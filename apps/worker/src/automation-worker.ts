import type { AutomationRepository, ObservationResult } from '../../api/src/automation-repository.ts';
import { networkRunbook } from '../../../packages/shared/src/synthetic-network.ts';

export class AutomationWorker {
  private readonly repository: AutomationRepository;

  constructor(repository: AutomationRepository) { this.repository = repository; }

  async runOnce(shutdown?: AbortSignal): Promise<boolean> {
    if (shutdown?.aborted) return false;
    const claim = await this.repository.claim();
    if (!claim) return false;
    if (shutdown?.aborted || !await this.repository.authorize(claim)) return true;

    const timeout = AbortSignal.timeout(networkRunbook.timeoutMs);
    const signal = shutdown ? AbortSignal.any([timeout, shutdown]) : timeout;
    const target = { fixtureId: claim.fixtureId, segmentId: claim.segmentId, sbuId: claim.sbuId };
    let abort!: () => void;
    const interrupted = new Promise<null>(resolve => { abort = () => resolve(null); });
    signal.addEventListener('abort', abort, { once: true });
    let result: ObservationResult;
    try {
      signal.throwIfAborted();
      const evidence = await Promise.race([this.repository.fixture.observeConnectivity(target, signal), interrupted]);
      result = evidence && !signal.aborted ? { evidence } : { failure: timeout.aborted ? 'TIMEOUT' : 'SIMULATOR_UNAVAILABLE' };
    } catch {
      result = { failure: timeout.aborted ? 'TIMEOUT' : 'SIMULATOR_UNAVAILABLE' };
    } finally {
      signal.removeEventListener('abort', abort);
    }
    if (!shutdown?.aborted) await this.repository.finish(claim, result);
    return true;
  }
}
