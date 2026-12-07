import assert from 'node:assert/strict';
import {test} from 'node:test';
import {enrollmentLifetimeMs,issueEnrollment,matchesEnrollment} from '../apps/api/src/socc-enrollment.ts';

test('enrollment capabilities store a digest and bind recipient, attempt and expiration',()=>{
  const {record,capability}=issueEnrollment('FIC-009','attempt-1',1000);
  assert.equal(JSON.stringify(record).includes(capability),false);
  assert.equal(matchesEnrollment(record,'FIC-009','attempt-1',capability,1001),true);
  assert.equal(matchesEnrollment(record,'FIC-008','attempt-1',capability,1001),false);
  assert.equal(matchesEnrollment(record,'FIC-009','attempt-2',capability,1001),false);
  assert.equal(matchesEnrollment(record,'FIC-009','attempt-1',capability,1000+enrollmentLifetimeMs),false);
  assert.equal(matchesEnrollment(record,'FIC-009','attempt-1','x'.repeat(43),1001),false);
});
