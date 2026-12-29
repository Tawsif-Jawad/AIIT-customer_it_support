import { outlookRunbook } from './automation-runbooks.ts';

const articles = {
  setup: 'Open Outlook account settings and review the account profile. Compare the account type against the approved setup sheet supplied by IT. Ask IT for the sheet if it is unavailable.',
  connection: 'In Outlook, check the account status and note the displayed connection error. Compare the account type against your approved setup sheet. If the problem persists, share the error code with IT without including account secrets.',
  authentication: 'Check the account identifier against your approved profile and use the usual sign-in screen. If prompts repeat or you cannot complete verification, contact IT. Never include passwords or verification codes in a support ticket.',
  configuration: 'Compare the server name, port, and encryption displayed in Outlook against the approved setup sheet supplied by IT. If the sheet is missing or a certificate warning appears, stop and contact IT. Keep certificate verification enabled.',
} as const;

type OutlookTopic = keyof typeof articles;
export const OUTLOOK_SOURCE_VERSION = '1.0.0';

export function outlookTopic(text: string): OutlookTopic | null {
  if (/\b(crash\w*|freez\w*|stolen|phishing|malware|recover\w*|delet\w*|provision\w*|compromis\w*|administrator)\b/i.test(text)) return null;
  if (/\b(authenticat\w*|sign[ -]?in|login|credential prompt|password prompt)\b/i.test(text)) return 'authentication';
  if (/\b(server|port|certificate|tls|imap|smtp|autodiscover)\b/i.test(text)) return 'configuration';
  if (/\b(connect\w*|offline|sync\w*)\b/i.test(text)) return 'connection';
  if (/\b(set[ -]?up|configur\w*|profile|add account)\b/i.test(text)) return 'setup';
  return null;
}

export function outlookArticle(topic: OutlookTopic) {
  const slug = 'synthetic-outlook-' + topic;
  return {
    id: slug, slug, title: 'Synthetic Outlook ' + topic + ' guidance',
    category: outlookRunbook.category, tags: ['outlook', topic],
    content: articles[topic], isApproved: true,
  };
}

export const syntheticOutlookArticles = (Object.keys(articles) as OutlookTopic[]).map(outlookArticle);
