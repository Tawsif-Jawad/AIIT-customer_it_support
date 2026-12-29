import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localPostgres, postgresBinaries } from './support/disposable-postgres.ts';

test('an attached PostgreSQL handle cannot recursively remove an unowned directory', { skip: !postgresBinaries() }, () => {
  const fixture=mkdtempSync(join(tmpdir(),'aiit-day5-'));
  const source=join(fixture,'source-sentinel.ts');
  try {
    writeFileSync(source,'workspace data');
    const cluster=localPostgres(fixture,17599);
    assert.throws(()=>cluster.close(),/UNOWNED_POSTGRES_FIXTURE/);
    assert.equal(readFileSync(source,'utf8'),'workspace data');
  } finally {
    rmSync(fixture,{recursive:true,force:true});
  }
});
