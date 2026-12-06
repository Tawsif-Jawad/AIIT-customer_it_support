import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { evaluateResourceTrace } from './resource-pressure.ts';

// Read a bounded synthetic cohort from stdin. Expected events stay outside the detector.
const event = z.strictObject({
  at:z.number().int().nonnegative(),resource:z.enum(['cpu','memory']),transition:z.enum(['OPEN','RECOVERED']),
});
const cohort = z.array(z.strictObject({
  id:z.string().min(1).max(96),samples:z.array(z.unknown()).max(1440),expected:z.array(event).max(2880),
})).min(1).max(1000);
const cases = cohort.parse(JSON.parse(readFileSync(0,'utf8')));
const ids = new Set<string>();
const rows = cases.map(row => {
  if (ids.has(row.id)) throw new Error('DUPLICATE_CASE');
  ids.add(row.id);
  const key = (item:z.infer<typeof event>) => JSON.stringify([item.at,item.resource,item.transition]);
  const expected = new Set(row.expected.map(key));
  if (expected.size !== row.expected.length) throw new Error('DUPLICATE_EXPECTATION');
  const actual = evaluateResourceTrace(row.samples).map(key);
  const correct = actual.filter(item => expected.has(item)).length;
  return {id:row.id,correct,extra:actual.length-correct,missed:expected.size-correct};
});
const total = (field:'correct'|'extra'|'missed') => rows.reduce((sum,row) => sum+row[field],0);
const correct = total('correct'), extra = total('extra'), missed = total('missed');
console.log(JSON.stringify({cases:rows,correct,extra,missed,
  precision:correct+extra ? correct/(correct+extra) : null,
  recall:correct+missed ? correct/(correct+missed) : null},null,2));
if (extra || missed) process.exitCode = 1;
