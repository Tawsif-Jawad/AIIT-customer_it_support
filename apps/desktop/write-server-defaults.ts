/**
 * Writes server-defaults.json into a staged device agent, so the desktop app can join its computer to AIIT by itself
 * (plug-and-play, `agent-cli.ts --auto-enroll`). Used by the macOS app build and the Windows agent zip.
 *
 *   node apps/desktop/write-server-defaults.ts <staged agent folder>
 *
 *   AIIT_DEFAULT_SERVER_URL   the AIIT server, https:// (http only for this computer); without it no file is written
 *   AIIT_DEFAULT_PORTAL_URL   optional portal address when it differs from <server>/app
 *   AIIT_DEFAULT_JOIN_SECRET  optional; must match AIIT_AUTO_JOIN_SECRET on the server
 *   AIIT_DEFAULT_CA_FILE      optional PEM file with the CA certificate of a private server certificate
 *
 * Anyone with the installer can read the join secret, so it only keeps out computers that never got the installer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SERVER_DEFAULTS_FILE, serverDefaultsSchema } from '../../packages/shared/src/auto-join.ts';
import { portalOriginOf } from '../../packages/shared/src/portal-launch.ts';

function fail(message: string): never {
  console.error(`write-server-defaults: ${message}`);
  process.exit(1);
}

const target = process.argv[2];
if (!target || !fs.existsSync(target)) fail('give the staged agent folder');
const file = path.join(target, SERVER_DEFAULTS_FILE);
const env = process.env;
const server = env.AIIT_DEFAULT_SERVER_URL?.trim();
if (!server) {
  fs.rmSync(file, { force: true });
  if (env.AIIT_DEFAULT_JOIN_SECRET || env.AIIT_DEFAULT_CA_FILE || env.AIIT_DEFAULT_PORTAL_URL) fail('AIIT_DEFAULT_SERVER_URL is required with the other AIIT_DEFAULT_ settings');
  console.log('no AIIT_DEFAULT_SERVER_URL: the app asks for a Setup Code (no plug-and-play join)');
  process.exit(0);
}
const apiUrl = portalOriginOf(server);
if (!apiUrl) fail('AIIT_DEFAULT_SERVER_URL must be https:// (http only for 127.0.0.1 or localhost)');
const portal = env.AIIT_DEFAULT_PORTAL_URL?.trim();
if (portal && !portalOriginOf(portal)) fail('AIIT_DEFAULT_PORTAL_URL must be https:// (http only for 127.0.0.1 or localhost)');
const caPem = env.AIIT_DEFAULT_CA_FILE ? fs.readFileSync(env.AIIT_DEFAULT_CA_FILE, 'utf8') : undefined;
const parsed = serverDefaultsSchema.safeParse({
  apiUrl, ...(portal ? { portalUrl: portal } : {}), ...(env.AIIT_DEFAULT_JOIN_SECRET ? { joinSecret: env.AIIT_DEFAULT_JOIN_SECRET } : {}),
  ...(caPem ? { caPem } : {}),
});
if (!parsed.success) fail(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
fs.writeFileSync(file, JSON.stringify(parsed.data, null, 2) + '\n');
console.log(`wrote ${SERVER_DEFAULTS_FILE}: ${apiUrl}${parsed.data.joinSecret ? ' with a join secret' : ''}${parsed.data.caPem ? ' and a CA certificate' : ''}`);
