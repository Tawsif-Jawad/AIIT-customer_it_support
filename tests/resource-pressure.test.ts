import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateResourceTrace } from '../scripts/ai/monitoring/resource-pressure.ts';

test('an isolated spike or gap cannot establish sustained pressure', () => {
  assert.deepEqual(evaluateResourceTrace([{at:0,cpu:95,memory:10},{at:60_000,cpu:40,memory:20},
    {at:180_000,cpu:99,memory:95},{at:300_000,cpu:99,memory:95}]),[]);
});
test('independent signals open once, tolerate jitter, and recover after observed improvement', () => {
  const cpu = [91,94,95,89,90,74,70];
  const memory = [20,20,99,99,99,99,99];
  const rows = cpu.map((value,i) => ({at:i*60_000,cpu:value,memory:memory[i]}));
  const expected = [
    {at:120_000,resource:'cpu',transition:'OPEN'},
    {at:240_000,resource:'memory',transition:'OPEN'},
    {at:360_000,resource:'cpu',transition:'RECOVERED'},
  ];
  assert.deepEqual(evaluateResourceTrace(rows),expected);
  assert.deepEqual(evaluateResourceTrace([...rows,...rows].reverse()),expected);
});
test('invalid and contradictory samples fail explicitly', () => {
  assert.throws(() => evaluateResourceTrace([{at:0,cpu:101,memory:20}]));
  assert.throws(() => evaluateResourceTrace([{at:0,cpu:98,memory:20},{at:0,cpu:98,memory:0}]),/CONFLICTING_SAMPLE/);
});
