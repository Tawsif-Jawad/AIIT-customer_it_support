/**
 * Outlook mail servers configured on a device: which servers and ports Outlook uses, nothing about who uses them.
 * Email addresses, usernames, passwords and tokens are never part of it. `label` names a domain only ("Account 1 (company.com)"):
 * the mail server's, or for New Outlook for Mac the part after the @ of the account's address.
 */
import { isIP } from 'node:net';
import { cleanDeviceText } from './device-identity.ts';

export type OutlookClient = 'outlook_classic' | 'outlook_new' | 'outlook_mac' | 'none';

export interface OutlookMailAccount {
  label: string;
  protocol: 'imap' | 'pop3' | 'exchange';
  incomingHost: string | null;
  incomingPort: number | null;
  outgoingHost: string | null;
  outgoingPort: number | null;
  /** Whether the incoming connection is encrypted from the start; null when Outlook does not say. */
  tls: boolean | null;
  /** Set only when Outlook records the account's domain but not its servers: they are looked up in DNS when checked. */
  domain?: string;
}

export interface OutlookMailConfig {
  detected: boolean;
  client: OutlookClient;
  accounts: OutlookMailAccount[];
  note?: string;
}

export const OUTLOOK_MAX_ACCOUNTS = 5;
/** True for an account whose mail servers still have to be found through its domain's DNS. */
export const isDomainOnlyAccount = (account: OutlookMailAccount): account is OutlookMailAccount & { domain: string } =>
  !!account.domain && !account.incomingHost && !account.outgoingHost;
export const M365_MAIL_ENDPOINTS = { incomingHost: 'outlook.office365.com', incomingPort: 443, outgoingHost: 'smtp.office365.com', outgoingPort: 587 } as const;

const hostPattern = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** A bare server name or IPv4 address in lower case (internal names included), or null. An email address or URL never passes. */
export function cleanMailHost(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  const host = value.trim().toLowerCase().replace(/\.$/, '');
  return hostPattern.test(host) ? host : null;
}

export function cleanMailPort(value: unknown): number | null {
  const port = typeof value === 'string' && /^\d{1,5}$/.test(value.trim()) ? Number(value) : value;
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** "Account 1 (company.com)" from imap.company.com; "Account 1" for an IP address, a short name or no server. */
export function outlookAccountLabel(index: number, host: string | null): string {
  const labels = host && !isIP(host) ? host.split('.') : [];
  const domain = labels.length > 2 ? labels.slice(1).join('.') : labels.length === 2 ? host : null;
  return `Account ${index + 1}${domain ? ` (${domain})` : ''}`;
}

const accountKeys = ['incomingHost', 'incomingPort', 'label', 'outgoingHost', 'outgoingPort', 'protocol', 'tls'].join();
const configKeys = new Set(['detected', 'client', 'accounts', 'note']);

/** Exactly the OutlookMailConfig fields. Anything extra (a username, a token) or shaped like an email address is refused. */
export function isOutlookMailConfig(value: unknown): value is OutlookMailConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  const host = (item: unknown) => item === null || (typeof item === 'string' && cleanMailHost(item) === item);
  const port = (item: unknown) => item === null || (typeof item === 'number' && cleanMailPort(item) === item);
  return Object.keys(config).every(key => configKeys.has(key)) && typeof config.detected === 'boolean' &&
    ['outlook_classic', 'outlook_new', 'outlook_mac', 'none'].includes(String(config.client)) &&
    (config.note === undefined || (typeof config.note === 'string' && cleanDeviceText(config.note, 400) === config.note && !config.note.includes('@'))) &&
    Array.isArray(config.accounts) && config.accounts.length <= OUTLOOK_MAX_ACCOUNTS &&
    config.accounts.every((item: Record<string, unknown> | null) => !!item && typeof item === 'object' && Object.keys(item).filter(key => key !== 'domain').sort().join() === accountKeys &&
      (item.domain === undefined || (typeof item.domain === 'string' && item.domain.includes('.') && cleanMailHost(item.domain) === item.domain && item.incomingHost === null && item.outgoingHost === null)) &&
      typeof item.label === 'string' && /^Account [1-5](?: \([a-z0-9.-]{1,253}\))?$/.test(item.label) &&
      ['imap', 'pop3', 'exchange'].includes(String(item.protocol)) && host(item.incomingHost) && host(item.outgoingHost) &&
      port(item.incomingPort) && port(item.outgoingPort) && (item.tls === null || typeof item.tls === 'boolean'));
}
