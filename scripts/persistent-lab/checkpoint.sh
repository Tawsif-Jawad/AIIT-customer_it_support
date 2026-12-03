#!/bin/sh
set -eu
umask 077
lab=$1
destination=$2
case "$lab" in /tmp/aiit-persistent.*|/private/tmp/aiit-persistent.*) ;; *) exit 2;; esac
[ -f "$lab/staged-readback.json" ] && [ -s "$lab/resume.json" ] && [ ! -e "$destination" ]
case "$destination" in /*.tar) ;; *) exit 2;; esac
pgdir=$(node --input-type=module - "$lab" <<'JS'
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=fs.realpathSync(process.argv[2]);
const owner=JSON.parse(fs.readFileSync(path.join(root,'database-owner.json')));
assert.equal(fs.realpathSync(path.dirname(owner.dir)),root);
assert.match(path.basename(owner.dir),/^aiit-day5-/);
assert.ok(!fs.existsSync(path.join(owner.dir,'pg/postmaster.pid')));
console.log(path.basename(owner.dir));
JS
)
if lsof -nP -iTCP:13972 -sTCP:LISTEN >/dev/null 2>&1; then exit 2; fi
curl -fsS --max-time 4 --unix-socket "$lab/control.sock" http://localhost/status |
  node -e 'let body="";process.stdin.on("data",d=>body+=d).on("end",()=>{if(JSON.parse(body).bootId!==null)process.exit(1)})'
tar -C "$lab" -cpf "$destination" cache.raw identity.raw "$pgdir" database-owner.json repair-policy.json   image builder bin pki retained-enrollment.json audit.jsonl aiit.log staged-readback.json stage.json resume.json
chmod 600 "$destination"
shasum -a 256 "$destination"
