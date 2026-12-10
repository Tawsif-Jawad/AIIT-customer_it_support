import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { agentApiBaseUrl, enrollmentLaunchCommand } from '../packages/shared/src/device-onboarding.ts';
import { isDirectWebEntry } from '../apps/web/src/server.ts';

const token = `enr_${'ab'.repeat(24)}`;

describe('device enrollment launch commands', () => {
  it('uses PowerShell assignments for a new Windows device', () => {
    const launch = enrollmentLaunchCommand({
      platform: 'windows', apiBaseUrl: 'https://aiit.office.example:4000',
      hostname: 'DESKTOP-01', enrollmentToken: token,
    });
    assert.equal(launch.shell, 'powershell');
    assert.equal(launch.anotherDevice, true);
    assert.match(launch.command, /\$env:AIIT_API_URL = 'https:\/\/aiit\.office\.example:4000'/);
    assert.match(launch.command, /\$env:AIIT_AGENT_HOSTNAME = 'DESKTOP-01'/);
    assert.match(launch.command, /\$env:AIIT_ENROLLMENT_TOKEN = 'enr_/);
    assert.match(launch.command, /npm run start:agent$/);
    assert.match(launch.note, /install-aiit\.ps1/);
  });

  it('uses POSIX assignments for macOS and Linux, including this computer', () => {
    for (const platform of ['macos', 'linux'] as const) {
      const launch = enrollmentLaunchCommand({
        platform, apiBaseUrl: 'http://127.0.0.1:4000', hostname: 'lab-01.local', enrollmentToken: token,
      });
      assert.equal(launch.shell, 'posix');
      assert.equal(launch.anotherDevice, false);
      assert.match(launch.command, /AIIT_API_URL='http:\/\/127\.0\.0\.1:4000' \\/);
      assert.match(launch.note, platform === 'linux' ? /install-aiit\.sh/ : /launchd/);
    }
  });

  it('rejects a token, hostname, or API address that could change the shell command', () => {
    assert.throws(() => enrollmentLaunchCommand({
      platform: 'linux', apiBaseUrl: 'http://127.0.0.1:4000', hostname: 'host;rm', enrollmentToken: token,
    }));
    assert.throws(() => enrollmentLaunchCommand({
      platform: 'linux', apiBaseUrl: 'http://user:secret@127.0.0.1:4000', hostname: 'host', enrollmentToken: token,
    }));
    assert.throws(() => enrollmentLaunchCommand({
      platform: 'macos', apiBaseUrl: 'http://127.0.0.1:4000', hostname: 'host', enrollmentToken: 'enr_not-hex',
    }));
  });

  it('uses AIIT_PUBLIC_API_URL when a new device must reach this server', () => {
    assert.equal(agentApiBaseUrl({ AIIT_PUBLIC_API_URL: 'https://aiit.office.example' }), 'https://aiit.office.example');
    assert.equal(agentApiBaseUrl({ API_PORT: '4000' }), 'http://127.0.0.1:4000');
  });
});

describe('web server entry on every operating system', () => {
  it('recognizes a project path that contains spaces', () => {
    const moduleUrl = 'file:///home/team/UCL%20Projects/AIIT/apps/web/src/server.ts';
    const argv = '/home/team/UCL Projects/AIIT/apps/web/src/server.ts';
    assert.equal(isDirectWebEntry(moduleUrl, argv, { resolve: value => value, realpath: value => value }), true);
    assert.equal(isDirectWebEntry(moduleUrl, '/tmp/tests/device-onboarding.test.ts', {
      resolve: value => value, realpath: value => value,
    }), false);
  });

  it('keeps the Linux installer unprivileged and free of enrollment secrets', () => {
    const install = fs.readFileSync(new URL('../apps/desktop/linux/install-aiit.sh', import.meta.url), 'utf8');
    const uninstall = fs.readFileSync(new URL('../apps/desktop/linux/uninstall-aiit.sh', import.meta.url), 'utf8');
    assert.match(install, /id -u/);
    assert.match(install, /systemctl --user enable --now aiit-agent\.service/);
    assert.doesNotMatch(install, /AIIT_ENROLLMENT_TOKEN|credentialSecret/);
    assert.match(uninstall, /disable --now aiit-agent\.service/);
    assert.doesNotMatch(uninstall, /local-device-agent\.json/);
  });
});
