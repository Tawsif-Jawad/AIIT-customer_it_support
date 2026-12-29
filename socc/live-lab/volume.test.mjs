import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { readVolume } from './volume.mjs';

test('lab volume manifest rejects a symlink and a substituted inode',()=>{
  const directory=realpathSync(mkdtempSync(join(tmpdir(),'socc-volume-test-')));
  try {
    execFileSync(process.execPath,['live-lab/volume.mjs','create',directory]);
    const disk=readVolume(directory);
    assert.equal(disk.initialized,false);
    renameSync(disk.image,join(directory,'untouched.raw'));
    symlinkSync(join(directory,'untouched.raw'),disk.image);
    assert.throws(()=>readVolume(directory),/file ownership/);
  } finally {rmSync(directory,{recursive:true,force:true});}
});
