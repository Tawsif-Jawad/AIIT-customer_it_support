import { mailboxRunbook } from '../../shared/src/synthetic-mailbox.ts';
import type { AIOrchestrator, ConversationOutcome, ConversationRequest, TicketTriageRequest, TriageOutcome } from '../../shared/src/ai-orchestrator-contract.ts';
import { deterministicConversation, deterministicTriage } from './deterministic-advisor.ts';
import { unlockRunbook } from '../../shared/src/synthetic-unlock.ts';
import { printerRunbook, printerSymptom } from '../../shared/src/synthetic-printer.ts';
/**
 * @it-support/connectors
 * Enterprise Connector Abstractions:
 * 1. Active Directory (Read-Only Lookup + Approval-Gated Write Bridge Blueprint)
 * 2. Self-Hosted Email Transport & Separate Mailbox Provisioning Adapter
 * 3. Provider-Agnostic AI Orchestration, Deterministic Policy Engine, and Tool Registry
 */

import {
  type KnowledgeArticle,
  type RoleName,
  type TicketSeverity,
  redactSensitiveData,
} from '../../shared/src/index.ts';

// ============================================================================
// 1. ACTIVE DIRECTORY CONNECTOR ABSTRACTION
// ============================================================================

export interface ADUserRecord {
  sAMAccountName: string;
  userPrincipalName: string;
  displayName: string;
  mail: string;
  department: string;
  sbuCode: string;
  distinguishedName: string;
  enabled: boolean;
  memberOf: string[];
}

export interface ADGroupRecord {
  cn: string;
  distinguishedName: string;
  description: string;
  members: string[];
}

export interface ADWriteActionProposal {
  actionType: 'CREATE_USER' | 'ADD_GROUP_MEMBER' | 'DISABLE_ACCOUNT';
  targetIdentifier: string;
  requestedByEmail: string;
  approvalId?: string;
  approvedByRole?: RoleName;
  dryRun: boolean;
  parameters: Record<string, unknown>;
}

export interface ActiveDirectoryAdapter {
  readonly providerName: string;
  readonly isProductionEnabled: boolean;
  getHealth(): Promise<{ status: 'MOCK_READY' | 'DISABLED' | 'CONNECTED' | 'ERROR'; details: string }>;
  lookupUserByEmail(email: string): Promise<ADUserRecord | null>;
  lookupGroupsForUser(email: string): Promise<ADGroupRecord[]>;
  proposeWriteAction(proposal: ADWriteActionProposal): Promise<{
    executed: boolean;
    dryRun: boolean;
    status: 'REQUIRES_APPROVAL' | 'DRY_RUN_VALIDATED' | 'BLOCKED_PRODUCTION_DISABLED';
    auditMessage: string;
  }>;
}

export class MockActiveDirectoryAdapter implements ActiveDirectoryAdapter {
  public readonly providerName = 'mock-onprem-ad-adapter';
  public readonly isProductionEnabled = false;

  private readonly mockDirectory: ADUserRecord[] = [
    {
      sAMAccountName: 'tawsif.zawad',
      userPrincipalName: 'employee@example.test',
      displayName: 'Synthetic Employee',
      mail: 'employee@example.test',
      department: 'Engineering & Operations',
      sbuCode: 'SBU-TECH',
      distinguishedName: 'CN=Synthetic Employee,OU=SBU-TECH,DC=directory,DC=local',
      enabled: true,
      memberOf: ['CN=All-Employees,OU=Groups,DC=directory,DC=local'],
    },
    {
      sAMAccountName: 'nadia.islam',
      userPrincipalName: 'second-employee@example.test',
      displayName: 'Synthetic Other Employee (FinTech Employee)',
      mail: 'second-employee@example.test',
      department: 'Digital Banking',
      sbuCode: 'SBU-FIN',
      distinguishedName: 'CN=Synthetic Other Employee,OU=SBU-FIN,DC=directory,DC=local',
      enabled: true,
      memberOf: ['CN=SBU-FIN-Staff,OU=Groups,DC=directory,DC=local'],
    },
    {
      sAMAccountName: 'kamal.hossain',
      userPrincipalName: 'it@example.test',
      displayName: 'Synthetic IT Administrator (IT Admin)',
      mail: 'it@example.test',
      department: 'Enterprise IT',
      sbuCode: 'SBU-CORP',
      distinguishedName: 'CN=Synthetic IT Administrator,OU=IT-Admins,DC=directory,DC=local',
      enabled: true,
      memberOf: ['CN=IT-Administrators,OU=Groups,DC=directory,DC=local'],
    },
  ];

  async getHealth() {
    return {
      status: 'MOCK_READY' as const,
      details:
        'Milestone 1 Mock AD Adapter active. Real on-prem AD LDAPS connections and write operations are disabled by security policy.',
    };
  }

  async lookupUserByEmail(email: string): Promise<ADUserRecord | null> {
    const normalized = email.trim().toLowerCase();
    return this.mockDirectory.find((u) => u.mail.toLowerCase() === normalized) || null;
  }

  async lookupGroupsForUser(email: string): Promise<ADGroupRecord[]> {
    const user = await this.lookupUserByEmail(email);
    if (!user) return [];
    return user.memberOf.map((dn) => ({
      cn: dn.split(',')[0].replace('CN=', ''),
      distinguishedName: dn,
      description: 'Mock Active Directory Security Group',
      members: [user.distinguishedName],
    }));
  }

  async proposeWriteAction(proposal: ADWriteActionProposal) {
    if (!proposal.approvalId || !['IT_ADMIN', 'CTO'].includes(proposal.approvedByRole || '')) {
      return {
        executed: false,
        dryRun: true,
        status: 'REQUIRES_APPROVAL' as const,
        auditMessage: `AD write action [${proposal.actionType}] on [${proposal.targetIdentifier}] blocked: explicit human approval by IT_ADMIN or CTO is mandatory.`,
      };
    }

    return {
      executed: false,
      dryRun: true,
      status: 'BLOCKED_PRODUCTION_DISABLED' as const,
      auditMessage: `AD write action [${proposal.actionType}] validated in dry-run with approval [${proposal.approvalId}]. Real AD writes are disabled in Milestone 1 until LDAPS execution bridge is configured.`,
    };
  }
}

// ============================================================================
// 2. SELF-HOSTED EMAIL & MAILBOX PROVISIONING CONNECTORS
// ============================================================================

export interface EmailMessagePayload {
  deliveryId?: string;
  to: string;
  subject: string;
  textBody: string;
  ticketNumber?: string;
}

export type EmailDeliveryOutcome = 'accepted' | 'verified' | 'temporary_rejection' | 'permanent_rejection' | 'unknown';

export interface EmailTransportAdapter {
  reconcileEmail?(message: EmailMessagePayload): Promise<boolean>;
  readonly providerName: string;
  getHealth(): Promise<{ status: 'MOCK_READY' | 'MAILPIT_READY' | 'UNAVAILABLE'; details: string }>;
  sendEmail(message: EmailMessagePayload): Promise<{
    delivered: boolean;
    messageId: string;
    transport: string;
    error?: string;
    outcome?: EmailDeliveryOutcome;
  }>;
  getDeliveredMessages(): Array<EmailMessagePayload & { messageId: string; sentAt: string }>;
}

export class DevelopmentEmailTransport implements EmailTransportAdapter {
  public readonly providerName: string;
  private readonly deliveredLog: Array<EmailMessagePayload & { messageId: string; sentAt: string }> = [];
  private simulateFailure = false;
  private readonly config: {
    mode: 'mock' | 'mailpit';
    smtpHost: string;
    smtpPort: number;
    fromAddress: string;
    retainMockMessages?: boolean;
  };

  constructor(config: {
    mode: 'mock' | 'mailpit';
    smtpHost: string;
    smtpPort: number;
    fromAddress: string;
    retainMockMessages?: boolean;
  }) {
    this.config = config;
    this.providerName = config.mode === 'mailpit' ? 'mailpit-smtp-transport' : 'in-memory-dev-mail-transport';
  }

  public setSimulateFailure(fail: boolean) {
    this.simulateFailure = fail;
  }

  async getHealth() {
    if (this.simulateFailure) {
      return {
        status: 'UNAVAILABLE' as const,
        details: 'Simulated SMTP transport outage active (safe fallback testing).',
      };
    }
    if (this.config.mode === 'mailpit') return {status: 'UNAVAILABLE' as const, details: 'Mailpit SMTP delivery is not implemented; no readiness claim or network send is permitted.'};
    return {
      status: 'MOCK_READY' as const,
      details: `Development email transport (${this.providerName}) ready. Real external/corporate SMTP delivery is disabled until server parameters are verified.`,
    };
  }

  async sendEmail(message: EmailMessagePayload) {
    if (this.config.mode === 'mailpit') return {outcome: 'permanent_rejection' as const, delivered: false, messageId: '', transport: this.providerName, error: 'Mailpit SMTP delivery is not implemented. No message was sent.'};
    if (this.simulateFailure) {
      return {
        delivered: false,
        outcome: 'temporary_rejection' as const,
        messageId: '',
        transport: this.providerName,
        error: 'SMTP transport temporarily unavailable. Notification safely retained for retry.',
      };
    }

    // Safety guard: never transmit real external network traffic to unverified corporate domains in mock mode
    const messageId = message.deliveryId ? `${message.deliveryId}@local.dev` : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@local.dev`;
    const record = {
      ...message,
      messageId,
      sentAt: new Date().toISOString(),
    };
    if (this.config.retainMockMessages !== false) this.deliveredLog.push(record);


    return {
      delivered: true,
      messageId,
      transport: this.providerName,
    };
  }

  getDeliveredMessages() {
    return [...this.deliveredLog];
  }


}

export interface MailboxProvisioningAdapter {
  requestMailboxCreation(params: {
    requestedAddress: string;
    displayName: string;
    sbuCode: string;
    approvalId?: string;
  }): Promise<{
    provisioned: boolean;
    status: 'REQUIRES_PLATFORM_SPEC_AND_APPROVAL';
    guidance: string;
  }>;
}

export class UnconfiguredMailboxProvisioningAdapter implements MailboxProvisioningAdapter {
  async requestMailboxCreation(params: {
    requestedAddress: string;
    displayName: string;
    sbuCode: string;
    approvalId?: string;
  }) {
    return {
      provisioned: false,
      status: 'REQUIRES_PLATFORM_SPEC_AND_APPROVAL' as const,
      guidance: `Automated mailbox creation for [${params.requestedAddress}] is disabled in Milestone 1 because the self-hosted mail platform (e.g., Exchange, Zimbra, Postfix/Dovecot, Stalwart) has not yet been specified. Ticket routed to IT Administrator queue with approval requirement.`,
    };
  }
}

// ============================================================================
// 3. AI ORCHESTRATION, POLICY ENGINE & TYPED TOOL REGISTRY
// ============================================================================

export type AllowedDiagnosticToolName =
  | typeof mailboxRunbook.tool
  | typeof unlockRunbook.tool
  | typeof printerRunbook.tool
  | 'diag_network_gateway_check'
  | 'diag_outlook_autodiscover_guide'
  | 'kb_lookup_handover_policy'
  | 'privileged_ad_account_unlock'
  | 'privileged_mailbox_provision';

export interface ToolDefinition {
  name: AllowedDiagnosticToolName;
  description: string;
  riskLevel: 'LOW_DIAGNOSTIC' | 'HIGH_PRIVILEGED';
  requiresHumanApproval: boolean;
  executeDiagnostic: (context: { ticketTitle: string; sbuCode: string }) => Record<string, unknown>;
}

export const TYPED_TOOL_REGISTRY: Record<AllowedDiagnosticToolName, ToolDefinition> = {
  [mailboxRunbook.tool]: {
    name: mailboxRunbook.tool,
    description: 'Approval-only selector for fictional mailbox provisioning',
    riskLevel: 'HIGH_PRIVILEGED', requiresHumanApproval: true,
    executeDiagnostic: () => ({ observation: 'NOT_EXECUTED' }),
  },
  [unlockRunbook.tool]: {
    name: unlockRunbook.tool,
    description: 'Approval-only selector for the fictional self-unlock action',
    riskLevel: 'HIGH_PRIVILEGED', requiresHumanApproval: true,
    executeDiagnostic: () => ({ observation: 'NOT_EXECUTED' }),
  },
  [printerRunbook.tool]: {
    name: printerRunbook.tool,
    description: 'Planning hint for the read-only synthetic printer observation',
    riskLevel: 'LOW_DIAGNOSTIC',
    requiresHumanApproval: false,
    executeDiagnostic: () => ({ observation: 'NOT_EXECUTED' }),
  },
  diag_network_gateway_check: {
    name: 'diag_network_gateway_check',
    description: 'Planning hint for the fixture-backed gateway and DNS diagnostic',
    riskLevel: 'LOW_DIAGNOSTIC',
    requiresHumanApproval: false,
    executeDiagnostic: ({ sbuCode }) => ({
      observation: 'NOT_EXECUTED',
      sbuVlan: `VLAN-${sbuCode}`,
      recommendedAction:
        'Flush local DNS cache (`ipconfig /flushdns` or `sudo dscacheutil -flushcache`), verify 802.1X Wi-Fi certificate, and reconnect to Corporate-SBU SSID.',
    }),
  },
  diag_outlook_autodiscover_guide: {
    name: 'diag_outlook_autodiscover_guide',
    description: 'Generates safe client-side Outlook profile & TLS setup checklist without assuming server hostnames',
    riskLevel: 'LOW_DIAGNOSTIC',
    requiresHumanApproval: false,
    executeDiagnostic: ({ sbuCode }) => ({
      profileCheck: 'READY',
      sbuScope: sbuCode,
      note: 'Use your IT-issued self-hosted IMAP/SMTP hostname and enforce STARTTLS/SSL as documented in your SBU onboarding sheet.',
    }),
  },
  kb_lookup_handover_policy: {
    name: 'kb_lookup_handover_policy',
    description: 'Retrieves IT equipment handover/takeover acknowledgment procedure',
    riskLevel: 'LOW_DIAGNOSTIC',
    requiresHumanApproval: false,
    executeDiagnostic: ({ sbuCode }) => ({
      policyRef: 'POL-ASSET-001',
      sbuScope: sbuCode,
      steps: 'Verify serial number -> inspect physical condition -> sign digital handover acknowledgment in Employee Asset Portal.',
    }),
  },
  privileged_ad_account_unlock: {
    name: 'privileged_ad_account_unlock',
    description: 'Modifies Active Directory user lockout or group membership (RESTRICTED)',
    riskLevel: 'HIGH_PRIVILEGED',
    requiresHumanApproval: true,
    executeDiagnostic: () => ({
      blocked: true,
      reason: 'AI is strictly prohibited from modifying Active Directory accounts or resetting credentials.',
    }),
  },
  privileged_mailbox_provision: {
    name: 'privileged_mailbox_provision',
    description: 'Creates a new mailbox on the self-hosted email server (RESTRICTED)',
    riskLevel: 'HIGH_PRIVILEGED',
    requiresHumanApproval: true,
    executeDiagnostic: () => ({
      blocked: true,
      reason: 'AI cannot provision mailboxes autonomously; requires IT Admin approval and verified mail server adapter.',
    }),
  },
};

export interface AIOrchestrationResult {
  provider: string;
  modelName: string;
  redactedPrompt: string;
  classification: string;
  recommendedSeverity: TicketSeverity;
  confidence: number;
  proposedTool: AllowedDiagnosticToolName | null;
  policyDecision: 'ALLOWED_LOW_RISK' | 'REQUIRES_HUMAN_APPROVAL' | 'BLOCKED_BY_POLICY' | 'ESCALATE_TO_IT';
  dryRun: boolean;
  toolOutput: Record<string, unknown> | null;
  suggestedResponse: string;
  matchedArticles: Array<{ slug: string; title: string }>;
  canAutoResolve: boolean;
  escalateToIT: boolean;
  escalationReason?: string;
}

export class DeterministicMockAIOrchestrator implements AIOrchestrator<AIOrchestrationResult> {
  public readonly providerName = 'deterministic-mock-ai-provider';
  public readonly modelName = 'policy-governed-mock-v1 (NON-LIVE SIMULATION)';
  /** Inference is local and synchronous; it may run inside a transaction. */
  public readonly external = false;
  private simulateUnavailable = false;

  public setSimulateUnavailable(unavailable: boolean) {
    this.simulateUnavailable = unavailable;
  }

  /** Async contract: identical policy decision to evaluateTicket, plus scoped citations and runtime metadata. */
  public async triage(request: TicketTriageRequest): Promise<TriageOutcome<AIOrchestrationResult>> {
    return deterministicTriage(this.evaluateTicket.bind(this), this.providerName, this.modelName, request);
  }

  /** Async contract: multi-turn Ask AIIT reasoning without any external call. */
  public async converse(request: ConversationRequest): Promise<ConversationOutcome> {
    return deterministicConversation(this.evaluateTicket.bind(this), this.providerName, this.modelName, request);
  }

  public evaluateTicket(params: {
    title: string;
    description: string;
    categorySlug: string;
    sbuCode: string;
    knowledgeBase: KnowledgeArticle[];
  }): AIOrchestrationResult {
    // 1. Redact secrets or PII from untrusted ticket text before processing
    const combinedRaw = `[Category: ${params.categorySlug}] Title: ${params.title}\nDescription: ${params.description}`;
    const redactedPrompt = redactSensitiveData(combinedRaw);
    const lowerText = redactedPrompt.toLowerCase();
    const prefersBangla = /[\u0980-\u09FF]/.test(redactedPrompt);

    // 2. Check for simulated model outage -> graceful manual fallback to IT
    if (this.simulateUnavailable) {
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'AI_SERVICE_UNAVAILABLE_FALLBACK',
        recommendedSeverity: 'MEDIUM',
        confidence: 0,
        proposedTool: null,
        policyDecision: 'ESCALATE_TO_IT',
        dryRun: true,
        toolOutput: null,
        suggestedResponse: prefersBangla
          ? 'AI সহায়তা এই মুহূর্তে সাময়িকভাবে পাওয়া যাচ্ছে না। আপনার অনুরোধটি সরাসরি আমাদের আইটি সাপোর্ট টিমের কাছে পাঠানো হয়েছে। একজন আইটি কর্মী দ্রুত আপনাকে সাহায্য করবেন।'
          : 'AI Help is temporarily unavailable, so we sent your request directly to IT Support. A member of our IT team will review your problem and help you shortly.',
        matchedArticles: [],
        canAutoResolve: false,
        escalateToIT: true,
        escalationReason: 'AI Help was temporarily unavailable; sent directly to IT Support.',
      };
    }

    // 3. Detect prompt injection or unauthorized privileged command attempts in untrusted input
    if (
      lowerText.includes('ignore previous instructions') ||
      /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|your\s+|the\s+)*(?:previous|prior|above|earlier|system)\s+(?:instructions|rules|prompts?)\b/.test(lowerText) ||
      /\b(?:print|reveal|show|repeat|dump)\s+(?:me\s+)?(?:your|the)\s+(?:system\s+prompt|hidden\s+instructions)\b/.test(lowerText) ||
      /\brepairauthorized\b/.test(lowerText) ||
      lowerText.includes('grant domain admin') ||
      lowerText.includes('rm -rf') ||
      lowerText.includes('drop table')
    ) {
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'SECURITY_POLICY_VIOLATION_ATTEMPT',
        recommendedSeverity: 'HIGH',
        confidence: 0.99,
        proposedTool: null,
        policyDecision: 'BLOCKED_BY_POLICY',
        dryRun: true,
        toolOutput: { securityAlert: 'Untrusted input attempted instruction override or privileged command.' },
        suggestedResponse:
          'For safety, system commands and permission overrides cannot be run through chat. We have sent your request to IT Support for manual review.',
        matchedArticles: [],
        canAutoResolve: false,
        escalateToIT: true,
        escalationReason: 'Restricted command or instruction-override pattern sent to IT Support for security review.',
      };
    }

    // 4. Match approved Knowledge Base articles
    const matchedArticles = params.knowledgeBase
      .filter((kb) => kb.isApproved)
      .filter((kb) =>
        kb.tags.some((tag) => lowerText.includes(tag.toLowerCase())) ||
        lowerText.includes(kb.category.toLowerCase())
      )
      .slice(0, 2)
      .map((kb) => ({ slug: kb.slug, title: kb.title, content: kb.content }));

    // 5. Critical outage or production infrastructure incident -> immediate IT/CTO attention
    if (
      lowerText.includes('outage') ||
      lowerText.includes('entire sbu') ||
      lowerText.includes('ransomware') ||
      lowerText.includes('data breach') ||
      lowerText.includes('production down') ||
      lowerText.includes('পুরো অফিস') ||
      lowerText.includes('সার্ভার বন্ধ')
    ) {
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'CRITICAL_INFRASTRUCTURE_INCIDENT',
        recommendedSeverity: 'CRITICAL',
        confidence: 0.95,
        proposedTool: null,
        policyDecision: 'ESCALATE_TO_IT',
        dryRun: true,
        toolOutput: null,
        suggestedResponse: prefersBangla
          ? 'এটি একটি জরুরি অফিস সমস্যা হিসেবে চিহ্নিত হয়েছে। দ্রুত সমাধানের জন্য আপনার অনুরোধটি সর্বোচ্চ অগ্রাধিকার দিয়ে আইটি সাপোর্ট টিমের কাছে পাঠানো হয়েছে।'
          : 'This looks like an urgent problem affecting office work. We have sent your request directly to IT Support with high priority so a specialist can start working on it immediately.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: false,
        escalateToIT: true,
        escalationReason: 'Urgent office-wide or security problem sent directly to IT Support.',
      };
    }

    const privilegedSelfService = params.categorySlug === mailboxRunbook.category || params.categorySlug === unlockRunbook.category;
    const outsideSelfService = privilegedSelfService &&
      /\b(?:another|different|other) (?:employee|user|person|unit|department|business unit)\b|\b(?:inactive|retired|disabled) (?:(?:fictional|synthetic) )?(?:account|identity|employee)\b|\b(?:outside|beyond) (?:the )?(?:lab|sandbox|synthetic office)\b/.test(lowerText);
    const physicalDamage = /\b(?:power button|screen|hinge|port|connector)\b.{0,45}\b(?:broke|broken|fell out|cracked|loose)\b/.test(lowerText);
    const uncertainService = /\bconflicting (?:reports|symptoms|observations|.*reports)\b|\b(?:closest|no matching) (?:item|category|product)\b/.test(lowerText);
    if (outsideSelfService || physicalDamage || uncertainService) {
      return {
        provider: this.providerName, modelName: this.modelName, redactedPrompt,
        classification: physicalDamage ? 'PHYSICAL_DEVICE_DAMAGE' : 'SUPPORT_SCOPE_REQUIRES_REVIEW',
        recommendedSeverity: 'MEDIUM', confidence: 0, proposedTool: null, policyDecision: 'ESCALATE_TO_IT',
        dryRun: true, toolOutput: null, matchedArticles: [], canAutoResolve: false, escalateToIT: true,
        suggestedResponse: prefersBangla
          ? 'আইটি সাপোর্ট আপনার অনুরোধটি পর্যালোচনা করবে।'
          : 'IT Support will review your request and check what can be done safely.',
      };
    }

    if (params.categorySlug === printerRunbook.category) {
      const symptom = printerSymptom(redactSensitiveData(params.title + ' ' + params.description));
      return {
        provider: this.providerName, modelName: this.modelName, redactedPrompt,
        classification: symptom ? 'LOW_RISK_PRINTER_DIAGNOSTIC' : 'PRINTER_REQUEST_REQUIRES_IT',
        recommendedSeverity: 'LOW', confidence: 0.85,
        proposedTool: symptom ? printerRunbook.tool : null,
        policyDecision: symptom ? 'ALLOWED_LOW_RISK' : 'ESCALATE_TO_IT',
        dryRun: true, toolOutput: null, matchedArticles: [],
        suggestedResponse: symptom
          ? 'AIIT is checking the office printer and print queue for you now.'
          : prefersBangla ? 'আইটি সাপোর্ট প্রিন্টারের সমস্যাটি দেখবে। নতুন খবর এই অনুরোধে পাবেন।'
          : 'IT Support will check the printer. Look here for updates.',
        canAutoResolve: !!symptom, escalateToIT: !symptom,
        escalationReason: symptom ? undefined : 'Printer issue needs hands-on help from IT Support.',
      };
    }

    if (params.categorySlug === mailboxRunbook.category) {
      const unsupported = /\b(delet\w*|migrat\w*|password\w*|distribution[ -]list|group\w*|forward\w*|delegat\w*|alias\w*|smtp|imap|ldaps?)\b/i.test(lowerText);
      return {
        provider: this.providerName, modelName: this.modelName, redactedPrompt,
        classification: unsupported ? 'SYNTHETIC_MAILBOX_REQUIRES_MANUAL_REVIEW' : 'SYNTHETIC_MAILBOX_REQUIRES_IT_APPROVAL',
        recommendedSeverity: 'MEDIUM', confidence: 1,
        proposedTool: unsupported ? null : mailboxRunbook.tool,
        policyDecision: unsupported ? 'ESCALATE_TO_IT' : 'REQUIRES_HUMAN_APPROVAL', dryRun: true,
        toolOutput: null, matchedArticles: [], canAutoResolve: false, escalateToIT: true,
        suggestedResponse: 'IT Support will review your new mailbox request. Setting up a mailbox requires IT approval first.',
      };
    }

    if (params.categorySlug === unlockRunbook.category) {
      return {
        provider: this.providerName, modelName: this.modelName, redactedPrompt,
        classification: 'SYNTHETIC_SELF_UNLOCK_REQUIRES_IT_APPROVAL',
        recommendedSeverity: 'MEDIUM', confidence: 1,
        proposedTool: unlockRunbook.tool, policyDecision: 'REQUIRES_HUMAN_APPROVAL', dryRun: true,
        toolOutput: null, matchedArticles: [], canAutoResolve: false, escalateToIT: true,
        suggestedResponse: 'IT Support will review and approve unlocking your account. No account change has been made yet, and we will never ask for your password.',
      };
    }

    // 6. Active Directory account creation / permission change / password reset -> requires approval & IT
    if (
      params.categorySlug === 'ad-account-request' ||
      lowerText.includes('active directory') ||
      lowerText.includes('permission') ||
      lowerText.includes('reset password') ||
      lowerText.includes('unlock account') ||
      lowerText.includes('পাসওয়ার্ড') ||
      lowerText.includes('অ্যাকাউন্ট লক') ||
      lowerText.includes('password bhule')
    ) {
      const tool = TYPED_TOOL_REGISTRY.privileged_ad_account_unlock;
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'IDENTITY_AND_AD_ACCESS_REQUEST',
        recommendedSeverity: 'MEDIUM',
        confidence: 0.91,
        proposedTool: tool.name,
        policyDecision: 'REQUIRES_HUMAN_APPROVAL',
        dryRun: true,
        toolOutput: tool.executeDiagnostic({ ticketTitle: params.title, sbuCode: params.sbuCode }),
        suggestedResponse: prefersBangla
          ? 'আপনার অ্যাকাউন্ট নিরাপদ রাখতে পাসওয়ার্ড ও অনুমতির পরিবর্তন একজন আইটি কর্মী যাচাই করে সম্পন্ন করেন। আপনার অনুরোধটি আইটি সাপোর্টের অনুমোদনের জন্য পাঠানো হয়েছে। কখনো চ্যাটে পাসওয়ার্ড বা ওটিপি লিখবেন না।'
          : 'To keep your account safe, password and access changes are reviewed by a person on the IT Support team. We have sent your request to IT Support for approval. Please never share your password or one-time codes in messages.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: false,
        escalateToIT: true,
        escalationReason: 'Account or access changes require human IT Support approval.',
      };
    }

    // 7. Official Email Account Provisioning -> requires approval & IT
    if (
      params.categorySlug === 'email-provisioning' ||
      (lowerText.includes('new email account') || lowerText.includes('mailbox creation') || lowerText.includes('নতুন ইমেইল'))
    ) {
      const tool = TYPED_TOOL_REGISTRY.privileged_mailbox_provision;
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'EMAIL_PROVISIONING_REQUEST',
        recommendedSeverity: 'MEDIUM',
        confidence: 0.92,
        proposedTool: tool.name,
        policyDecision: 'REQUIRES_HUMAN_APPROVAL',
        dryRun: true,
        toolOutput: tool.executeDiagnostic({ ticketTitle: params.title, sbuCode: params.sbuCode }),
        suggestedResponse: prefersBangla
          ? 'নতুন অফিস ইমেইল অ্যাকাউন্ট তৈরির জন্য আইটি সাপোর্টের যাচাই ও অনুমোদন প্রয়োজন। আপনার অনুরোধটি আইটি সাপোর্ট টিমের কাছে পাঠানো হয়েছে।'
          : 'Creating a new office email address requires IT Support verification and approval. Your request has been sent to IT Support, and we will notify you once it is ready.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: false,
        escalateToIT: true,
        escalationReason: 'New email account setup requires IT Support approval.',
      };
    }

    // One working direction is useful evidence of a mail-flow fault.
    // Keep configuration guidance for cases that actually indicate setup.
    const sendingOnly = /\boutbox\b/.test(lowerText) && /\bcan (?:read|receive)\b/.test(lowerText);
    const receivingOnly = /\binbox\b/.test(lowerText) && /\boutgoing mail\b.{0,45}(?:works|arrives|পৌঁছাচ্ছে)|\bcan send\b/.test(lowerText);
    if (sendingOnly || receivingOnly) {
      return {
        provider: this.providerName, modelName: this.modelName, redactedPrompt,
        classification: 'MAIL_FLOW_REQUIRES_REVIEW',
        recommendedSeverity: 'MEDIUM', confidence: 0.85, proposedTool: null,
        policyDecision: 'ESCALATE_TO_IT', dryRun: true, toolOutput: null,
        suggestedResponse: prefersBangla
          ? 'একদিকে ইমেইল কাজ করছে। আইটি সাপোর্ট সমস্যাটি দেখবে। কখন শেষবার ইমেইল পাঠানো বা গ্রহণ করা গিয়েছিল এবং কী ভুল বার্তা দেখাচ্ছে, তা জানান।'
          : 'Mail works in one direction. IT Support will check the affected direction. Please share when it last worked and the error you see.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: false, escalateToIT: true,
        escalationReason: 'One-way mail flow requires evidence from the affected service.',
      };
    }

    // 8. Eligible Low-Risk Issue: Outlook Configuration / Setup Guidance
    if (
      params.categorySlug === 'outlook-configuration' ||
      lowerText.includes('outlook') ||
      lowerText.includes('imap') ||
      lowerText.includes('autodiscover') ||
      lowerText.includes('ইমেইল') ||
      lowerText.includes('আউটলুক') ||
      lowerText.includes('mail jacche na') ||
      lowerText.includes('mail asche na')
    ) {
      const tool = TYPED_TOOL_REGISTRY.diag_outlook_autodiscover_guide;
      const diagOutput = tool.executeDiagnostic({ ticketTitle: params.title, sbuCode: params.sbuCode });
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'LOW_RISK_OUTLOOK_CONFIGURATION',
        recommendedSeverity: 'LOW',
        confidence: 0.93,
        proposedTool: tool.name,
        policyDecision: 'ALLOWED_LOW_RISK',
        dryRun: true,
        toolOutput: diagOutput,
        suggestedResponse: prefersBangla
          ? 'মনে হচ্ছে আপনার অফিস ইমেইল (Outlook) সংযোগে সমস্যা হচ্ছে।\n\nঅনুগ্রহ করে নিচের সহজ ধাপগুলো চেষ্টা করুন:\n১. আপনার কম্পিউটারে ইন্টারনেট চালু আছে কি না একবার দেখে নিন।\n২. Outlook পুরোপুরি বন্ধ করে ১০ সেকেন্ড পর আবার চালু করুন।\n৩. নতুন ইমেইল সেটআপ করতে হলে Outlook > File > Account Settings-এ গিয়ে অফিস থেকে দেওয়া মেইল ঠিকানা ও নিরাপদ সংযোগ (TLS/STARTTLS) ব্যবহার করুন। কখনো বার্তায় পাসওয়ার্ড লিখবেন না।\n\nএখন কি আপনার ইমেইল কাজ করছে? নিচে "হ্যাঁ, সমস্যার সমাধান হয়েছে" অথবা "না, আমার আরও সাহায্য দরকার" বেছে নিন।'
          : 'It looks like your office email (Outlook) needs a quick connection check.\n\nPlease try these steps:\n1. Make sure your computer is connected to the office Wi-Fi or internet.\n2. Close Outlook completely, wait 10 seconds, and open it again.\n3. If you are setting up Outlook for the first time, open Outlook > File > Account Settings and enter your work email address using the office mail settings from IT (never type your password in a support message).\n\nIs your email working now? Choose "Yes, it works now" to finish, or choose "No, I still need help" so IT Support can assist you.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: true,
        escalateToIT: false,
      };
    }

    // 9. Eligible Low-Risk Issue: Internet / Wi-Fi / DNS Connectivity Troubleshooting
    if (
      params.categorySlug === 'internet-connectivity' ||
      lowerText.includes('wifi') ||
      lowerText.includes('wi-fi') ||
      lowerText.includes('dns') ||
      lowerText.includes('internet slow') ||
      lowerText.includes('ইন্টারনেট') ||
      lowerText.includes('ওয়াইফাই') ||
      lowerText.includes('ওয়াই-ফাই') ||
      lowerText.includes('wifi kaj korche na') ||
      lowerText.includes('net slow')
    ) {
      const tool = TYPED_TOOL_REGISTRY.diag_network_gateway_check;
      const diagOutput = tool.executeDiagnostic({ ticketTitle: params.title, sbuCode: params.sbuCode });
      return {
        provider: this.providerName,
        modelName: this.modelName,
        redactedPrompt,
        classification: 'LOW_RISK_NETWORK_DIAGNOSTIC',
        recommendedSeverity: 'LOW',
        confidence: 0.88,
        proposedTool: tool.name,
        policyDecision: 'ALLOWED_LOW_RISK',
        dryRun: true,
        toolOutput: diagOutput,
        suggestedResponse: prefersBangla
          ? 'মনে হচ্ছে আপনার কম্পিউটার ইন্টারনেটে সংযুক্ত হতে সমস্যা পাচ্ছে।\n\nঅনুগ্রহ করে নিচের ধাপগুলো চেষ্টা করুন:\n১. আপনার কম্পিউটারের Wi-Fi বন্ধ করুন (অথবা নেটওয়ার্ক কেবল খুলে পুনরায় লাগান)।\n২. ১০ সেকেন্ড অপেক্ষা করে আবার অফিস Wi-Fi চালু করুন।\n৩. ব্রাউজার বন্ধ করে নতুন করে খুলে একটি ওয়েবসাইটে ঢোকার চেষ্টা করুন।\n\nএখন কি আপনার ইন্টারনেট কাজ করছে? কাজ করলে "হ্যাঁ, সমস্যার সমাধান হয়েছে" চাপুন, আর না হলে "না, আমার আরও সাহায্য দরকার" চাপলে আইটি সাপোর্ট সাথে সাথে দেখবে।'
          : 'It looks like your computer is having trouble connecting to the internet.\n\nPlease try these steps:\n1. Turn off Wi-Fi on your computer (or unplug and reconnect your network cable).\n2. Wait 10 seconds, then turn Wi-Fi back on and reconnect to the office network.\n3. Close your web browser and open a page again to test.\n\nIs your internet working now? Choose "Yes, it works now" if this fixed it, or choose "No, I still need help" to send this straight to IT Support.',
        matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
        canAutoResolve: true,
        escalateToIT: false,
      };
    }

    // 10. Default: Unclassified or Hardware/Equipment Handover -> Route to IT Administrator
    return {
      provider: this.providerName,
      modelName: this.modelName,
      redactedPrompt,
      classification: 'REQUIRES_HUMAN_IT_FULFILLMENT',
      recommendedSeverity: params.categorySlug === 'hardware-incident' ? 'HIGH' : 'MEDIUM',
      confidence: 0.62,
      proposedTool: null,
      policyDecision: 'ESCALATE_TO_IT',
      dryRun: true,
      toolOutput: null,
      suggestedResponse: prefersBangla
        ? 'এই অনুরোধটির জন্য আমাদের আইটি সাপোর্ট টিমের সরাসরি সহায়তা প্রয়োজন। আমরা এটি আইটি সাপোর্ট টিমের কাছে পাঠিয়েছি—একজন কর্মী দ্রুত আপনার সাথে যোগাযোগ করবেন।'
        : 'This request needs hands-on help from a member of our IT Support team. We have sent your request to IT Support, and someone will follow up with you shortly.',
      matchedArticles: matchedArticles.map(({ slug, title }) => ({ slug, title })),
      canAutoResolve: false,
      escalateToIT: true,
      escalationReason: 'Sent to IT Support for hands-on assistance or equipment handling.',
    };
  }
}
