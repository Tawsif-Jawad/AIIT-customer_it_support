#!/usr/bin/env node
// Interrupts the Employee 01 VM for real (SIGKILL of its VM process, no persistent disk), then checks
// that SOCC and the workstation show it as unavailable (never healthy). Recovery is a normal office restart.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const ROOT = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, '../package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/stability'); mkdirSync(OUT, { recursive: true });
const SOCC = 'http://127.0.0.1:17651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
const ov = async () => (await fetch(SOCC + '/api/v3/overview', { headers: { 'X-SOCC-Operator-Token': token } })).json();
const before = await ov();
const pid = before.virtualization.employeeVm.pid;
assert.ok(before.virtualization.employeeVm.ready && pid, 'Employee VM must start healthy');
const t0 = Date.now();
execFileSync('kill', ['-KILL', String(pid)]);
let after;
for (let i = 0; i < 30; i++) { await delay(1000); after = await ov(); if (!after.virtualization.employeeVm.ready) break; }
const detectMs = Date.now() - t0;
assert.equal(after.virtualization.employeeVm.ready, false, 'SOCC must report the VM as not ready');
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
await ctx.addInitScript(tok => sessionStorage.setItem('socc-operator', tok), token);
const p = await ctx.newPage();
await p.goto(SOCC + '/#home'); await p.waitForSelector('.s-banner', { timeout: 20000 });
const home = await p.locator('#home').innerText();
assert.ok(home.includes("Employee 01's computer is not responding."));
assert.ok(!/Employee 01\s+Business Unit 1, Team 1\s+Own virtual computer\s+✓?\s*Working normally/.test(home), 'Employee 01 not shown as working normally');
await p.screenshot({ path: join(OUT, '01-home-employee-vm-down.png'), fullPage: true });
const ws = await ctx.newPage();
await ws.goto(SOCC + '/workstation#email'); await ws.waitForSelector('.wsx-problem', { timeout: 20000 });
assert.ok((await ws.locator('.wsx-problem').innerText()).includes('not available'), 'Workstation shows the computer is not available');
await ws.screenshot({ path: join(OUT, '02-workstation-vm-down.png') });
await browser.close();
const consoleLog = readFileSync(join(ROOT, 'data/v3-runtime/vm-lab/guest-console-employee.log'), 'utf8');
assert.ok(consoleLog.includes('employee VM process exited'), 'Runner recorded the VM exit');
writeFileSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence/vm-interruption.json'), JSON.stringify({ at: new Date().toISOString(), killedPid: pid, detectMs, verdict: 'PASS', consoleRecord: consoleLog.trim().split('\n').slice(-1)[0] }, null, 2));
console.log('PASS VM interruption detected in', detectMs, 'ms; UI shows unavailable; runner recorded exit');
