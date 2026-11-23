import { printerTarget } from '../../packages/shared/src/synthetic-printer.ts';
import { randomUUID } from 'node:crypto';
import { sameNetworkTarget, type SyntheticNetworkFixture, type SyntheticNetworkTarget } from '../../packages/shared/src/synthetic-network.ts';

const observations = {
  gateway: 'The simulated gateway cannot be reached.',
  internet: 'The simulated WAN uplink is down. Verify local link status and ask IT to inspect the simulated router.',
  wifi: 'The simulated access point rejects authentication. Confirm the correct SSID and ask IT to inspect the access point.',
  dns: 'The simulated resolver cannot resolve the office hostname. Compare hostname resolution with local gateway access.',
  dhcp: 'The simulated workstation has no lease. Check whether other synthetic workstations on this segment are affected.',
  vpn: 'The simulated VPN tunnel is down. Confirm local connectivity and request IT review.',
  printerQueue: 'The simulated print queue is unavailable.',
  printerQueueUnknown: 'The simulated print queue state cannot be observed.',
  printer: 'The simulated network printer is unavailable. Check the selected queue and printer status.',
  latency: 'The simulated LAN exhibits high latency. Record the time and affected segment for IT.',
  intermittent: 'The simulated switch link drops intermittently. Compare wired and wireless symptoms.',
} as const;

export type NetworkFault = keyof typeof observations;

export function createOfficeNetwork(sbuIds: readonly string[] = []) {
  const id = randomUUID();
  const segments = new Map(sbuIds.map(sbuId => [sbuId, { active: new Set<NetworkFault>(), revision: 0 }]));
  const legacy = { active: new Set<NetworkFault>(), revision: 0 };
  function fixtureState(sbuId?: string) {
    const state = sbuId === undefined ? legacy : segments.get(sbuId);
    if (!state) throw new Error('SYNTHETIC_SEGMENT_UNKNOWN');
    return state;
  }
  function target(sbuId: string): SyntheticNetworkTarget | undefined {
    return segments.has(sbuId) ? { fixtureId: id, sbuId, segmentId: 'synthetic-segment:' + sbuId } : undefined;
  }
  const fixture: SyntheticNetworkFixture = {
    id, target,
    revision: sbuId => segments.get(sbuId)?.revision,
    async observePrinter(requested, signal) {
      signal.throwIfAborted();
      const segment = target(requested.sbuId);
      if (!segment || !sameNetworkTarget(requested, segment)) return null;
      const expected = printerTarget(segment);
      if (expected.printerId !== requested.printerId) return null;
      const { active, revision } = fixtureState(requested.sbuId);
      const available = !active.has('printer');
      return {
        ...expected, revision, observedAt: Date.now(),
        printer: available ? 'AVAILABLE' : 'UNAVAILABLE',
        queue: !available || active.has('printerQueueUnknown') ? 'UNKNOWN' : active.has('printerQueue') ? 'UNAVAILABLE' : 'AVAILABLE',
      };
    },
    async observeConnectivity(requested, signal) {
      signal.throwIfAborted();
      const expected = target(requested.sbuId);
      if (!expected || !sameNetworkTarget(requested, expected)) return null;
      const { active, revision } = fixtureState(requested.sbuId);
      return {
        ...expected, revision, observedAt: Date.now(),
        gateway: active.has('gateway') ? 'UNAVAILABLE' : 'AVAILABLE',
        dns: active.has('dns') ? 'UNAVAILABLE' : 'AVAILABLE',
      };
    },
  };
  return {
    fixture,
    fail(fault: NetworkFault, sbuId?: string) {
      const state = fixtureState(sbuId);
      if (state.active.has(fault)) return;
      state.active.add(fault);
      state.revision++;
    },
    repair(fault: NetworkFault, sbuId?: string) {
      const state = fixtureState(sbuId);
      if (!state.active.delete(fault)) return false;
      state.revision++;
      return true;
    },
    observe(fault: NetworkFault, sbuId?: string) {
      const { active } = fixtureState(sbuId);
      return { component: fault, available: !active.has(fault), observation: active.has(fault) ? observations[fault] : 'Synthetic component is available.' };
    },
  };
}
