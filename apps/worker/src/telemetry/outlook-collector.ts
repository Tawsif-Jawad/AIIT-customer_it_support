/**
 * Outlook mail server discovery (Windows, macOS). Strictly read-only.
 *
 * - Windows: named server / port values of the signed-in user's Classic Outlook profile (the DefaultProfile one, or every
 *   profile when no default is set). Each value is asked for by name, so the password, username and email address values
 *   stored beside them are never read. An account is Exchange only when it records an Exchange server or its MAPI service
 *   is MSEMS: the {ED475414-...} CLSID is the profile's MAPI Account Manager key, present in every profile, IMAP-only ones too.
 * - New Outlook for Windows: the domains of the accounts signed in to Office (the EmailAddress value of each Office identity,
 *   by name) and of account folders under Olk (folder names only). PowerShell drops everything up to the @ before it prints
 *   anything. Olk\\UserSettings.json is never opened: whether it holds sign-in data is not documented.
 * - macOS: server, port and type columns of the two account tables in Outlook.sqlite, opened with `sqlite3 -readonly`.
 *   Message, contact and settings tables are never queried, and address columns are never selected.
 * - New Outlook for Mac: the SortedAccounts list of ProfilePreferences.plist ("<address>_<account type>_HxS"), read by name.
 *   The part before the @ is dropped as the list is parsed. com.microsoft.Outlook.Hx.plist (it also holds sign-in tokens) and
 *   HxStore.hxd (messages) are never opened.
 */
import os from 'node:os';
import path from 'node:path';
import {
  cleanMailHost, cleanMailPort, M365_MAIL_ENDPOINTS, OUTLOOK_MAX_ACCOUNTS, outlookAccountLabel, type OutlookMailAccount, type OutlookMailConfig,
} from '../../../../packages/shared/src/outlook-mail.ts';
import { queryWindows, windowsRecords } from './windows.ts';
import type { TelemetryCollectorDeps } from './types.ts';

/** `named`: the account's own domain, for the label, when the server's domain would not tell accounts apart. */
type Draft = Omit<OutlookMailAccount, 'label'> & { named?: string };

const none = (): OutlookMailConfig => ({ detected: false, client: 'none', accounts: [] });
/** Numbers and labels the accounts, without repeats (the same account often sits in more than one profile). */
function labelled(drafts: Draft[]): OutlookMailAccount[] {
  return [...new Map(drafts.map(draft => [JSON.stringify(draft), draft])).values()].slice(0, OUTLOOK_MAX_ACCOUNTS)
    .map(({ named, ...draft }, index) => ({ label: named ? `Account ${index + 1} (${named})` : outlookAccountLabel(index, draft.incomingHost ?? draft.outgoingHost), ...draft }));
}
const microsoft365 = (): Draft => ({ protocol: 'exchange', ...M365_MAIL_ENDPOINTS, tls: true });
const WINDOWS_OFFICE_ACCOUNTS = 'New Outlook does not show its own account list to AIIT, so these are the accounts signed in to Office on this computer. An account added only inside New Outlook may be missing.';
const ASSUMED_M365 = 'Outlook does not record the server name of an Exchange account here, so the Microsoft 365 servers (outlook.office365.com:443, smtp.office365.com:587) are assumed. A company-run Exchange server would be a different address.';

// --- Windows -----------------------------------------------------------------------------------------------------

/** The only registry values ever read. Nothing here can hold a password, a username or an email address. */
export const OUTLOOK_REGISTRY_VALUES = ['Service Name', 'IMAP Server', 'IMAP Port', 'IMAP Use SSL', 'POP3 Server', 'POP3 Port', 'POP3 Use SSL',
  'SMTP Server', 'SMTP Port', 'Exchange Server', '001f6602', '001e6602'] as const;
/** `Service Name` holds only the MAPI service type; MSEMS is Exchange (Microsoft 365 or a company-run server). */
const EXCHANGE_SERVICE = 'MSEMS';
const ACCOUNTS_KEY = '9375CFF0413111d3B88A00104B2A6676';

/** In an address, or a folder named after one ("<address>_<type>"): the domain, and nothing else. Same meaning in .NET and JavaScript. */
export const DOMAIN_AFTER_AT = '^[^@]+@((?:[A-Za-z0-9-]+[.])+[A-Za-z0-9-]+)(?:_[^@]*)?$';

// The known-folder call works without %LOCALAPPDATA%, which the agent's minimal command environment does not pass on.
export const OUTLOOK_WINDOWS_SCRIPT = `$names=@(${OUTLOOK_REGISTRY_VALUES.map(name => `'${name}'`).join(',')}); $found=@(); $classic=$false; ` +
  "foreach($v in '16.0','15.0'){ $root=\"HKCU:\\Software\\Microsoft\\Office\\$v\\Outlook\\Profiles\"; if(-not (Test-Path -LiteralPath $root)){continue}; " +
  // The active profile only, so old unused profiles add no accounts; every profile when DefaultProfile is not set.
  "$dp=(Get-ItemProperty -LiteralPath \"HKCU:\\Software\\Microsoft\\Office\\$v\\Outlook\" -Name 'DefaultProfile' -ErrorAction SilentlyContinue).DefaultProfile; " +
  `if($dp -is [string] -and $dp -and (Test-Path -LiteralPath (Join-Path $root $dp))){ $keys=@(Get-ChildItem -LiteralPath (Join-Path (Join-Path $root $dp) '${ACCOUNTS_KEY}') -ErrorAction SilentlyContinue) } ` +
  `else { $keys=@(Get-Item -Path "$root\\*\\${ACCOUNTS_KEY}\\*" -ErrorAction SilentlyContinue) }; $dp=$null; ` +
  'foreach($k in @($keys | Select-Object -First 60)){ $classic=$true; $o=@{}; ' +
  'foreach($n in $names){ $x=(Get-ItemProperty -LiteralPath $k.PSPath -Name $n -ErrorAction SilentlyContinue).$n; if($null -eq $x){continue}; ' +
  "if($x -is [byte[]]){ $o[$n]='hex:'+(($x | Select-Object -First 1024 | ForEach-Object { $_.ToString('x2') }) -join '') } else { $o[$n]=$x } }; " +
  'if($o.Count){ $found+=$o } }; if($found.Count){break} }; ' +
  "$olkPath=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Microsoft\\Olk'; $olk=Test-Path -LiteralPath $olkPath; $domains=@(); " +
  'if($olk){ $seen=@(); ' +
  "foreach($k in @(Get-Item -Path 'HKCU:\\Software\\Microsoft\\Office\\16.0\\Common\\Identity\\Identities\\*' -ErrorAction SilentlyContinue | Select-Object -First 20)){ " +
  "$seen+=(Get-ItemProperty -LiteralPath $k.PSPath -Name 'EmailAddress' -ErrorAction SilentlyContinue).EmailAddress }; " +
  '$seen+=@(Get-ChildItem -LiteralPath $olkPath -Directory -ErrorAction SilentlyContinue | Select-Object -First 60 | ForEach-Object { $_.Name }); ' +
  `foreach($s in $seen){ if($s -is [string] -and $s -match '${DOMAIN_AFTER_AT}'){ $domains+=$Matches[1].ToLowerInvariant() } }; ` +
  '$domains=@($domains | Select-Object -Unique -First 10); $seen=$null }; ' +
  '@{accounts=@($found);classic=$classic;newOutlook=$olk;domains=@($domains)} | ConvertTo-Json -Compress -Depth 4';

/** Text of a REG_SZ value, or of a REG_BINARY value (sent as `hex:...`) holding null-terminated UTF-16LE. */
export function decodeRegistryText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('hex:')) return value.trim() || null;
  const hex = value.slice(4);
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) return null;
  const text = Buffer.from(hex, 'hex').toString('utf16le').split('\0')[0]!.trim();
  return text || null;
}

/** Parses the JSON printed by OUTLOOK_WINDOWS_SCRIPT; null when it is not that. */
export function parseWindowsOutlook(raw: unknown): OutlookMailConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  let assumed = false;
  const drafts = windowsRecords(data.accounts ?? []).flatMap((item): Draft[] => {
    const host = (name: string) => cleanMailHost(decodeRegistryText(item[name]));
    const port = (name: string) => cleanMailPort(typeof item[name] === 'number' ? item[name] : decodeRegistryText(item[name]));
    const outgoing = { outgoingHost: host('SMTP Server'), outgoingPort: port('SMTP Port') };
    for (const [prefix, protocol, securePort] of [['IMAP', 'imap', 993], ['POP3', 'pop3', 995]] as const) {
      const incomingHost = host(`${prefix} Server`);
      if (!incomingHost) continue;
      const incomingPort = port(`${prefix} Port`);
      const ssl = item[`${prefix} Use SSL`];
      return [{ protocol, incomingHost, incomingPort, ...outgoing, tls: typeof ssl === 'number' ? ssl !== 0 : incomingPort === securePort ? true : null }];
    }
    const exchange = host('Exchange Server') ?? host('001f6602') ?? host('001e6602');
    if (exchange) return [{ protocol: 'exchange', incomingHost: exchange, incomingPort: 443, outgoingHost: null, outgoingPort: null, tls: true }];
    // Never from the CLSID alone: that is the MAPI Account Manager key every profile has, IMAP-only ones included.
    if (decodeRegistryText(item['Service Name'])?.toUpperCase() !== EXCHANGE_SERVICE) return []; // an address book, data file or profile root
    assumed = true;
    return [microsoft365()];
  });
  const accounts = labelled(drafts);
  if (accounts.length) return { detected: true, client: 'outlook_classic', accounts, ...(assumed ? { note: ASSUMED_M365 } : {}) };
  if (data.newOutlook === true) {
    // Bare domains only: anything else, an address included, is dropped here as well.
    const found = labelled((Array.isArray(data.domains) ? data.domains : [data.domains]).flatMap(item => {
      const domain = cleanMailHost(item);
      return domain?.includes('.') ? [newOutlookDraft(domain)] : [];
    }));
    if (found.length) return { detected: true, client: 'outlook_new', accounts: found, note: WINDOWS_OFFICE_ACCOUNTS };
    return { detected: true, client: 'outlook_new', accounts: labelled([microsoft365()]),
      note: 'New Outlook connects through Microsoft 365 cloud servers (outlook.office365.com:443 / smtp.office365.com:587) for every account, so those are the servers checked.' };
  }
  return data.classic === true
    ? { detected: true, client: 'outlook_classic', accounts: [], note: 'Classic Outlook has a profile on this computer, but no mail account with a server was found in it.' }
    : none();
}

// --- macOS -------------------------------------------------------------------------------------------------------

const SQLITE = '/usr/bin/sqlite3';
const PLUTIL = '/usr/bin/plutil';
const MAC_OUTLOOK_APP = '/Applications/Microsoft Outlook.app';
const MAC_ACCOUNT_TABLES = ['AccountsMail', 'AccountsExchange'] as const;
const sqliteArgs = (file: string, sql: string) => ['-readonly', '-batch', '-init', '/dev/null', '-list', '-noheader', '-separator', '|', file, sql];

/** Column names only, for the two account tables. */
export const MAC_OUTLOOK_SCHEMA_SQL = MAC_ACCOUNT_TABLES.map(table => `SELECT '${table}', name FROM pragma_table_info('${table}')`).join(' UNION ALL ');

const incomingWords = '(?:Incoming|Receiv(?:e|ing)|Imap|Pop3?|Exchange)(?:Mail)?';
const outgoingWords = '(?:Outgoing|Send(?:ing)?|Smtp)(?:Mail)?';
const serverColumn = (words: string) => new RegExp(`^(?:Account_)?${words}_?(?:Server|Host)(?:_?(?:Address|Host|Name))?$`, 'i');
const portColumn = (words: string) => new RegExp(`^(?:Account_)?${words}_?(?:Server_?)?Port$`, 'i');
const macColumns = [serverColumn(incomingWords), portColumn(incomingWords), serverColumn(outgoingWords), portColumn(outgoingWords), /^(?:Account_)?ServerType$/i];

/**
 * The account query for this database, built from its own column names, or null when it has no account table. Only server,
 * port and type columns can match. Outlook 16.115 has a type column but no server columns; '' stands in for a missing one.
 */
export function macOutlookAccountSql(schema: string): string | null {
  const columns = schema.split(/\r?\n/).map(line => line.split('|'));
  const selects = MAC_ACCOUNT_TABLES.filter(table => columns.some(([name]) => name === table)).map(table => {
    const names = columns.filter(([name, column]) => name === table && /^[A-Za-z0-9_]{1,64}$/.test(column ?? '')).map(([, column]) => column!);
    const picked = macColumns.map(pattern => names.find(name => pattern.test(name))).map(name => name ? `"${name}"` : "''");
    return `SELECT * FROM (SELECT '${table}', ${picked.join(', ')} FROM ${table} LIMIT 20)`;
  });
  return selects.length ? selects.join(' UNION ALL ') : null;
}

/** Parses the account query's rows. `hidden` counts mail accounts whose server Outlook does not record in the database. */
export function parseMacOutlookAccounts(stdout: string): { accounts: OutlookMailAccount[]; assumed: boolean; hidden: number } {
  const { drafts, assumed, hidden } = macClassicDrafts(stdout);
  return { accounts: labelled(drafts), assumed, hidden };
}

function macClassicDrafts(stdout: string): { drafts: Draft[]; assumed: boolean; hidden: number } {
  let assumed = false;
  let hidden = 0;
  const drafts = stdout.split(/\r?\n/).flatMap((line): Draft[] => {
    const [table, inHost, inPort, outHost, outPort, type] = line.split('|');
    if (table !== 'AccountsMail' && table !== 'AccountsExchange') return [];
    const incomingHost = cleanMailHost(inHost);
    const incomingPort = cleanMailPort(inPort);
    const outgoing = { outgoingHost: cleanMailHost(outHost), outgoingPort: cleanMailPort(outPort) };
    if (table === 'AccountsExchange') {
      if (incomingHost) return [{ protocol: 'exchange', incomingHost, incomingPort: incomingPort ?? 443, ...outgoing, tls: true }];
      assumed = true;
      return [microsoft365()];
    }
    if (!incomingHost) { hidden += 1; return []; }
    const pop = /pop/i.test(type ?? '') || incomingPort === 995 || incomingPort === 110 || /^pop3?\./.test(incomingHost);
    return [{ protocol: pop ? 'pop3' : 'imap', incomingHost, incomingPort, ...outgoing, tls: incomingPort === 993 || incomingPort === 995 ? true : null }];
  });
  return { drafts, assumed, hidden };
}

const imapServers = (incomingHost: string, outgoingHost: string): Draft => ({ protocol: 'imap', incomingHost, incomingPort: 993, outgoingHost, outgoingPort: 587, tls: true });
const newMicrosoft365 = (): Draft => ({ ...microsoft365(), incomingPort: 993 });
/** The usual servers of providers whose account type or domain says which one it is. */
const providers: { type: RegExp; domain: RegExp; servers: () => Draft }[] = [
  { type: /google/i, domain: /^(?:gmail|googlemail)\.com$/, servers: () => imapServers('imap.gmail.com', 'smtp.gmail.com') },
  { type: /exchange|office365|outlook|hotmail|microsoft/i, domain: /^(?:(?:outlook|hotmail|live)\.[a-z.]+|msn\.com)$/, servers: newMicrosoft365 },
  { type: /yahoo/i, domain: /^yahoo\.[a-z.]+$/, servers: () => imapServers('imap.mail.yahoo.com', 'smtp.mail.yahoo.com') },
  { type: /icloud/i, domain: /^(?:icloud|me|mac)\.com$/, servers: () => imapServers('imap.mail.me.com', 'smtp.mail.me.com') },
];

/** New Outlook for Mac accounts from the JSON form of SortedAccounts. Only the domain and the account type are kept. */
export function parseNewMacOutlookAccounts(stdout: string): OutlookMailAccount[] {
  return labelled(newMacDrafts(stdout));
}

function newMacDrafts(stdout: string): Draft[] {
  let list: unknown;
  try { list = JSON.parse(stdout); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).flatMap((item): Draft[] => {
    if (typeof item !== 'string' || !item.includes('@')) return [];
    const [host, ...type] = item.slice(item.lastIndexOf('@') + 1).split('_');
    const named = cleanMailHost(host);
    if (!named?.includes('.')) return [];
    return [newOutlookDraft(named, type.join('_'))];
  });
}

/** A New Outlook account: its provider's usual servers, or only the domain (looked up in DNS when checked) for any other. */
function newOutlookDraft(named: string, kind = ''): Draft {
  const provider = providers.find(entry => entry.type.test(kind)) ?? providers.find(entry => entry.domain.test(named));
  if (provider) return { ...provider.servers(), named };
  return { protocol: /pop/i.test(kind) ? 'pop3' : 'imap', incomingHost: null, incomingPort: null, outgoingHost: null, outgoingPort: null, tls: null, domain: named, named };
}

const draftDomain = (draft: Draft) => draft.named ?? /\(([^)]+)\)$/.exec(outlookAccountLabel(0, draft.incomingHost ?? draft.outgoingHost))?.[1] ?? null;

const MAC_PROVIDER_SERVERS = 'New Outlook records only each account\'s domain and type here, so the usual servers of its provider are checked. A company-run Exchange server would be a different address.';
const MAC_NO_SERVERS = 'Outlook for Mac is installed, but it does not show its mail servers to AIIT (it may have no account yet, or keep them where AIIT cannot read them). In Outlook, open Settings > Accounts to see the incoming and outgoing servers.';

async function macOutlook(deps: TelemetryCollectorDeps): Promise<OutlookMailConfig> {
  const installed = deps.exists(MAC_OUTLOOK_APP);
  const root = path.join(os.homedir(), 'Library/Group Containers/UBF8T346G9.Office/Outlook/Outlook 15 Profiles');
  const rows: string[] = [];
  if (deps.exists(root) && deps.exists(SQLITE)) {
    const listed = await deps.execCommand('/usr/bin/find', [root, '-maxdepth', '3', '-path', '*/Data/Outlook.sqlite'], 3000);
    for (const file of listed.stdout.split('\n').filter(line => line.startsWith(root)).slice(0, 3)) {
      const schema = await deps.execCommand(SQLITE, sqliteArgs(file, MAC_OUTLOOK_SCHEMA_SQL), 3000);
      const sql = schema.exitCode === 0 ? macOutlookAccountSql(schema.stdout) : null;
      const found = sql ? await deps.execCommand(SQLITE, sqliteArgs(file, sql), 3000) : null;
      if (found?.exitCode === 0) rows.push(found.stdout);
    }
  }
  const fresh: Draft[] = [];
  if (deps.exists(root) && deps.exists(PLUTIL)) {
    const listed = await deps.execCommand('/usr/bin/find', [root, '-maxdepth', '2', '-name', 'ProfilePreferences.plist'], 3000);
    for (const file of listed.stdout.split('\n').filter(line => line.startsWith(root)).slice(0, 3)) {
      const sorted = await deps.execCommand(PLUTIL, ['-extract', 'SortedAccounts', 'json', '-o', '-', file], 3000);
      if (sorted.exitCode === 0) fresh.push(...newMacDrafts(sorted.stdout));
    }
  }
  const classic = macClassicDrafts(rows.join('\n'));
  // An account can be in both places. The classic row wins when it records real servers, New Outlook's when those were assumed.
  const assumed = classic.assumed && !fresh.some(draft => draft.protocol === 'exchange');
  const recorded = classic.drafts.filter(draft => assumed || draft.incomingHost !== M365_MAIL_ENDPOINTS.incomingHost);
  const known = new Set(recorded.map(draftDomain));
  const added = fresh.filter(draft => !known.has(draftDomain(draft)));
  const accounts = labelled([...recorded, ...added]);
  const hidden = fresh.length ? 0 : classic.hidden;
  if (!installed && !accounts.length) return none();
  const note = !accounts.length ? MAC_NO_SERVERS
    : [assumed ? ASSUMED_M365 : '', added.some(draft => draft.incomingHost) ? MAC_PROVIDER_SERVERS : '', hidden ? 'Another mail account is set up, but Outlook does not record its servers here.' : ''].filter(Boolean).join(' ');
  return { detected: true, client: 'outlook_mac', accounts, ...(note ? { note } : {}) };
}

// --- Collector ---------------------------------------------------------------------------------------------------

const OUTLOOK_CACHE_MS = 5 * 60_000;
const cache = new WeakMap<TelemetryCollectorDeps, { at: number; config: Promise<OutlookMailConfig | null> }>();

/** The device's Outlook mail servers, read at most once every five minutes; null when they could not be read. */
export async function collectOutlookMail(deps: TelemetryCollectorDeps): Promise<OutlookMailConfig | null> {
  const now = deps.now();
  const cached = cache.get(deps);
  if (cached && now >= cached.at && now - cached.at < OUTLOOK_CACHE_MS) return cached.config;
  const read = async () => deps.platform === 'windows' ? parseWindowsOutlook(await queryWindows(deps, OUTLOOK_WINDOWS_SCRIPT, 8000))
    : deps.platform === 'macos' ? macOutlook(deps) : none();
  const config = read().catch(() => null);
  cache.set(deps, { at: now, config });
  return config;
}
