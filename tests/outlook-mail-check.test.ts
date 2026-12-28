/**
 * Outlook mail server discovery (Windows registry, macOS SQLite), the server and route check, the Ask AIIT answer and the
 * terminal command. Fully offline: every command, lookup, port probe and trace is a fixture.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { chosenOutlookAccounts, composeOutlook, composeOutlookDomain, composeOutlookDomainRefusal, isOutlookCheckAsk, outlookAccountChoice, planTier1 } from '../apps/api/src/tier1-ask.ts';
import { OUTLOOK_ROUTE_TIMEOUT_MS, outlookVerifyTargets, runOutlookDomainCheck, runOutlookMailCheck, Tier1ProbeRefused, type DnsResolverLike, type OutlookDomainSource, type PortProbe, type PortProbeResult, type TracerouteRunner } from '../apps/api/src/tier1-diagnostics.ts';
import { verifyCommandForTier1 } from '../apps/api/src/verify-command.ts';
import { collectNetworkSignal, createDefaultTelemetryDeps } from '../apps/worker/src/telemetry/index.ts';
import {
  collectOutlookMail, decodeRegistryText, DOMAIN_AFTER_AT, MAC_OUTLOOK_SCHEMA_SQL, macOutlookAccountSql, OUTLOOK_REGISTRY_VALUES, OUTLOOK_WINDOWS_SCRIPT, parseMacOutlookAccounts, parseNewMacOutlookAccounts, parseWindowsOutlook,
} from '../apps/worker/src/telemetry/outlook-collector.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { signAgentTelemetryEnvelope, validateTelemetryReportShape } from '../packages/shared/src/agent-envelope.ts';
import type { AgentTelemetryReport, OutlookMailAccount, OutlookMailConfig } from '../packages/shared/src/index.ts';
import { runtimeFixture } from './support/disposable-postgres.ts';

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
const failed = { exitCode: 1, stdout: '', stderr: 'unable to open database file' };
const utf16 = (text: string) => 'hex:' + Buffer.from(text + '\0', 'utf16le').toString('hex');
const secrets = /tawsif|hunter2|someone@|@|password|token/i;

const imapItem = { clsid: '{ED475412-B0D6-11D2-8C3B-00104B2A6676}', 'IMAP Server': utf16('imap.company.com'), 'IMAP Port': 993, 'IMAP Use SSL': 1,
  'SMTP Server': utf16('smtp.company.com'), 'SMTP Port': 587 };
const account = (over: Partial<OutlookMailAccount> = {}): OutlookMailAccount => ({ label: 'Account 1 (company.com)', protocol: 'imap', incomingHost: 'imap.company.com',
  incomingPort: 993, outgoingHost: 'smtp.company.com', outgoingPort: 587, tls: true, ...over });
const config = (accounts: OutlookMailAccount[], over: Partial<OutlookMailConfig> = {}): OutlookMailConfig => ({ detected: true, client: 'outlook_classic', accounts, ...over });

const telemetry = (outlookMail: unknown) => ({ schemaVersion: '1.0', sequenceNumber: 1, sampledAt: new Date().toISOString(), buffered: false, platform: 'windows', agentVersion: '1.0.0',
  signals: { network: { gatewayReachable: true, gatewayTarget: null, gatewayLatencyMs: 4, dnsReachable: true, dnsResolver: null, dnsLatencyMs: 9, outlookMail } } });
const valid = (value: unknown) => validateTelemetryReportShape(telemetry(value) as Parameters<typeof validateTelemetryReportShape>[0]).valid;

// --- Windows -----------------------------------------------------------------------------------------------------

test('Windows: UTF-16LE registry values become IMAP, POP3 and Exchange accounts', () => {
  assert.equal(decodeRegistryText(utf16('imap.company.com')), 'imap.company.com');
  assert.equal(decodeRegistryText(utf16('mail.a.com\0leftover')), 'mail.a.com', 'stops at the terminator');
  for (const bad of ['hex:zz', 'hex:', '', 5, null]) assert.equal(decodeRegistryText(bad), null, String(bad));

  const found = parseWindowsOutlook({ classic: true, newOutlook: true, accounts: [imapItem,
    { 'POP3 Server': utf16('pop.other.net'), 'POP3 Port': 995, 'SMTP Server': 'smtp.other.net', 'SMTP Port': utf16('465') },
    { 'Exchange Server': utf16('EXCH01.corp.local') }, { clsid: '{ED475420-B0D6-11D2-8C3B-00104B2A6676}' }, imapItem] })!;
  assert.deepEqual(found, { detected: true, client: 'outlook_classic', accounts: [account(),
    { label: 'Account 2 (other.net)', protocol: 'pop3', incomingHost: 'pop.other.net', incomingPort: 995, outgoingHost: 'smtp.other.net', outgoingPort: 465, tls: true },
    { label: 'Account 3 (corp.local)', protocol: 'exchange', incomingHost: 'exch01.corp.local', incomingPort: 443, outgoingHost: null, outgoingPort: null, tls: true }] });
  assert.equal(valid(found), true);

  const cloud = parseWindowsOutlook({ classic: true, accounts: { 'Service Name': 'MSEMS' } })!;
  assert.equal(cloud.accounts[0]!.incomingHost, 'outlook.office365.com');
  assert.match(cloud.note!, /assumed/, 'an assumed server is never presented as a recorded one');
  const many = Array.from({ length: 9 }, (_, index) => ({ ...imapItem, 'IMAP Server': utf16(`imap${index}.company.com`) }));
  assert.equal(parseWindowsOutlook({ accounts: many })!.accounts.length, 5);
});

/** Classic Outlook's MAPI Account Manager / profile root key: in every profile, IMAP-only ones too. */
const MAPI_ROOT = { clsid: '{ED475414-B0D6-11D2-8C3B-00104B2A6676}' };

test('Windows: the MAPI root key beside an IMAP account adds no ghost Microsoft 365 account', () => {
  const shebanet = { 'IMAP Server': utf16('mail.shebanet.net'), 'IMAP Port': 993, 'IMAP Use SSL': 1, 'SMTP Server': utf16('mail.shebanet.net'), 'SMTP Port': 465 };
  for (const accounts of [[MAPI_ROOT, shebanet], [shebanet, MAPI_ROOT], [{ ...MAPI_ROOT, 'Service Name': 'MSUPST MS' }, shebanet]]) {
    const found = parseWindowsOutlook({ classic: true, newOutlook: false, accounts })!;
    assert.deepEqual(found, { detected: true, client: 'outlook_classic', accounts: [{ label: 'Account 1 (shebanet.net)', protocol: 'imap', incomingHost: 'mail.shebanet.net',
      incomingPort: 993, outgoingHost: 'mail.shebanet.net', outgoingPort: 465, tls: true }] });
    assert.doesNotMatch(JSON.stringify(found), /office365|exchange|assumed/i);
  }
  const rootOnly = parseWindowsOutlook({ classic: true, newOutlook: false, accounts: [MAPI_ROOT] })!;
  assert.deepEqual([rootOnly.client, rootOnly.accounts.length], ['outlook_classic', 0], 'the root key alone is not an account');
  assert.ok(!(OUTLOOK_REGISTRY_VALUES as readonly string[]).includes('clsid'), 'the CLSID is no longer read at all');
});

test('Windows: a real Exchange account is still found, by its server or by the MSEMS service', () => {
  for (const [item, host, note] of [[{ ...MAPI_ROOT, 'Service Name': 'MSEMS' }, 'outlook.office365.com', true], [{ 'Service Name': utf16('msems') }, 'outlook.office365.com', true],
    [{ ...MAPI_ROOT, 'Exchange Server': utf16('EXCH01.corp.local') }, 'exch01.corp.local', false], [{ '001f6602': utf16('mail.contoso.com') }, 'mail.contoso.com', false],
    [{ '001e6602': 'mail.fabrikam.com' }, 'mail.fabrikam.com', false]] as const) {
    const found = parseWindowsOutlook({ classic: true, accounts: [item] })!;
    assert.deepEqual(found.accounts.map(entry => [entry.protocol, entry.incomingHost]), [['exchange', host]], JSON.stringify(item));
    assert.equal(/assumed/.test(found.note ?? ''), note, 'only the MSEMS-without-server case assumes Microsoft 365');
  }
  const both = parseWindowsOutlook({ classic: true, accounts: [MAPI_ROOT, { 'Service Name': 'MSEMS' }, imapItem] })!;
  assert.deepEqual(both.accounts.map(entry => entry.protocol), ['exchange', 'imap']);
  assert.match(OUTLOOK_WINDOWS_SCRIPT, /\$names=@\([^)]*'Service Name'/, 'Service Name is read by name');
});

test('Windows: the DefaultProfile is scanned first; every profile only when it is not set', () => {
  const script = OUTLOOK_WINDOWS_SCRIPT;
  const readDefault = script.indexOf("-Name 'DefaultProfile'");
  const onlyDefault = script.indexOf("$keys=@(Get-ChildItem -LiteralPath (Join-Path (Join-Path $root $dp) '9375CFF0413111d3B88A00104B2A6676')");
  const everyProfile = script.indexOf('else { $keys=@(Get-Item -Path "$root\\*\\9375CFF0413111d3B88A00104B2A6676\\*"');
  assert.ok(readDefault > 0 && onlyDefault > readDefault && everyProfile > onlyDefault, 'default profile first, all profiles as the fallback');
  assert.match(script, /Get-ItemProperty -LiteralPath "HKCU:\\Software\\Microsoft\\Office\\\$v\\Outlook" -Name 'DefaultProfile'/, 'read by name from the Outlook key');
  assert.match(script, /if\(\$dp -is \[string\] -and \$dp -and \(Test-Path -LiteralPath \(Join-Path \$root \$dp\)\)\)/, 'a missing or stale default falls back');
  assert.match(script, /foreach\(\$k in @\(\$keys \| Select-Object -First 60\)\)/);
  assert.doesNotMatch(script.slice(script.lastIndexOf('@{')), /\$dp|\$keys|DefaultProfile/, 'the profile name is never printed');
  assert.ok(script.includes('$dp=$null'));
  assert.equal(script.split("'").length % 2, 1, 'quotes are balanced');
});

test('Windows: New Outlook fallback, an empty profile and no Outlook', () => {
  const fresh = parseWindowsOutlook({ classic: false, newOutlook: true, accounts: [] })!;
  assert.equal(fresh.client, 'outlook_new');
  assert.match(fresh.note!, /outlook\.office365\.com:443 \/ smtp\.office365\.com:587/);
  assert.deepEqual([fresh.accounts[0]!.incomingPort, fresh.accounts[0]!.outgoingPort], [443, 587]);
  assert.equal(valid(fresh), true);
  assert.deepEqual(parseWindowsOutlook({ classic: false, newOutlook: false, accounts: [] }), { detected: false, client: 'none', accounts: [] });
  const empty = parseWindowsOutlook({ classic: true, newOutlook: false, accounts: [] })!;
  assert.deepEqual([empty.detected, empty.client, empty.accounts.length], [true, 'outlook_classic', 0]);
  for (const bad of [null, 'text', []]) assert.equal(parseWindowsOutlook(bad), null);
});

test('Windows: passwords, usernames and email addresses are never requested and never pass through', () => {
  assert.ok(OUTLOOK_REGISTRY_VALUES.every(name => !/pass|user|email|token|account name|display/i.test(name)));
  assert.match(OUTLOOK_WINDOWS_SCRIPT, /Get-ItemProperty -LiteralPath \$k\.PSPath -Name \$n/, 'values are read by name, never all at once');
  assert.doesNotMatch(OUTLOOK_WINDOWS_SCRIPT, /\b(?:Set|New|Remove|Rename|Clear|Move|Copy)-|Invoke-|reg(?:\.exe)? (?:add|delete)/i);
  const leaky = parseWindowsOutlook({ accounts: [{ ...imapItem, Email: 'tawsif@company.com', 'IMAP User': 'tawsif', 'IMAP Password': 'hex:68756e74657232' },
    { 'IMAP Server': utf16('someone@company.com') }, { 'Exchange Server': utf16('0a1b-guid@company.com') }] })!;
  assert.equal(leaky.accounts.length, 1);
  assert.doesNotMatch(JSON.stringify(leaky), secrets);

  // The API refuses them too, so a modified agent cannot send them.
  for (const bad of [config([{ ...account(), password: 'x' } as OutlookMailAccount]), config([account({ label: 'tawsif@company.com' })]), config([account({ label: 'Account 1 (tawsif@company.com)' })]),
    config([account({ incomingHost: 'tawsif@company.com' })]), config([], { note: 'for tawsif@company.com' }), { ...config([]), token: 'x' }, config(Array.from({ length: 6 }, () => account())),
    config([account({ incomingPort: 70000 })]), config([account({ outgoingHost: 'a.com; id' })])]) assert.equal(valid(bad), false, JSON.stringify(bad).slice(0, 90));
  assert.equal(valid(undefined), true, 'older agents');
});

test('the collector caches for five minutes and only runs in auto mode', async () => {
  let now = 1_000_000;
  const scripts: string[] = [];
  const deps = createDefaultTelemetryDeps('windows', 1, { now: () => now, exists: () => false, dnsProbe: async () => ({ reachable: true, latencyMs: 1 }), execCommand: async (_bin, args) => {
    const script = args.at(-1)!;
    if (!script.includes('Outlook')) return failed;
    scripts.push(script);
    return ok(JSON.stringify({ accounts: [imapItem], classic: true, newOutlook: false }));
  } });
  assert.equal((await collectNetworkSignal(deps, { rootCause: true })).outlookMail, undefined, 'NODE_ENV=test defaults to loopback_safe');
  assert.equal((await collectNetworkSignal(deps, { rootCause: true, networkMode: 'loopback_safe' })).outlookMail, undefined);
  assert.equal(scripts.length, 0);
  const signal = await collectNetworkSignal(deps, { rootCause: true, networkMode: 'auto', gatewayTargetOverride: '192.168.1.1' });
  assert.deepEqual(signal.outlookMail?.accounts, [account()]);
  now += 299_000;
  await collectOutlookMail(deps);
  assert.equal(scripts.length, 1);
  now += 1_000;
  await collectOutlookMail(deps);
  assert.equal(scripts.length, 2);
  assert.equal(await collectOutlookMail(createDefaultTelemetryDeps('windows', 1, { execCommand: async () => failed })), null, 'unreadable is not "no Outlook"');
});

// --- macOS -------------------------------------------------------------------------------------------------------

test('macOS: only server, port and type columns are selected', () => {
  const schema = ['Record_RecordID', 'Account_Name', 'Account_EmailAddress', 'Account_IncomingServer', 'Account_IncomingServerPort', 'Account_SmtpServer', 'Account_SmtpPort', 'Account_ServerType',
    'Account_IncomingServerPassword', 'Account_IncomingServerUserName'].map(column => `AccountsMail|${column}`).join('\n');
  assert.equal(macOutlookAccountSql(schema), `SELECT * FROM (SELECT 'AccountsMail', "Account_IncomingServer", "Account_IncomingServerPort", "Account_SmtpServer", "Account_SmtpPort", "Account_ServerType" FROM AccountsMail LIMIT 20)`);
  // Outlook 16.115 as installed: a type column, no server columns.
  assert.equal(macOutlookAccountSql('AccountsMail|Account_EmailAddress\nAccountsMail|Account_ServerType\nAccountsExchange|Account_Name'),
    `SELECT * FROM (SELECT 'AccountsMail', '', '', '', '', "Account_ServerType" FROM AccountsMail LIMIT 20) UNION ALL SELECT * FROM (SELECT 'AccountsExchange', '', '', '', '', '' FROM AccountsExchange LIMIT 20)`);
  assert.equal(macOutlookAccountSql('Mail|Message_SenderList'), null);
});

test('macOS: IMAP, POP3 and Exchange rows', () => {
  const { accounts, assumed, hidden } = parseMacOutlookAccounts(['AccountsMail|imap.company.com|993|smtp.company.com|587|0', 'AccountsMail|pop.other.net|995|||1',
    'AccountsExchange|||||', 'AccountsMail|||||0', 'AccountsMail|tawsif@company.com|993|||0', ''].join('\n'));
  assert.deepEqual(accounts, [account(),
    { label: 'Account 2 (other.net)', protocol: 'pop3', incomingHost: 'pop.other.net', incomingPort: 995, outgoingHost: null, outgoingPort: null, tls: true },
    { label: 'Account 3 (office365.com)', protocol: 'exchange', incomingHost: 'outlook.office365.com', incomingPort: 443, outgoingHost: 'smtp.office365.com', outgoingPort: 587, tls: true }]);
  assert.equal(assumed, true);
  assert.equal(hidden, 2);
  assert.doesNotMatch(JSON.stringify(accounts), secrets);
});

const macRoot = path.join(os.homedir(), 'Library/Group Containers/UBF8T346G9.Office/Outlook/Outlook 15 Profiles');
const macDeps = (installed: boolean, sqlite: (sql: string, args: string[]) => ReturnType<typeof ok>) => createDefaultTelemetryDeps('macos', 1, {
  exists: file => file === '/Applications/Microsoft Outlook.app' ? installed : file === macRoot || file === '/usr/bin/sqlite3',
  execCommand: async (bin, args) => bin === '/usr/bin/find' ? ok(`${macRoot}/Main Profile/Data/Outlook.sqlite\n`) : sqlite(args.at(-1)!, args) });

test('macOS: reads the database read-only and falls back when it is missing or unreadable', async () => {
  const found = await collectOutlookMail(macDeps(true, (sql, args) => {
    assert.equal(args[0], '-readonly');
    assert.equal(args.at(-2), `${macRoot}/Main Profile/Data/Outlook.sqlite`);
    return ok(sql === MAC_OUTLOOK_SCHEMA_SQL ? 'AccountsExchange|Account_Name\n' : 'AccountsExchange|||||\n');
  }));
  assert.deepEqual([found?.client, found?.accounts[0]?.incomingHost, valid(found)], ['outlook_mac', 'outlook.office365.com', true]);

  const unreadable = await collectOutlookMail(macDeps(true, () => failed));
  assert.deepEqual([unreadable?.detected, unreadable?.client, unreadable?.accounts], [true, 'outlook_mac', []]);
  assert.match(unreadable!.note!, /Settings > Accounts/);
  assert.equal(valid(unreadable), true);
  const missing = createDefaultTelemetryDeps('macos', 1, { exists: file => file === '/Applications/Microsoft Outlook.app', execCommand: async () => { throw new Error('must not run'); } });
  assert.equal((await collectOutlookMail(missing))?.client, 'outlook_mac');
  assert.deepEqual(await collectOutlookMail(macDeps(false, () => failed)), { detected: false, client: 'none', accounts: [] });
});

test('macOS: the queries run against a real SQLite file', { skip: !fs.existsSync('/usr/bin/sqlite3') }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-outlook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Outlook.sqlite');
  execFileSync('/usr/bin/sqlite3', [file, `CREATE TABLE AccountsMail (Account_EmailAddress TEXT, Account_IncomingServer TEXT, Account_IncomingPort INTEGER, Account_ServerType INTEGER);
    CREATE TABLE AccountsExchange (Account_Name TEXT, Account_EmailAddress TEXT);
    INSERT INTO AccountsMail VALUES ('tawsif@company.com', 'imap.company.com', 993, 0); INSERT INTO AccountsExchange VALUES ('Tawsif', 'tawsif@company.com');`]);
  const before = fs.readFileSync(file);
  const outputs: string[] = [];
  const deps = macDeps(true, (_sql, args) => {
    const stdout = execFileSync('/usr/bin/sqlite3', [...args.slice(0, -2), file, args.at(-1)!], { encoding: 'utf8' });
    outputs.push(stdout);
    return ok(stdout);
  });
  assert.deepEqual((await collectOutlookMail(deps))?.accounts.map(item => `${item.incomingHost}:${item.incomingPort}`), ['imap.company.com:993', 'outlook.office365.com:443']);
  assert.equal(outputs.length, 2);
  assert.doesNotMatch(outputs[1]!, secrets, 'names and addresses never leave sqlite3');
  assert.deepEqual(fs.readFileSync(file), before);
});

// --- Server and route check --------------------------------------------------------------------------------------

const good: PortProbeResult = { tcpMs: 20, tlsMs: 30, bannerMs: 80, bannerOk: true, error: null };
const blocked: PortProbeResult = { tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: 'TIMEOUT' };
const addresses: Record<string, string[]> = { 'imap.gmail.com': ['93.184.216.40'], 'smtp.gmail.com': ['93.184.216.41'], 'mx1.custom.com': ['93.184.216.42'], 'imap.company.com': ['93.184.216.34'], 'smtp.company.com': ['93.184.216.35'], 'mail.company.com': ['93.184.216.36'],
  'hidden.company.com': ['10.0.0.5'], 'split.company.com': ['93.184.216.37', '192.168.1.9'], 'outlook.office365.com': ['93.184.216.38'], 'smtp.office365.com': ['93.184.216.39'] };
function network(plan: Record<number, PortProbeResult> = {}) {
  const seen = { lookups: [] as string[], ports: [] as string[], traces: [] as string[], timeouts: [] as number[] };
  const probe: PortProbe = async target => { seen.ports.push(`${target.address}:${target.port}:${target.expect}${target.tls ? ':tls' : ''}`); return plan[target.port] ?? good; };
  const runner: TracerouteRunner = async (_file, args, timeoutMs) => {
    const address = args.at(-1)!;
    seen.traces.push(address);
    seen.timeouts.push(timeoutMs);
    return address === '93.184.216.35' ? ' 1  192.168.1.1  2.0 ms  2.1 ms  2.2 ms\n 2  * * *\n' : ` 1  192.168.1.1  2.0 ms  2.1 ms  2.2 ms\n 2  ${address}  40 ms  42 ms  44 ms\n`;
  };
  return { seen, deps: { probe, lookup: async (host: string) => { seen.lookups.push(host); if (!addresses[host]) throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); return addresses[host]!; },
    traceroute: { runner, platform: 'linux' as const } } };
}

test('incoming OK and outgoing blocked', async () => {
  const { seen, deps } = network({ 587: blocked });
  const report = await runOutlookMailCheck([account()], deps);
  assert.equal(report.verdict, 'OUTGOING_FAILED');
  assert.deepEqual(report.servers.map(item => [item.role, item.host, item.port, item.status]), [['incoming', 'imap.company.com', 993, 'OK'], ['outgoing', 'smtp.company.com', 587, 'TCP_BLOCKED']]);
  assert.deepEqual(seen.ports.sort(), ['93.184.216.34:993:imap:tls', '93.184.216.35:587:smtp']);
  assert.deepEqual(seen.timeouts, [OUTLOOK_ROUTE_TIMEOUT_MS, OUTLOOK_ROUTE_TIMEOUT_MS]);

  const reply = composeOutlook(config([account()]), report, 'en');
  assert.match(reply.answer, /^Classic Outlook \(Windows\) uses incoming imap\.company\.com:993 and outgoing smtp\.company\.com:587\. Sending mail is affected: smtp\.company\.com did not accept a connection on port 587 \(blocked or down\)\. Receiving looks fine\. Please open an IT Support request/);
  assert.equal(reply.escalate, true);
  const text = reply.diagnosticReport.text;
  assert.match(text, /^Incoming IMAP imap\.company\.com:993 · DNS [\d.]+ ms · TCP 20 ms · TLS 30 ms · greeting 80 ms · OK$/m);
  assert.match(text, /^Outgoing SMTP smtp\.company\.com:587 · DNS [\d.]+ ms · TCP n\/a · TCP_BLOCKED \(TIMEOUT\)$/m);
  assert.match(text, /^Route to imap\.company\.com: reached · 2 hops · median 42 ms$/m);
  assert.match(text, /^Route to smtp\.company\.com: not reached · last reply from hop 1, median 2\.1 ms$/m);
  assert.match(composeOutlook(config([account()]), report, 'bn').answer, /মেইল পাঠানোয় সমস্যা/);
});

test('one host for both directions is resolved and traced once; at most two hosts are traced', async () => {
  const same = network();
  const report = await runOutlookMailCheck([account({ incomingHost: 'mail.company.com', outgoingHost: 'mail.company.com' })], same.deps);
  assert.equal(report.verdict, 'HEALTHY');
  assert.deepEqual([same.seen.lookups, same.seen.traces, same.seen.ports.length], [['mail.company.com'], ['93.184.216.36'], 2]);
  assert.match(composeOutlook(config([account()]), report, 'en').answer, /Both the incoming and outgoing servers answer normally/);

  const many = network();
  const office = account({ label: 'Account 2', protocol: 'exchange', incomingHost: 'outlook.office365.com', incomingPort: null, outgoingHost: 'smtp.office365.com', outgoingPort: null });
  const both = await runOutlookMailCheck([account(), office, account({ label: 'Account 3' })], many.deps);
  assert.equal(many.seen.traces.length, 2);
  assert.ok(many.seen.ports.includes('93.184.216.38:443:https:tls') && many.seen.ports.includes('93.184.216.39:587:smtp'), 'default ports');
  assert.equal(many.seen.ports.length, 4, 'repeated servers are tested once');
  assert.deepEqual(both.servers[0]!.accounts, ['Account 1 (company.com)', 'Account 3']);
});

test('an internal mail server is reported and never contacted', async () => {
  for (const host of ['hidden.company.com', 'split.company.com', 'mail.corp.local', 'exch01', '10.1.2.3', '127.0.0.1', 'metadata.azure.com']) {
    const { seen, deps } = network();
    const report = await runOutlookMailCheck([account({ incomingHost: host, outgoingHost: host })], deps);
    assert.equal(report.verdict, 'INTERNAL_ONLY', host);
    assert.deepEqual([seen.ports, seen.traces, report.routes], [[], [], []], host);
    const reply = composeOutlook(config([account()]), report, 'en');
    assert.match(reply.answer, /internal company mail server, so I did not test it\. It is only reachable from inside the office LAN or VPN/);
    assert.equal(reply.escalate, false);
  }
  const mixed = await runOutlookMailCheck([account({ incomingHost: 'hidden.company.com' })], network().deps);
  assert.equal(mixed.verdict, 'PARTLY_TESTED', 'never called healthy when one side was not tested');
});

test('unknown names, unusual ports, slow servers and missing transports', async () => {
  const missing = await runOutlookMailCheck([account({ incomingHost: 'nope.company.com' })], network().deps);
  assert.deepEqual([missing.verdict, missing.servers[0]!.status, missing.servers[0]!.error], ['INCOMING_FAILED', 'DNS_FAILED', 'ENOTFOUND']);
  const unusual = network();
  const odd = await runOutlookMailCheck([account({ incomingPort: 22 })], unusual.deps);
  assert.deepEqual([odd.verdict, odd.servers[0]!.status, odd.servers[0]!.error], ['PARTLY_TESTED', 'NOT_TESTED', 'UNUSUAL_PORT']);
  assert.ok(!unusual.seen.ports.some(item => item.includes(':22:')));
  assert.equal((await runOutlookMailCheck([account()], network({ 993: { ...good, tlsMs: 2000, bannerMs: 2100 } }).deps)).verdict, 'SLOW');
  assert.equal((await runOutlookMailCheck([], network().deps)).verdict, 'NO_SERVERS');
  await assert.rejects(runOutlookMailCheck([account()]), /OFFLINE_TEST_MODE/);

  // Five accounts with the longest names still fit the conversation's 1600-character report limit.
  const long = (index: number) => `${'a'.repeat(60)}.${'b'.repeat(60)}.mail${index}.com`;
  const accounts = Array.from({ length: 5 }, (_, index) => account({ label: `Account ${index + 1} (${long(index)})`, incomingHost: long(index), outgoingHost: long(index) }));
  const big = await runOutlookMailCheck(accounts, { ...network().deps, lookup: async () => ['93.184.216.34'] });
  assert.ok(composeOutlook(config(accounts), big, 'en').diagnosticReport.text.length <= 1600);
});

// --- Ask AIIT and Verify in Terminal -----------------------------------------------------------------------------

test('Ask AIIT routes Outlook server asks to the check and leaves other Outlook questions alone', () => {
  for (const message of ['check outlook', 'check my outlook mail servers', 'outlook incoming outgoing server', 'outlook route', 'check outlook smtp imap', 'আউটলুক মেইল চেক', 'traceroute outlook servers', 'Test Outlook']) {
    assert.equal(planTier1(message, [], {})?.topic, 'outlook', message);
  }
  for (const message of ['How do I change my Outlook signature?', 'check my outlook calendar', 'check my outlook password', 'What is an Outlook server? explain',
    'Outlook stuck in outbox, smtp.acme-mail.com port 587', 'traceroute outlook.office365.com', 'check my device status']) assert.notEqual(planTier1(message, [], {})?.topic, 'outlook', message);
  assert.equal(isOutlookCheckAsk('check outlook.office365.com'), false);
  assert.equal(planTier1('check again', ['check outlook'], {})?.topic, 'outlook');
});

test('the answer is honest when there is nothing to test', () => {
  assert.match(composeOutlook(null, null, 'en').answer, /no recent Outlook reading/);
  assert.match(composeOutlook({ detected: false, client: 'none', accounts: [] }, null, 'en').answer, /Outlook is not set up on this device.*"check outlook for yourcompany\.com"$/);
  const note = 'Outlook for Mac is installed, but it does not show its mail servers to AIIT.';
  const hidden = composeOutlook(config([], { client: 'outlook_mac', note }), null, 'en');
  assert.match(hidden.answer, /found Outlook for Mac .* did not test any\. You can also ask: "check outlook for yourcompany\.com"$/);
  assert.ok(!hidden.answer.includes(note), 'the note is shown once, in the report');
  assert.equal(hidden.diagnosticReport.text.split(note).length, 2);
  assert.match(composeOutlook(config([], { client: 'outlook_mac', note }), null, 'bn').answer, /"check outlook for yourcompany\.com"/);
  assert.match(composeOutlook(config([account()]), null, 'en').answer, /could not run right now/);
});

test('verifyCommandForTier1 tests both servers and the route, with every host and port checked', () => {
  const targets = { incoming: { host: 'imap.company.com', port: 993 }, outgoing: { host: 'smtp.company.com', port: 587 } };
  const command = (platform: 'macos' | 'linux' | 'windows', value = targets as Parameters<typeof verifyCommandForTier1>[4]) => verifyCommandForTier1('diag.mail.outlook_check', platform, null, undefined, value)?.command;
  const unix = 'nc -vz -w 3 imap.company.com 993; nc -vz -w 3 smtp.company.com 587; traceroute -n -m 15 -q 3 -w 1 smtp.company.com';
  assert.equal(command('macos'), unix);
  assert.equal(command('linux'), unix);
  assert.equal(command('windows'), 'Test-NetConnection -ComputerName imap.company.com -Port 993; Test-NetConnection -ComputerName smtp.company.com -Port 587; tracert -d -h 15 -w 1000 smtp.company.com');
  assert.equal(command('macos', { incoming: targets.incoming, outgoing: null }), 'nc -vz -w 3 imap.company.com 993; traceroute -n -m 15 -q 3 -w 1 imap.company.com');
  for (const host of ['a.com; id', '$(id).com', '10.0.0.1', 'mail.corp.local', 'x@y.com']) assert.equal(command('macos', { incoming: { host, port: 993 }, outgoing: null }) ?? null, null, host);
  for (const port of [0, 65536, 1.5, Number.NaN, '587; id' as unknown as number]) assert.equal(command('windows', { incoming: null, outgoing: { host: 'smtp.company.com', port } }) ?? null, null, String(port));
  assert.equal(verifyCommandForTier1('diag.mail.outlook_check'), null);
});

test('Ask AIIT checks the servers from signed telemetry; only the device owner sees them', async t => {
  const old = process.env.AIIT_PROACTIVE_MONITORING;
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  t.after(() => { if (old === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = old; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-outlook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = runtimeFixture();
  const employee = seed.users[0]!;
  const technician = seed.users.find(user => user.roleName === 'IT_ADMIN')!;
  Object.assign(technician, { sbuId: employee.sbuId, sbuCode: employee.sbuCode });
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const { seen, deps } = network({ 587: blocked });
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { aiRuntime: new DeterministicMockAIOrchestrator(), tier1: deps });
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const token = await login(employee.email);
  const ask = async (message: string, as = token) => (await app.inject({ method: 'POST', url: '/api/ai/ask', token: as, body: { message } })).data;

  const before = await ask('check outlook');
  assert.equal(before.diagnosticReport.verdict, 'NO_READING');
  assert.equal(before.verifyCommand, null);

  const admin = await login('cto@example.test');
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: admin, body: { expectedHostname: 'mail-pc', platform: 'windows', assignedUserId: employee.id, sbuId: employee.sbuId } });
  const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: { enrollmentToken: issued.data.enrollmentToken, hostname: 'mail-pc', platform: 'windows', capabilities: { telemetryProtocolVersion: '1.0' } } });
  assert.equal(enrolled.status, 201);
  for (let n = 1; n <= 4; n++) {
    // An unreachable gateway opens an incident, whose stored snapshot must not carry the servers.
    const body = telemetry(config([account()]));
    const envelope = signAgentTelemetryEnvelope({ deviceId: enrolled.data.device.id, report: { ...body, sequenceNumber: n, signals: { network: { ...body.signals.network, gatewayReachable: false } } } as AgentTelemetryReport },
      Buffer.from(enrolled.data.jobVerificationKeyHex, 'hex'));
    assert.equal((await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', body: { envelopes: [envelope] }, headers: { 'x-agent-device-id': enrolled.data.device.id,
      'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret } })).status, 200);
  }

  const reply = await ask('check my outlook mail servers');
  assert.equal(reply.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(reply.diagnosticReport.probe, 'diag.mail.outlook_check');
  assert.equal(reply.diagnosticReport.verdict, 'OUTGOING_FAILED');
  assert.equal(reply.repairAuthorized, false);
  assert.match(reply.answer, /incoming imap\.company\.com:993 and outgoing smtp\.company\.com:587/);
  assert.equal(reply.verifyCommand.command, 'Test-NetConnection -ComputerName imap.company.com -Port 993; Test-NetConnection -ComputerName smtp.company.com -Port 587; tracert -d -h 15 -w 1000 smtp.company.com');
  assert.equal(seen.traces.length, 2);
  assert.deepEqual(outlookVerifyTargets(reply.diagnosticReport.data).outgoing, { host: 'smtp.company.com', port: 587 });

  const own = (await app.inject({ method: 'GET', url: '/api/device-health', token })).data.items[0];
  assert.deepEqual(own.outlookMail.accounts, [account()]);
  const staffToken = await login(technician.email);
  const staff = (await app.inject({ method: 'GET', url: '/api/device-health', token: staffToken })).data.items[0];
  assert.ok(staff.signals.network.latest && staff.proactiveIncidents.length > 0);
  assert.doesNotMatch(JSON.stringify(staff), /outlookMail|imap\.company\.com/);
  assert.equal((await ask('check outlook', staffToken)).diagnosticReport.verdict, 'NO_READING', 'someone else\'s device is never used');
});

// --- A named domain ----------------------------------------------------------------------------------------------

const missingRecord = () => Object.assign(new Error('x'), { code: 'ENODATA' });
const mxRecords: Record<string, string[]> = { 'company.com': ['company-com.mail.protection.outlook.com'], 'hotmail.com': ['hotmail-com.olc.protection.outlook.com'],
  'gmail.com': ['alt1.gmail-smtp-in.l.google.com', 'gmail-smtp-in.l.google.com'], 'workspace.com': ['aspmx2.googlemail.com'],
  'custom.com': ['backup.custom.com', 'mx1.custom.com'], 'inside.com': ['mail.corp.local'], 'nomail.com': [''], 'fake.com': ['mail.protection.outlook.com.evil.net'] };
const resolver: DnsResolverLike = {
  resolve4: async host => { if (host === 'mail.company.com') return ['93.184.216.36']; if (host === 'hidden.company.com') return ['10.0.0.5']; throw missingRecord(); },
  resolve6: async () => { throw missingRecord(); }, resolveTxt: async () => { throw missingRecord(); },
  // The last listed host has the best (lowest) priority.
  resolveMx: async host => { if (host === 'broken.com') throw Object.assign(new Error('x'), { code: 'ESERVFAIL' }); const hosts = mxRecords[host]; if (!hosts) throw missingRecord();
    return hosts.map((exchange, index) => ({ exchange, priority: 50 - index * 10 })); },
};
const domainAddresses: Record<string, string[]> = { ...addresses, 'mail.protection.outlook.com.evil.net': ['93.184.216.43'] };
async function domainCheck(domain: string, plan: Record<number, PortProbeResult> = {}) {
  const { seen, deps } = network(plan);
  const report = await runOutlookDomainCheck(domain, { ...deps, resolver, lookup: async host => { seen.lookups.push(host); return domainAddresses[host] ?? []; } });
  return { seen, report, reply: composeOutlookDomain(report as typeof report & { source: OutlookDomainSource }, 'en'),
    servers: report.servers.map(item => `${item.role} ${item.host}:${item.port} ${item.status}`) };
}

test('a Microsoft 365 or Google MX record selects that provider\'s Outlook servers', async () => {
  const m365 = await domainCheck('company.com');
  assert.deepEqual(m365.servers, ['incoming outlook.office365.com:993 OK', 'outgoing smtp.office365.com:587 OK']);
  assert.deepEqual(m365.seen.traces, ['93.184.216.38', '93.184.216.39']);
  assert.match(m365.reply.answer, /^Checked via DNS for company\.com \(detected Microsoft 365 \/ MX: company-com\.mail\.protection\.outlook\.com\), not read from your Outlook: incoming outlook\.office365\.com:993 and outgoing smtp\.office365\.com:587\. Both/);
  assert.match(m365.reply.diagnosticReport.text, /^Checked via DNS for company\.com \(detected Microsoft 365/);
  assert.equal((await domainCheck('hotmail.com')).report.source?.provider, 'microsoft365');
  assert.equal((await domainCheck('company.com', { 587: blocked })).reply.escalate, true, 'a known provider server that fails is a real finding');

  for (const domain of ['gmail.com', 'workspace.com']) {
    const google = await domainCheck(domain);
    assert.deepEqual(google.servers, ['incoming imap.gmail.com:993 OK', 'outgoing smtp.gmail.com:587 OK'], domain);
    assert.match(google.reply.answer, /detected Google Workspace \/ Gmail \/ MX: /);
    assert.equal(google.seen.traces.length, 2);
  }
  assert.equal((await domainCheck('fake.com')).report.source?.provider, 'custom', 'only the end of the MX name counts');
});

test('another provider uses the best MX host, or the named host itself when it has no MX', async () => {
  const custom = await domainCheck('custom.com');
  assert.deepEqual(custom.servers, ['incoming mx1.custom.com:993 OK', 'outgoing mx1.custom.com:587 OK', 'outgoing mx1.custom.com:465 OK']);
  assert.deepEqual([custom.seen.lookups, custom.seen.traces], [['mx1.custom.com'], ['93.184.216.42']], 'one host: one lookup and one trace');
  assert.match(custom.reply.answer, /^Checked via DNS for custom\.com \(MX: mx1\.custom\.com\), not read from your Outlook/);

  const direct = await domainCheck('mail.company.com', { 465: blocked });
  assert.deepEqual(direct.servers, ['incoming mail.company.com:993 OK', 'outgoing mail.company.com:587 OK', 'outgoing mail.company.com:465 NOT_OFFERED']);
  assert.equal(direct.report.verdict, 'HEALTHY', 'one working sending port is enough');
  assert.match(direct.reply.answer, /no MX record, the name itself was used/);
  assert.deepEqual(outlookVerifyTargets((await domainCheck('mail.company.com', { 587: blocked })).report).outgoing, { host: 'mail.company.com', port: 465 });

  const closed = await domainCheck('custom.com', { 993: blocked, 587: blocked, 465: blocked });
  assert.equal(closed.report.verdict, 'BOTH_FAILED');
  assert.match(closed.reply.answer, /checks both failed.*Outlook may use a different server, so this does not prove a fault/);
  assert.equal(closed.reply.escalate, false);
});

test('private, internal and malformed domains are refused before any lookup; unusable domains are explained', async () => {
  const silent = new Proxy({} as DnsResolverLike, { get: () => () => { throw new Error('must not look up'); } });
  for (const bad of ['mail.corp.local', 'localhost', 'mail.internal', '192.168.1.1', '8.8.8.8', 'a.com;id', 'metadata.google.internal']) {
    await assert.rejects(runOutlookDomainCheck(bad, { ...network().deps, resolver: silent }), /INVALID_HOSTNAME/, bad);
  }
  for (const [domain, code] of [['nowhere.com', 'UNRESOLVED'], ['nomail.com', 'NO_MAIL_SERVICE'], ['broken.com', 'LOOKUP_FAILED']] as const) {
    await assert.rejects(domainCheck(domain), new RegExp(code), domain);
    assert.ok(composeOutlookDomainRefusal(new Tier1ProbeRefused(code), 'en').answer.length > 40);
  }
  for (const domain of ['inside.com', 'hidden.company.com']) {
    const internal = await domainCheck(domain);
    assert.equal(internal.report.verdict, 'INTERNAL_ONLY', domain);
    assert.deepEqual([internal.seen.ports, internal.seen.traces], [[], []], domain);
  }
  assert.match(composeOutlookDomainRefusal(new Tier1ProbeRefused('INVALID_HOSTNAME'), 'en').answer, /only checks public mail domains/);
});

test('Ask AIIT takes the domain from the question, end to end', async t => {
  for (const [message, domain] of [['check outlook for gmail.com', 'gmail.com'], ['check outlook mail.company.com', 'mail.company.com'], ['outlook route for company.com', 'company.com'],
    ['check outlook for tawsif@company.com', 'company.com'], ['check outlook for login.company.com?', 'login.company.com'], ['check outlook for mail.corp.local', 'mail.corp.local'], ['check outlook', null]] as const) {
    assert.deepEqual(planTier1(message, [], {}), { topic: 'outlook', domain, mailHost: null }, message);
  }
  assert.equal(planTier1('check dns for company.com outlook', [], {})?.topic, 'dns');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-outlook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = runtimeFixture();
  const employee = seed.users[0]!;
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const { seen, deps } = network();
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { aiRuntime: new DeterministicMockAIOrchestrator(), tier1: { ...deps, resolver } });
  const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: employee.email } })).data.token as string;
  const ask = async (message: string) => (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message } })).data;
  const reply = await ask('check outlook for company.com');
  assert.equal(reply.diagnosticReport.verdict, 'HEALTHY');
  // No enrolled device: the macOS form. Both forms use the discovered servers.
  assert.equal(reply.verifyCommand.command, 'nc -vz -w 3 outlook.office365.com 993; nc -vz -w 3 smtp.office365.com 587; traceroute -n -m 15 -q 3 -w 1 smtp.office365.com');
  assert.equal(verifyCommandForTier1('diag.mail.outlook_check', 'windows', null, undefined, outlookVerifyTargets(reply.diagnosticReport.data))?.command,
    'Test-NetConnection -ComputerName outlook.office365.com -Port 993; Test-NetConnection -ComputerName smtp.office365.com -Port 587; tracert -d -h 15 -w 1000 smtp.office365.com');
  const probes = seen.ports.length;
  const refused = await ask('check outlook for mail.corp.local');
  assert.match(refused.answer, /only checks public mail domains/);
  assert.equal(refused.verifyCommand, null);
  assert.equal(seen.ports.length, probes, 'nothing ran');
});

// --- Which account? ----------------------------------------------------------------------------------------------

const office = (): OutlookMailAccount => ({ label: 'Account 2 (office365.com)', protocol: 'exchange', incomingHost: 'outlook.office365.com', incomingPort: 443, outgoingHost: 'smtp.office365.com', outgoingPort: 587, tls: true });

test('account choices: button prompts always count, short replies only after AIIT asked', () => {
  for (const asked of [true, false]) {
    assert.deepEqual(outlookAccountChoice('Check Outlook account 2 (office365.com)', asked), { number: 2, domain: 'office365.com' });
    assert.deepEqual(outlookAccountChoice('check outlook account 2', asked), { number: 2, domain: null });
    assert.equal(outlookAccountChoice('Check all Outlook accounts', asked), 'all');
  }
  for (const [reply, choice] of [['1', { number: 1, domain: null }], ['2.', { number: 2, domain: null }], ['২', { number: 2, domain: null }], ['account 2', { number: 2, domain: null }], ['Account 2 (office365.com)', { number: 2, domain: 'office365.com' }],
    ['all', 'all'], ['both', 'all'], ['Check all', 'all'], ['সবগুলো', 'all'], ['office365.com', { domain: 'office365.com' }], ['tawsif@company.com', { domain: 'company.com' }]] as const) {
    assert.deepEqual(outlookAccountChoice(reply, true), choice, reply);
    assert.equal(outlookAccountChoice(reply, false), null, `${reply} means nothing on its own`);
  }
  for (const other of ['my printer is not printing', 'why is account 2 slow?', 'check outlook', '10', 'is company.com down today?', 'cancel']) assert.equal(outlookAccountChoice(other, true), null, other);

  const accounts = [account(), office()];
  assert.deepEqual(chosenOutlookAccounts(accounts, { number: 2, domain: 'office365.com' }), [office()]);
  assert.deepEqual(chosenOutlookAccounts(accounts, { number: 1, domain: 'office365.com' }), [], 'a button from an older list never checks the wrong account');
  assert.deepEqual(chosenOutlookAccounts(accounts, { number: 3, domain: null }), []);
  assert.deepEqual(chosenOutlookAccounts(accounts, { domain: 'company.com' }), [account()]);
  assert.equal(planTier1('check my outlook account', [], {})?.topic, 'outlook');
  assert.notEqual(planTier1('check my outlook account password', [], {})?.topic, 'outlook');
});

/** A signed-in employee whose own device reports these Outlook accounts (null: an older agent without Outlook readings). */
async function employeeWith(t: TestContext, accounts: OutlookMailAccount[] | null, plan: Record<number, PortProbeResult> = {}) {
  const old = process.env.AIIT_PROACTIVE_MONITORING;
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  t.after(() => { if (old === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = old; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-outlook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = runtimeFixture();
  const employee = seed.users[0]!;
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const { seen, deps } = network(plan);
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { aiRuntime: new DeterministicMockAIOrchestrator(), tier1: { ...deps, resolver } });
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: await login('cto@example.test'), body: { expectedHostname: 'mail-pc', platform: 'windows', assignedUserId: employee.id, sbuId: employee.sbuId } });
  const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: { enrollmentToken: issued.data.enrollmentToken, hostname: 'mail-pc', platform: 'windows', capabilities: { telemetryProtocolVersion: '1.0' } } });
  const envelope = signAgentTelemetryEnvelope({ deviceId: enrolled.data.device.id, report: telemetry(accounts ? config(accounts) : undefined) as AgentTelemetryReport }, Buffer.from(enrolled.data.jobVerificationKeyHex, 'hex'));
  assert.equal((await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', body: { envelopes: [envelope] }, headers: { 'x-agent-device-id': enrolled.data.device.id,
    'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret } })).status, 200);
  const token = await login(employee.email);
  const history: { role: 'user' | 'assistant'; text: string }[] = [];
  /** Sends a message after `turns`, like the page does. */
  const ask = async (message: string, turns = history) => (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message, history: turns } })).data;
  return { ask, seen };
}

test('one account is checked at once, without a chooser', async t => {
  const { ask, seen } = await employeeWith(t, [account()]);
  const reply = await ask('check outlook');
  assert.equal(reply.quickChoices, undefined);
  assert.equal(reply.diagnosticReport.verdict, 'HEALTHY');
  assert.match(reply.answer, /^Classic Outlook \(Windows\) uses incoming imap\.company\.com:993/);
  assert.deepEqual([seen.ports.length, seen.traces.length], [2, 2]);
});

test('two or more accounts: AIIT asks first, then checks only the one picked', async t => {
  const { ask, seen } = await employeeWith(t, [account(), office()]);
  const asked = await ask('check outlook');
  assert.equal(asked.answer, 'I found 2 mail accounts in Outlook. Which one should I check?\n1. Account 1 (company.com) — IMAP\n2. Account 2 (office365.com) — Exchange');
  assert.deepEqual(asked.quickChoices, [{ label: 'Account 1 (company.com)', prompt: 'Check Outlook account 1 (company.com)' },
    { label: 'Account 2 (office365.com)', prompt: 'Check Outlook account 2 (office365.com)' }, { label: 'Check all', prompt: 'Check all Outlook accounts' }]);
  assert.equal(asked.verifyCommand, null);
  assert.equal(asked.escalate, false);
  assert.deepEqual([seen.lookups, seen.ports, seen.traces], [[], [], []], 'nothing is tested before the pick');
  assert.doesNotMatch(JSON.stringify(asked.quickChoices) + asked.answer, secrets);

  const turns = [{ role: 'user' as const, text: 'check outlook' }, { role: 'assistant' as const, text: asked.answer as string }];
  const pick = async (message: string, history = turns) => {
    for (const list of Object.values(seen)) list.length = 0;
    const reply = await ask(message, history);
    return { reply, hosts: reply.diagnosticReport?.data?.servers?.map((item: { host: string }) => item.host) ?? null };
  };
  const officeHosts = ['outlook.office365.com', 'smtp.office365.com'];
  for (const message of ['Check Outlook account 2 (office365.com)', 'Check Outlook account 2', '2', 'account 2', 'office365.com']) {
    const { reply, hosts } = await pick(message);
    assert.deepEqual(hosts, officeHosts, message);
    assert.deepEqual(seen.lookups.sort(), officeHosts, `${message}: only the picked account is contacted`);
    assert.match(reply.answer, /^Account 2 \(office365\.com, Classic Outlook \(Windows\)\) uses incoming outlook\.office365\.com:443/);
    assert.equal(reply.quickChoices, undefined);
    assert.equal(reply.verifyCommand.command, 'Test-NetConnection -ComputerName outlook.office365.com -Port 443; Test-NetConnection -ComputerName smtp.office365.com -Port 587; tracert -d -h 15 -w 1000 smtp.office365.com');
    assert.equal(verifyCommandForTier1('diag.mail.outlook_check', 'macos', null, undefined, outlookVerifyTargets(reply.diagnosticReport.data))?.command,
      'nc -vz -w 3 outlook.office365.com 443; nc -vz -w 3 smtp.office365.com 587; traceroute -n -m 15 -q 3 -w 1 smtp.office365.com');
  }
  assert.deepEqual((await pick('Check Outlook account 1 (company.com)', [])).hosts, ['imap.company.com', 'smtp.company.com'], 'a button works without history');
  for (const message of ['Check all Outlook accounts', 'all']) {
    assert.deepEqual((await pick(message)).hosts, ['imap.company.com', 'smtp.company.com', ...officeHosts], message);
    assert.equal(seen.traces.length, 2, 'still at most two routes');
  }
  for (const stale of ['7', 'Check Outlook account 1 (office365.com)']) {
    const { reply } = await pick(stale);
    assert.equal(reply.quickChoices.length, 3, `${stale}: asks again`);
    assert.deepEqual(seen.ports, []);
  }
  assert.match((await pick('gmail.com')).reply.answer, /^Checked via DNS for gmail\.com/, 'another domain is checked through DNS and says so');
});

test('a Bangla chooser is answered in Bangla, also after a bare number', async t => {
  const { ask } = await employeeWith(t, [account(), office()]);
  const asked = await ask('আউটলুক মেইল চেক');
  assert.match(asked.answer, /^Outlook-এ 2টি মেইল অ্যাকাউন্ট পেয়েছি। কোনটি পরীক্ষা করব\?\n1\. Account 1/);
  for (const message of ['2', asked.quickChoices[1].prompt as string]) {
    const reply = await ask(message, [{ role: 'user', text: 'আউটলুক মেইল চেক' }, { role: 'assistant', text: asked.answer }]);
    assert.match(reply.answer, /ইনকামিং outlook\.office365\.com:443/, message);
    assert.equal(reply.aiRuntime.language, 'bn');
  }
});

// --- General Outlook trouble -------------------------------------------------------------------------------------

const STARTER = 'I’m having trouble with email or Outlook.';

test('general Outlook trouble starts the check; setup, sign-in, the app itself and other topics do not', () => {
  for (const message of [STARTER, "I'm having trouble with email or Outlook", 'ইমেইল বা Outlook ব্যবহার করতে সমস্যা হচ্ছে।', 'Outlook is not working', 'Outlook is not working again.', 'Outlook isn’t working', "Outlook can't send or receive",
    "Outlook can't send or receive emails", 'Outlook problem', 'Outlook is not connecting', 'My Outlook account is not syncing', 'I am not getting any emails in Outlook', 'Is Outlook down?', 'Outlook stuck in outbox',
    'আউটলুক কাজ করছে না', 'আউটলুক ইমেইল যাচ্ছে না', 'Outlook mail jacche na', 'outlook kaj korche na', 'amar outlook e mail ashche na keno']) {
    assert.equal(isOutlookCheckAsk(message), true, message);
    assert.equal(planTier1(message, [], {})?.topic, 'outlook', message);
  }
  for (const message of ['How do I configure Outlook?', 'Outlook signature missing', 'Outlook password expired', 'how do I set up Outlook', 'I have a problem, how to install Outlook', 'Outlook setup problem', 'Outlook calendar is not syncing',
    'Outlook rules are not working', 'Outlook add-in error', 'Outlook folders problem', 'Outlook sign-in problem', 'I am having trouble signing in to Outlook', 'Outlook MFA not working', 'Outlook account locked', 'Outlook license problem',
    'Outlook will not open', 'Outlook keeps crashing, big problem', 'Outlook search is not working', 'Outlook attachment problem', 'আউটলুক পাসওয়ার্ড সমস্যা', 'আউটলুক খুলছে না',
    'Outlook is working now, thanks', 'No problem with Outlook', 'My internet is not working and Outlook is offline', 'I use Outlook every day']) {
    assert.equal(isOutlookCheckAsk(message), false, message);
    assert.notEqual(planTier1(message, [], {})?.topic, 'outlook', message);
  }
  assert.equal(planTier1('How can I fix Outlook not working?', [], {}), null, 'a how-to question stays with the help guides');
  assert.equal(planTier1('Outlook mail jacche na', [], { AIIT_CORPORATE_MAIL_DOMAIN: 'acme-mail.com' })?.otherwise?.topic, 'email', 'without a reading the corporate mail probe still runs');
});

test('the email starter prompt: one account is checked at once, two or more ask which one', async t => {
  for (const message of [STARTER, "Outlook can't send or receive emails"]) {
    const one = await employeeWith(t, [account()]);
    const checked = await one.ask(message);
    assert.equal(checked.diagnosticReport.probe, 'diag.mail.outlook_check', message);
    assert.equal(checked.diagnosticReport.verdict, 'HEALTHY');
    assert.deepEqual(one.seen.ports.length, 2);
    assert.match(checked.verifyCommand.command, /imap\.company\.com -Port 993/);

    const two = await employeeWith(t, [account(), office()]);
    const asked = await two.ask(message);
    assert.equal(asked.diagnosticReport.verdict, 'CHOOSE_ACCOUNT', message);
    assert.equal(asked.quickChoices.length, 3);
    assert.deepEqual(two.seen.ports, []);
    const picked = await two.ask('2', [{ role: 'user', text: message }, { role: 'assistant', text: asked.answer }]);
    assert.deepEqual(picked.diagnosticReport.data.servers.map((item: { host: string }) => item.host), ['outlook.office365.com', 'smtp.office365.com']);
  }
});

test('the email starter prompt with no accounts gives the clean message and the domain hint', async t => {
  const { ask, seen } = await employeeWith(t, []);
  const reply = await ask(STARTER);
  assert.equal(reply.diagnosticReport.probe, 'diag.mail.outlook_check');
  assert.match(reply.answer, /You can also ask: "check outlook for yourcompany\.com"$/);
  assert.equal(reply.escalate, false);
  assert.deepEqual(seen.ports, []);
});

test('setup, signature and password questions stay with the help guides, and so does trouble without an Outlook reading', async t => {
  const { ask, seen } = await employeeWith(t, [account()]);
  for (const message of ['How do I configure Outlook?', 'Outlook signature missing', 'Outlook password expired']) {
    const reply = await ask(message);
    assert.equal(typeof reply.answer, 'string', message);
    assert.notEqual(reply.intent, 'TIER1_DIAGNOSTIC', message);
  }
  assert.deepEqual(seen.ports, []);
  const none = await employeeWith(t, null);
  assert.notEqual((await none.ask(STARTER)).intent, 'TIER1_DIAGNOSTIC', 'no reading: the help guides answer');
  assert.equal((await none.ask('check outlook')).diagnosticReport.verdict, 'NO_READING', 'an explicit check still says why it cannot run');
});

// --- New Outlook for Mac -----------------------------------------------------------------------------------------

const newAccounts = (...items: unknown[]) => JSON.stringify(items);

test('New Outlook for Mac: only the domain and account type survive, never the address', () => {
  const found = parseNewMacOutlookAccounts(newAccounts('tawsif.jawad+x@Company.com_ActiveSyncExchange_HxS', 'someone@gmail.com_InternetGoogle_HxS', 'tawsif@team.org_InternetGoogle_HxS',
    'someone@other.net_InternetImap_HxS', 'someone@hotmail.com'));
  const m365 = { protocol: 'exchange', incomingHost: 'outlook.office365.com', incomingPort: 993, outgoingHost: 'smtp.office365.com', outgoingPort: 587, tls: true };
  const google = { protocol: 'imap', incomingHost: 'imap.gmail.com', incomingPort: 993, outgoingHost: 'smtp.gmail.com', outgoingPort: 587, tls: true };
  assert.deepEqual(found, [{ label: 'Account 1 (company.com)', ...m365 }, { label: 'Account 2 (gmail.com)', ...google }, { label: 'Account 3 (team.org)', ...google },
    { label: 'Account 4 (other.net)', protocol: 'imap', incomingHost: null, incomingPort: null, outgoingHost: null, outgoingPort: null, tls: null, domain: 'other.net' }, { label: 'Account 5 (hotmail.com)', ...m365 }]);
  assert.doesNotMatch(JSON.stringify(found), secrets);
  assert.equal(valid(config(found, { client: 'outlook_mac' })), true);
  assert.equal(parseNewMacOutlookAccounts(newAccounts('a@company.com_ActiveSyncExchange_HxS', 'b@company.com_ActiveSyncExchange_HxS')).length, 1, 'the same servers are checked once');
  for (const bad of ['', 'not json', '{"a":"b@c.com"}', newAccounts(1, null, 'no-address', 'x@localhost_ActiveSyncExchange_HxS', 'x@a b.com', 'x@;id.com')]) assert.deepEqual(parseNewMacOutlookAccounts(bad), []);
  for (const domain of ['tawsif@other.net', 'Other.net', 'other', 'a.com; id']) assert.equal(valid(config([{ ...found[3]!, domain }])), false, domain);
  assert.equal(valid(config([account({ domain: 'company.com' })])), false, 'a domain is sent only when there are no servers');
});

/** Mac with Classic rows and a New Outlook account list. */
const bothMac = (classicRows: string, sorted: ReturnType<typeof ok>, calls: string[][] = []) => createDefaultTelemetryDeps('macos', 1, {
  exists: file => ['/Applications/Microsoft Outlook.app', macRoot, '/usr/bin/sqlite3', '/usr/bin/plutil'].includes(file),
  execCommand: async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === '/usr/bin/find') return ok(`${macRoot}/Main Profile/${args.includes('ProfilePreferences.plist') ? 'ProfilePreferences.plist' : 'Data/Outlook.sqlite'}\n`);
    if (bin === '/usr/bin/plutil') return sorted;
    return ok(args.at(-1) === MAC_OUTLOOK_SCHEMA_SQL ? 'AccountsMail|Account_ServerType\nAccountsExchange|Account_Name\n' : classicRows);
  } });

test('New Outlook for Mac: reads one named list, never the token or message stores, and merges with Classic', async () => {
  const calls: string[][] = [];
  const found = await collectOutlookMail(bothMac('', ok(newAccounts('tawsif@company.com_ActiveSyncExchange_HxS', 'tawsif@team.org_InternetGoogle_HxS')), calls));
  assert.deepEqual([found?.client, found?.accounts.map(item => item.label)], ['outlook_mac', ['Account 1 (company.com)', 'Account 2 (team.org)']]);
  assert.match(found!.note!, /usual servers of its provider/);
  assert.equal(valid(found), true);
  assert.doesNotMatch(JSON.stringify(found), secrets);
  assert.deepEqual(calls.filter(([bin]) => bin === '/usr/bin/plutil'), [['/usr/bin/plutil', '-extract', 'SortedAccounts', 'json', '-o', '-', `${macRoot}/Main Profile/ProfilePreferences.plist`]]);
  assert.doesNotMatch(JSON.stringify(calls), /Outlook\.Hx|HxStore/);

  const merged = await collectOutlookMail(bothMac('AccountsMail|imap.company.com|993|smtp.company.com|587|0\nAccountsExchange|||||\n',
    ok(newAccounts('a@company.com_InternetImap_HxS', 'a@team.org_ActiveSyncExchange_HxS'))));
  assert.deepEqual(merged?.accounts.map(item => [item.label, item.incomingHost]), [['Account 1 (company.com)', 'imap.company.com'], ['Account 2 (team.org)', 'outlook.office365.com']]);
  const unreadable = await collectOutlookMail(bothMac('AccountsExchange|||||\n', failed));
  assert.deepEqual(unreadable?.accounts.map(item => item.label), ['Account 1 (office365.com)'], 'Classic alone still works');
});

test('New Outlook for Mac: one account is checked at once, two or more ask first', async t => {
  const one = await employeeWith(t, parseNewMacOutlookAccounts(newAccounts('tawsif@company.com_ActiveSyncExchange_HxS')));
  for (const message of ['check outlook', STARTER]) {
    const reply = await one.ask(message);
    assert.equal(reply.quickChoices, undefined);
    assert.deepEqual(reply.diagnosticReport.data.servers.map((item: { host: string; port: number }) => `${item.host}:${item.port}`), ['outlook.office365.com:993', 'smtp.office365.com:587']);
  }
  const two = await employeeWith(t, parseNewMacOutlookAccounts(newAccounts('tawsif@company.com_ActiveSyncExchange_HxS', 'tawsif@team.org_InternetGoogle_HxS')));
  const asked = await two.ask(STARTER);
  assert.deepEqual(asked.quickChoices.map((item: { label: string }) => item.label), ['Account 1 (company.com)', 'Account 2 (team.org)', 'Check all']);
  assert.deepEqual(two.seen.ports, []);
  for (const message of [asked.quickChoices[1].prompt as string, '2', 'team.org']) {
    const reply = await two.ask(message, [{ role: 'user', text: STARTER }, { role: 'assistant', text: asked.answer }]);
    assert.match(reply.answer, /^Account 2 \(team\.org, .*imap\.gmail\.com:993/, message);
  }
});

test('an account known only by its domain is checked through DNS, and "Check all" says when it was not tested', async t => {
  const list = parseNewMacOutlookAccounts(newAccounts('tawsif@gmail.com_InternetGoogle_HxS', 'tawsif@custom.com_InternetImap_HxS'));
  const single = await employeeWith(t, parseNewMacOutlookAccounts(newAccounts('tawsif@custom.com_InternetImap_HxS')));
  assert.match((await single.ask('check outlook')).answer, /^Checked via DNS for custom\.com/);
  const { ask } = await employeeWith(t, list);
  const asked = await ask('check outlook');
  assert.match(asked.answer, /\n2\. Account 2 \(custom\.com\)$/, 'no protocol is claimed');
  const all = await ask('Check all Outlook accounts');
  assert.deepEqual(all.diagnosticReport.data.servers.map((item: { host: string }) => item.host), ['imap.gmail.com', 'smtp.gmail.com']);
  assert.match(all.answer, /Account 2 \(custom\.com\): not tested/);
  assert.equal(all.escalate, false);
});

// --- Email in general, without the word Outlook ------------------------------------------------------------------

const GENERAL_MAIL = ['check my email', 'my email is not working', "I can't send or receive emails", 'amar mail jacche na'];

test('general email checks and trouble plan the Outlook check; other email topics and named domains do not', () => {
  for (const message of [...GENERAL_MAIL, 'check mail servers', 'test my mail', 'check incoming outgoing mail', 'mail server', 'মেইল চেক', 'email problem', 'Email problem', 'mail is stuck in outbox', 'I can’t send emails',
    'আমার মেইল যাচ্ছে না', 'ইমেইল কাজ করছে না', 'my email account is not syncing', 'check my email account', 'I am not getting any emails', "I can't receive emails from clients"]) {
    const plan = planTier1(message, [], {});
    assert.deepEqual(plan, { topic: 'outlook', domain: null, mailHost: null, otherwise: null, anyMail: true }, message);
  }
  for (const message of ['my email password expired', 'how do I set up email?', 'How do I change my email signature?', 'my email account is locked', 'email sign-in problem', 'email MFA not working', 'shared calendar mail problem', 'email rules not working',
    'email attachment problem', 'email search is not working', 'I got a phishing email, please check', 'check if this email is spam', 'check my email for the invoice', 'check the email from HR', 'What is an email server?', 'What are our mail server settings?',
    'email is not working on my phone', 'scan to email is not working', 'my mailbox is full', 'I need a new email address', 'email setup problem', 'email is working now', 'send an email to the team',
    'my internet and email are not working', 'check my device status and email']) {
    assert.notEqual(planTier1(message, [], {})?.topic, 'outlook', message);
  }
  for (const message of ['mail to upstra.com is bouncing', 'check email for upstra.com', 'Email not sending to someone@upstra.com']) {
    assert.deepEqual(planTier1(message, [], {}), { topic: 'email', domain: 'upstra.com', mailHost: null }, message);
  }
  assert.equal(planTier1('check again', ['check my email'], {})?.topic, 'outlook');
});

test('general email asks: one account is checked at once, two or more ask which one', async t => {
  const one = await employeeWith(t, [account()]);
  const two = await employeeWith(t, [account(), office()]);
  for (const message of GENERAL_MAIL) {
    const checked = await one.ask(message);
    assert.deepEqual([checked.diagnosticReport.probe, checked.diagnosticReport.verdict, checked.quickChoices], ['diag.mail.outlook_check', 'HEALTHY', undefined], message);
    const asked = await two.ask(message);
    assert.deepEqual([asked.diagnosticReport.verdict, asked.quickChoices.length], ['CHOOSE_ACCOUNT', 3], message);
    assert.deepEqual(two.seen.ports, [], message);
  }
});

test('general email asks without Outlook accounts fall back and never mention an Outlook setup', async t => {
  const old = process.env.AIIT_CORPORATE_MAIL_DOMAIN;
  t.after(() => { if (old === undefined) delete process.env.AIIT_CORPORATE_MAIL_DOMAIN; else process.env.AIIT_CORPORATE_MAIL_DOMAIN = old; });
  for (const accounts of [null, []]) {
    const { ask } = await employeeWith(t, accounts);
    delete process.env.AIIT_CORPORATE_MAIL_DOMAIN;
    for (const message of GENERAL_MAIL) {
      const reply = await ask(message);
      assert.notEqual(reply.intent, 'TIER1_DIAGNOSTIC', message);
      assert.doesNotMatch(reply.answer, /Outlook is not set up|check outlook for|no recent Outlook reading/, message);
    }
    process.env.AIIT_CORPORATE_MAIL_DOMAIN = 'custom.com';
    const probed = await ask('check my email');
    assert.equal(probed.intent, 'TIER1_DIAGNOSTIC');
    assert.notEqual(probed.diagnosticReport.probe, 'diag.mail.outlook_check', 'the corporate mail domain is checked instead');
    assert.match(JSON.stringify(probed.diagnosticReport), /custom\.com/);
  }
  delete process.env.AIIT_CORPORATE_MAIL_DOMAIN;
  const { ask, seen } = await employeeWith(t, [account()]);
  for (const message of ['my email password expired', 'how do I set up email?']) assert.notEqual((await ask(message)).intent, 'TIER1_DIAGNOSTIC', message);
  assert.deepEqual(seen.ports, []);
});

// --- New Outlook for Windows -------------------------------------------------------------------------------------

/** What PowerShell prints for New Outlook with these account domains. */
const newWindows = (domains: unknown) => parseWindowsOutlook({ classic: false, newOutlook: true, accounts: [], domains })!;

test('New Outlook for Windows: PowerShell drops the address before it prints anything', () => {
  const domain = (text: string) => new RegExp(DOMAIN_AFTER_AT, 'i').exec(text)?.[1] ?? null;
  assert.deepEqual(['tawsif.jawad+x@Company.com', 'someone@mail.team.org', 'tawsif@gmail.com_InternetGoogle_HxS'].map(domain), ['Company.com', 'mail.team.org', 'gmail.com']);
  for (const other of ['tawsif', 'EBWebView', 'company.com', '@company.com', 'a@b@company.com', 'tawsif@localhost', 'a@company.com;id', 'a@company.com tawsif', 'a@company.com_b@c.com', '']) assert.equal(domain(other), null, other);

  const script = OUTLOOK_WINDOWS_SCRIPT;
  assert.ok(script.includes(`-match '${DOMAIN_AFTER_AT}'){ $domains+=$Matches[1].ToLowerInvariant() }`), 'only the domain is kept');
  assert.equal(script.slice(script.lastIndexOf('@{')), '@{accounts=@($found);classic=$classic;newOutlook=$olk;domains=@($domains)} | ConvertTo-Json -Compress -Depth 4', 'the raw values are not printed');
  assert.match(script, /Identities\\\*' .*Get-ItemProperty -LiteralPath \$k\.PSPath -Name 'EmailAddress'/, 'one identity value, read by name');
  assert.doesNotMatch(script, /Get-Content|ReadAll|UserSettings|-Recurse|token|password|cookie|FriendlyName/i, 'no file is opened');
  assert.equal(script.split("'").length % 2, 1, 'quotes are balanced');
});

test('New Outlook for Windows: domains become accounts like on the Mac, and an empty result keeps Microsoft 365', () => {
  const found = newWindows(['company.com', 'gmail.com', 'hotmail.com', 'yahoo.com', 'icloud.com']);
  assert.equal(found.client, 'outlook_new');
  assert.deepEqual(found.accounts.map(item => [item.label, item.incomingHost, item.incomingPort, item.outgoingHost]), [['Account 1 (company.com)', null, null, null], ['Account 2 (gmail.com)', 'imap.gmail.com', 993, 'smtp.gmail.com'],
    ['Account 3 (hotmail.com)', 'outlook.office365.com', 993, 'smtp.office365.com'], ['Account 4 (yahoo.com)', 'imap.mail.yahoo.com', 993, 'smtp.mail.yahoo.com'], ['Account 5 (icloud.com)', 'imap.mail.me.com', 993, 'smtp.mail.me.com']]);
  assert.equal(found.accounts[0]!.domain, 'company.com');
  assert.match(found.note!, /signed in to Office/);
  assert.equal(valid(found), true);
  assert.deepEqual(newWindows('gmail.com').accounts.map(item => item.label), ['Account 1 (gmail.com)'], 'one domain printed without a list');
  assert.equal(newWindows(['gmail.com', 'gmail.com']).accounts.length, 1);
  // Nothing usable (an address that slipped through included): the single Microsoft 365 account, as before.
  for (const empty of [undefined, null, [], ['tawsif@company.com', 'localhost', 5]]) {
    const fallback = newWindows(empty);
    assert.deepEqual(fallback.accounts, [{ label: 'Account 1 (office365.com)', protocol: 'exchange', incomingHost: 'outlook.office365.com', incomingPort: 443, outgoingHost: 'smtp.office365.com', outgoingPort: 587, tls: true }]);
    assert.doesNotMatch(JSON.stringify(fallback), secrets);
  }
  const classic = parseWindowsOutlook({ classic: true, newOutlook: true, accounts: [imapItem], domains: ['gmail.com'] })!;
  assert.deepEqual([classic.client, classic.accounts], ['outlook_classic', [account()]], 'Classic accounts win');
});

test('New Outlook for Windows: one account is checked at once, two or more show the picker', async t => {
  const one = await employeeWith(t, newWindows(['gmail.com']).accounts);
  const checked = await one.ask('check my email');
  assert.equal(checked.quickChoices, undefined);
  assert.deepEqual(checked.diagnosticReport.data.servers.map((item: { host: string }) => item.host), ['imap.gmail.com', 'smtp.gmail.com']);
  const custom = await employeeWith(t, newWindows(['custom.com']).accounts);
  assert.match((await custom.ask('check outlook')).answer, /^Checked via DNS for custom\.com/);

  const two = await employeeWith(t, newWindows(['custom.com', 'gmail.com']).accounts);
  const asked = await two.ask('check outlook');
  assert.deepEqual(asked.quickChoices.map((item: { label: string }) => item.label), ['Account 1 (custom.com)', 'Account 2 (gmail.com)', 'Check all']);
  assert.deepEqual(two.seen.ports, []);
  const picked = await two.ask('2', [{ role: 'user', text: 'check outlook' }, { role: 'assistant', text: asked.answer }]);
  assert.deepEqual(picked.diagnosticReport.data.servers.map((item: { host: string }) => item.host), ['imap.gmail.com', 'smtp.gmail.com']);
  assert.match(picked.verifyCommand.command, /^Test-NetConnection -ComputerName imap\.gmail\.com -Port 993/);
});
