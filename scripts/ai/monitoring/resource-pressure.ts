import { z } from 'zod';

const percent = z.number().finite().min(0).max(100);
const sample = z.strictObject({
  at:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  cpu:percent, memory:percent,
});
export type ResourceSample = z.infer<typeof sample>;
export type PressureEvent = {at:number; resource:'cpu'|'memory'; transition:'OPEN'|'RECOVERED'};

/** Evaluate one isolated device trace. Time is milliseconds from the fixture epoch. */
export function evaluateResourceTrace(input:unknown): PressureEvent[] {
  const ordered = z.array(sample).max(1440).parse(input).sort((a,b) => a.at-b.at);
  const events: PressureEvent[] = [];
  const state = {
    cpu:{open:false,highSince:null as number|null,lowSince:null as number|null},
    memory:{open:false,highSince:null as number|null,lowSince:null as number|null},
  };
  let previous: ResourceSample | undefined;
  for (const row of ordered) {
    if (previous?.at === row.at) {
      if (row.cpu !== previous.cpu || row.memory !== previous.memory) throw new Error('CONFLICTING_SAMPLE');
      continue;
    }
    for (const resource of ['cpu','memory'] as const) {
      const s = state[resource];
      if (previous && row.at-previous.at > 90_000) {
        s.highSince = null;
        s.lowSince = null;
      }
      s.highSince = row[resource] >= 90 ? s.highSince ?? row.at : null;
      s.lowSince = row[resource] <= 75 ? s.lowSince ?? row.at : null;
      if (!s.open && s.highSince !== null && row.at-s.highSince >= 120_000) {
        s.open = true;
        events.push({at:row.at,resource,transition:'OPEN'});
      } else if (s.open && s.lowSince !== null && row.at-s.lowSince >= 60_000) {
        s.open = false;
        events.push({at:row.at,resource,transition:'RECOVERED'});
      }
    }
    previous = row;
  }
  return events;
}
