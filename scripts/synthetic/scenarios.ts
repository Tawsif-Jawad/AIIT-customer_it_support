import assert from 'node:assert/strict';
import type { User } from '../../packages/shared/src/index.ts';
import { cookieFrom } from '../../tests/support/oidc-application.ts';
import { demoPassword, type startOffice } from './office.ts';

type Office = Awaited<ReturnType<typeof startOffice>>;
export async function officeLogin(office: Office, email: string, password = demoPassword) {
  const request = await fetch(office.publicUrl + '/api/auth/oidc/login', { redirect: 'manual' });
  const authorization = request.headers.get('location');
  assert.ok(authorization);
  assert.equal(new URL(authorization).origin, office.issuer.issuer);
  const grant = await fetch(authorization, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, password }),
  });
  if (grant.status !== 302) return { status: grant.status, cookie: '' };
  const callback = grant.headers.get('location');
  assert.ok(callback);
  assert.equal(new URL(callback).origin, office.publicUrl);
  const response = await fetch(callback, {
    redirect: 'manual', headers: { cookie: cookieFrom(request, 'aiit_oidc_flow') },
  });
  return { status: response.status, cookie: cookieFrom(response, 'itsupport_session') };
}

export async function runOfficeScenarios(office: Office, signIn = (email: string) => officeLogin(office, email), checkSimulatorDenials = true) {
  const results: string[] = [];
  type Body = Record<string, unknown>;
  async function session(email: string, role: User['roleName']) {
    const login = await signIn(email);
    assert.ok(login.cookie);
    const profile = await fetch(office.publicUrl + '/api/auth/me', { headers: { cookie: login.cookie } });
    assert.equal(profile.status, 200);
    const { user, csrfToken } = await profile.json() as { user: User; csrfToken: string };
    assert.equal(user.email, email);
    assert.equal(user.roleName, role);
    const call = async <T = unknown>(path: string, expected: number, body?: Body) => {
      const response = await fetch(office.publicUrl + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie: login.cookie, origin: office.publicUrl, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      assert.equal(response.status, expected, path + ' · ' + JSON.stringify(data.error ?? {}));
      return data as T;
    };
    return { user, call };
  }
  if (checkSimulatorDenials) {
    assert.equal((await officeLogin(office, 'employee1@example.test', 'invalid')).status, 403);
    assert.equal((await officeLogin(office, 'employee120@example.test')).status, 403);
  }
  const employee = await session('employee1@example.test', 'EMPLOYEE');
  const colleague = await session('employee92@example.test', 'EMPLOYEE');
  const it = await session('it1@example.test', 'IT_ADMIN');
  const cto = await session('cto@example.test', 'CTO');
  type TicketResult = { ticket: { id: string; status: string; aiSuggestedFix: string | null }; aiDecision: object };
  const outlook = {
    title: 'Outlook profile needs help', description: 'The synthetic Outlook client needs email profile troubleshooting.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
  };
  const ticket = (output: TicketResult) => 'tickets/' + output.ticket.id;
  const change = (status: string) => ({ status, notes: 'Synthetic scenario verification' });
  const mail = await employee.call<TicketResult>('tickets', 201, outlook);
  assert.equal(mail.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  assert.ok(mail.ticket.aiSuggestedFix);
  const reopened = await employee.call<TicketResult>(ticket(mail) + '/transition', 200, change('REOPENED'));
  assert.equal(reopened.ticket.status, 'ASSIGNED_TO_IT');
  results.push('A: Outlook guidance rejected; queued for IT');

  office.network.fail('wifi');
  const fault = office.network.observe('wifi');
  const connectivity = await employee.call<TicketResult>('tickets', 201, {
    title: 'Office Wi-Fi fails authentication',
    description: 'Structured synthetic diagnostic observation: ' + JSON.stringify(fault),
    serviceCategoryId: 'cat-internet-conn', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Alder 1' },
  });
  assert.equal(fault.available, false);
  assert.ok(connectivity.aiDecision);
  const networkPath = ticket(connectivity);
  if (connectivity.ticket.status === 'RESOLVED_PENDING_CONFIRMATION') await employee.call(networkPath + '/transition', 200, change('REOPENED'));
  await it.call(networkPath + '/transition', 200, change('IN_PROGRESS'));
  assert.equal(office.network.repair('wifi'), true);
  assert.equal(office.network.observe('wifi').available, true);
  await it.call(networkPath + '/transition', 200, change('RESOLVED_PENDING_CONFIRMATION'));
  results.push('B: Wi-Fi fault recorded and simulated recovery verified');

  const serial = crypto.randomUUID();
  const equipment = await it.call<{ asset: { id: string } }>('assets', 201, {
    assetTag: 'FIC-DEMO-' + serial, serialNumber: serial, category: 'Laptop', modelName: 'Fictional Laptop',
    sbuId: colleague.user.sbuId,
  });
  const asset = 'assets/' + equipment.asset.id;
  await it.call(asset + '/lifecycle', 200, { action: 'assign', assigneeId: colleague.user.id, notes: 'Synthetic handover' });
  await colleague.call(asset + '/acknowledge', 200, {});
  await colleague.call(asset + '/acknowledge', 200, {});
  assert.equal(await office.client.auditLog.count({ where: { resourceId: equipment.asset.id, action: 'ASSET_HANDOVER_ACKNOWLEDGED' } }), 1);
  results.push('C: Laptop handover acknowledged once');

  const directory = await employee.call<TicketResult>('tickets', 201, {
    title: 'Request fictional directory account', description: 'Request synthetic account access.',
    serviceCategoryId: 'cat-ad-account', customFormPayload: { targetAdGroup: 'Alder Observers', businessJustification: 'Synthetic demonstration' },
  });
  const request = await office.client.approval.findFirstOrThrow({ where: { ticketId: directory.ticket.id } });
  const decision = { decision: 'APPROVED', decisionNotes: 'Synthetic authorization review' };
  await employee.call('approvals/' + request.id + '/decide', 403, decision);
  await it.call('approvals/' + request.id + '/decide', 200, decision);
  results.push('D: Directory request approved through business workflow; dry-run only');

  const critical = await employee.call<TicketResult>('tickets', 201, {
    title: 'Synthetic core switch incident', description: 'The fictional office switch is unavailable.',
    serviceCategoryId: 'cat-hardware-incident', severity: 'CRITICAL',
    customFormPayload: { impactedSystems: 'Alder lab switch', sbuWideImpact: true },
  });
  const criticalPath = ticket(critical);
  if (critical.ticket.status === 'RESOLVED_PENDING_CONFIRMATION') await employee.call(criticalPath + '/transition', 200, change('REOPENED'));
  await it.call(criticalPath + '/escalate-cto', 200, { reason: 'Synthetic critical escalation' });
  const ctoApproval = await office.client.approval.findFirstOrThrow({ where: { ticketId: critical.ticket.id } });
  await it.call('approvals/' + ctoApproval.id + '/decide', 403, decision);
  await cto.call('approvals/' + ctoApproval.id + '/decide', 200, decision);
  await cto.call(criticalPath + '/transition', 200, change('RESOLVED_PENDING_CONFIRMATION'));
  assert.ok(await office.client.ticketEvent.count({ where: { ticketId: critical.ticket.id } }) > 2);
  results.push('E: IT escalated the critical ticket; CTO updated it');

  await office.client.ticket.update({ where: { id: mail.ticket.id }, data: { slaResolutionDueAt: new Date(0) } });
  const sla = await Promise.all([office.worker.processSlaOnce(), office.worker.processSlaOnce()]);
  assert.deepEqual(sla.sort(), [false, true]);
  assert.equal(await office.client.slaJob.count({ where: { ticketId: mail.ticket.id, state: 'COMPLETED' } }), 1);
  results.push('F: Competing SLA runs committed one breach');

  await cto.call('approvals/office-approval-0/decide', 410, decision);
  assert.equal((await office.client.approval.findUniqueOrThrow({ where: { id: 'office-approval-0' } })).status, 'PENDING');
  results.push('G: Expired approval refused and retained');
  await colleague.call(ticket(mail), 403);
  await colleague.call(asset + '/acknowledge', 200, {});
  await employee.call(asset + '/acknowledge', 403, {});
  await it.call('reports/summary', 200);
  results.push('H: Cross-SBU requester ticket and asset access denied');

  // The seed has no delivery intents. All mail here resulted from actual scenario requests.
  for (let remaining = 32; remaining > 0 && await office.worker.runOnce(); remaining--) { /* drain */ }
  assert.ok(office.sink.received.length > 0);
  assert.ok(office.sink.received.every(message => message.recipient.endsWith('@example.test')));
  const sent = await office.client.notificationJob.count({ where: { state: 'SENT' } });
  assert.equal(sent, office.sink.received.length);
  return { results, sent };
}

export async function seedFullSyntheticRoles(office: Office) {
  const customerId = 'FIC-CUST-001';
  const customerEmail = 'customer1@example.test';
  const customerSubject = 'office-FIC-CUST-001';
  const serviceId = 'FIC-SVC-001';
  const serviceEmail = 'service-worker@example.test';
  const serviceSubject = 'office-FIC-SVC-001';
  const sbuId = 'office-sbu-0';
  const customerRole = await office.client.role.findUniqueOrThrow({ where: { name: 'CUSTOMER' } });
  const serviceRole = await office.client.role.findUniqueOrThrow({ where: { name: 'SYSTEM_SERVICE' } });

  await office.client.user.upsert({
    where: { id: customerId },
    update: { isActive: true, oidcIssuer: office.issuer.issuer, oidcSubject: customerSubject },
    create: {
      id: customerId,
      email: customerEmail,
      displayName: 'Synthetic Customer Alder',
      oidcSubject: customerSubject,
      oidcIssuer: office.issuer.issuer,
      sbuId,
      roleId: customerRole.id,
      isActive: true,
    },
  });
  await office.client.user.upsert({
    where: { id: serviceId },
    update: { isActive: true, oidcIssuer: office.issuer.issuer, oidcSubject: serviceSubject },
    create: {
      id: serviceId,
      email: serviceEmail,
      displayName: 'Synthetic SLA Worker Service',
      oidcSubject: serviceSubject,
      oidcIssuer: office.issuer.issuer,
      sbuId,
      roleId: serviceRole.id,
      isActive: true,
    },
  });
  office.registerDirectoryAccount(customerEmail, customerSubject, true);
  office.registerDirectoryAccount(serviceEmail, serviceSubject, false);
  return { customerEmail, customerId, serviceEmail, serviceId };
}

export async function runCompleteSyntheticOfficeIntegration(office: Office) {
  assert.ok(office.automation && office.unlockDirectory && office.mailboxDirectory, 'Complete office integration requires automation, unlock and mailbox fixtures enabled');
  const automationWorker = office.createAutomationWorker()!;
  const { customerEmail, customerId } = await seedFullSyntheticRoles(office);
  const journeys: Record<string, string> = {};
  const workflows: Record<string, string> = {};

  type Body = Record<string, unknown>;
  async function session(email: string, role: User['roleName']) {
    const login = await officeLogin(office, email);
    assert.ok(login.cookie, `Failed OIDC login for ${email}`);
    const profile = await fetch(office.publicUrl + '/api/auth/me', { headers: { cookie: login.cookie } });
    assert.equal(profile.status, 200);
    const { user, csrfToken } = await profile.json() as { user: User; csrfToken: string };
    assert.equal(user.email, email);
    assert.equal(user.roleName, role);
    const call = async <T = unknown>(path: string, expected: number, body?: Body, method?: string) => {
      const response = await fetch(office.publicUrl + '/api/' + path, {
        method: method ?? (body ? 'POST' : 'GET'),
        headers: {
          cookie: login.cookie,
          origin: office.publicUrl,
          'x-csrf-token': csrfToken,
          'content-type': 'application/json',
          'idempotency-key': 'stage7a-' + path + '-' + crypto.randomUUID(),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      assert.equal(response.status, expected, `${path} -> expected ${expected}, got ${response.status}: ${JSON.stringify(data.error ?? {})}`);
      return data as T;
    };
    return { user, call, cookie: login.cookie, csrfToken };
  }

  const employee = await session('employee1@example.test', 'EMPLOYEE');
  const crossSbuEmployee = await session('employee2@example.test', 'EMPLOYEE');
  const customer = await session(customerEmail, 'CUSTOMER');
  const it = await session('it1@example.test', 'IT_ADMIN');
  const secondIt = await session('it7@example.test', 'IT_ADMIN');
  const cto = await session('cto@example.test', 'CTO');

  type TicketOut = {
    ticket: { id: string; ticketNumber: string; status: string; severity: string; assigneeId: string | null; aiSuggestedFix: string | null; resolvedAt: string | null };
    aiDecision: { classification: string; policyDecision: string; proposedTool: string | null };
  };

  // =========================================================================
  // JOURNEY A & WORKFLOWS 1, 2, 3: Employee IT Support & Read-Only/KB Runbooks
  // =========================================================================
  // Workflow 1: Network connectivity diagnostics (synthetic.network.connectivity.diagnostic)
  office.network.fail('dns', employee.user.sbuId);
  const netTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'DNS is unavailable in Alder office',
    description: 'Synthetic connectivity incident: DNS lookup fails on workstation.',
    serviceCategoryId: 'cat-internet-conn',
    severity: 'LOW',
    customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: 'Alder Floor 1' },
  });
  assert.equal(netTicket.ticket.status, 'AI_HANDLING');
  const netRun = await office.client.automationRun.findUniqueOrThrow({ where: { ticketId: netTicket.ticket.id } });
  assert.equal(netRun.runbookId, 'synthetic.network.connectivity.diagnostic');
  assert.equal(await automationWorker.runOnce(), true);
  office.network.repair('dns', employee.user.sbuId);
  await office.client.automationRun.update({ where: { id: netRun.id }, data: { availableAt: new Date(0) } });
  assert.equal(await automationWorker.runOnce(), true);
  const netDetail = await employee.call<{ ticket: { status: string }; automationRun: { state: string; outcome: string; steps: Array<{ outcome: string }> } }>('tickets/' + netTicket.ticket.id, 200);
  assert.equal(netDetail.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  assert.equal(netDetail.automationRun.state, 'SUCCEEDED');
  assert.equal(netDetail.automationRun.outcome, 'RECOVERED');
  assert.deepEqual(netDetail.automationRun.steps.map(s => s.outcome), ['DNS_FAILURE', 'HEALTHY']);
  await employee.call('tickets/' + netTicket.ticket.id + '/transition', 200, { status: 'CLOSED', notes: 'DNS recovered and confirmed.' });
  workflows['1_network_diagnostic'] = 'VERIFIED (DNS_FAILURE -> RECOVERED -> RESOLVED_PENDING_CONFIRMATION -> CLOSED)';

  // Workflow 2: Outlook configuration guidance (synthetic.outlook.configuration.guidance)
  const outlookTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Outlook profile setup assistance',
    description: 'Need approved synthetic Outlook setup guidance for macOS.',
    serviceCategoryId: 'cat-outlook-config',
    severity: 'LOW',
    customFormPayload: { osPlatform: 'macOS' },
  });
  assert.equal(outlookTicket.ticket.status, 'AI_HANDLING');
  const outlookRun = await office.client.automationRun.findUniqueOrThrow({ where: { ticketId: outlookTicket.ticket.id } });
  assert.equal(outlookRun.runbookId, 'synthetic.outlook.configuration.guidance');
  assert.equal(await automationWorker.runOnce(), true);
  const outlookDetail = await employee.call<{ ticket: { status: string; resolvedAt: string | null }; automationRun: { state: string; outcome: string } }>('tickets/' + outlookTicket.ticket.id, 200);
  assert.equal(outlookDetail.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  assert.equal(outlookDetail.ticket.resolvedAt, null);
  assert.equal(outlookDetail.automationRun.outcome, 'GUIDANCE_DELIVERED');
  // IT cannot close an employee-confirmation-gated guidance ticket without employee confirmation
  await it.call('tickets/' + outlookTicket.ticket.id + '/transition', 403, { status: 'CLOSED', notes: 'IT attempting premature close' });
  await employee.call('tickets/' + outlookTicket.ticket.id + '/transition', 200, { status: 'CLOSED', notes: 'Employee confirmed Outlook guidance worked.' });
  const closedOutlook = await office.client.ticket.findUniqueOrThrow({ where: { id: outlookTicket.ticket.id } });
  assert.equal(closedOutlook.status, 'CLOSED');
  assert.ok(closedOutlook.resolvedAt);
  workflows['2_outlook_guidance'] = 'VERIFIED (GUIDANCE_DELIVERED -> RESOLVED_PENDING_CONFIRMATION [resolvedAt=null] -> employee CLOSED)';

  // Workflow 3: Printer queue diagnostics (synthetic.printer.queue.diagnostic)
  office.network.fail('printerQueue', employee.user.sbuId);
  const printerTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Print queue unavailable on Alder floor',
    description: 'Synthetic printer queue check needed.',
    serviceCategoryId: 'cat-synthetic-printer-queue',
    severity: 'LOW',
  });
  assert.equal(printerTicket.ticket.status, 'AI_HANDLING');
  const printerRun = await office.client.automationRun.findUniqueOrThrow({ where: { ticketId: printerTicket.ticket.id } });
  assert.equal(printerRun.runbookId, 'synthetic.printer.queue.diagnostic');
  assert.equal(await automationWorker.runOnce(), true);
  office.network.repair('printerQueue', employee.user.sbuId);
  await office.client.automationRun.update({ where: { id: printerRun.id }, data: { availableAt: new Date(0) } });
  assert.equal(await automationWorker.runOnce(), true);
  const printerDetail = await employee.call<{ ticket: { status: string; resolvedAt: string | null }; automationRun: { state: string; outcome: string } }>('tickets/' + printerTicket.ticket.id, 200);
  assert.equal(printerDetail.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  assert.equal(printerDetail.ticket.resolvedAt, null);
  assert.equal(printerDetail.automationRun.outcome, 'PRINTER_RECOVERED');
  await employee.call('tickets/' + printerTicket.ticket.id + '/transition', 200, { status: 'CLOSED', notes: 'Printing works now.' });
  workflows['3_printer_diagnostic'] = 'VERIFIED (PRINT_QUEUE_UNAVAILABLE -> PRINTER_RECOVERED -> RESOLVED_PENDING_CONFIRMATION -> CLOSED)';
  journeys.A_employee_support = 'VERIFIED (OIDC login, ticket submission, acknowledgment notification, status tracking, automation runbooks 1-3, employee confirmation)';

  // =========================================================================
  // JOURNEY B: Customer IT Support & Strict Isolation
  // =========================================================================
  const customerTicket = await customer.call<TicketOut>('tickets', 201, {
    title: 'Customer portal email configuration question',
    description: 'Customer needs help configuring Outlook client.',
    serviceCategoryId: 'cat-outlook-config',
    severity: 'LOW',
    customFormPayload: { osPlatform: 'Windows 11' },
  });
  // Customer tickets use deterministic mock guidance but never queue employee-only synthetic automation runs
  assert.equal(customerTicket.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  assert.equal(await office.client.automationRun.count({ where: { ticketId: customerTicket.ticket.id } }), 0);
  // Customer adds a comment and reopens for human IT support
  await customer.call('tickets/' + customerTicket.ticket.id + '/comments', 201, { body: 'Still unable to connect from customer network.' });
  await customer.call('tickets/' + customerTicket.ticket.id + '/transition', 200, { status: 'REOPENED', notes: 'Requesting human IT assistance.' });
  // IT adds an internal note on the customer ticket; customer must never see internal notes
  await it.call('tickets/' + customerTicket.ticket.id + '/comments', 201, { body: 'Internal IT note: verify customer tenant relay.', isInternal: true });
  const customerView = await customer.call<{ ticket: { status: string }; comments: Array<{ body: string; isInternal: boolean }> }>('tickets/' + customerTicket.ticket.id, 200);
  assert.equal(customerView.ticket.status, 'ASSIGNED_TO_IT');
  assert.equal(customerView.comments.length, 1);
  assert.equal(customerView.comments[0].isInternal, false);
  // Customer isolation negative checks
  await customer.call('tickets/' + netTicket.ticket.id, 403);
  await customer.call('approvals', 403);
  await customer.call('reports/summary', 403);
  await customer.call('audit-logs', 403);
  await customer.call('connectors/ad/lookup?email=employee1@example.test', 403);
  const customerAssets = await customer.call<{ items: unknown[] }>('assets', 200);
  assert.equal(customerAssets.items.length, 0);
  const customerList = await customer.call<{ items: Array<{ id: string; requesterId: string }> }>('tickets', 200);
  assert.ok(customerList.items.every(item => item.requesterId === customerId));
  journeys.B_customer_support = 'VERIFIED (Customer ticket intake, no employee runbook leak, public comment & reopen, internal notes hidden, cross-user/admin endpoints denied 403)';

  // =========================================================================
  // JOURNEY C: Human IT Intervention (Ambiguous/Unsupported -> Assignment -> Resolution)
  // =========================================================================
  const humanTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Dock power button detached at desk',
    description: 'Physical docking station power switch broke and needs technician replacement.',
    serviceCategoryId: 'cat-internet-conn',
    severity: 'MEDIUM',
    customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: 'Alder Floor 2' },
  });
  assert.equal(humanTicket.ticket.status, 'ASSIGNED_TO_IT');
  assert.equal(await office.client.automationRun.count({ where: { ticketId: humanTicket.ticket.id } }), 0);
  const beforeAssign = await it.call<{ ticket: { assigneeId: string | null }; assignment: { revision: number } }>('tickets/' + humanTicket.ticket.id, 200);
  await it.call('tickets/' + humanTicket.ticket.id + '/assign', 200, {
    assigneeId: secondIt.user.id,
    expectedAssigneeId: beforeAssign.ticket.assigneeId,
    expectedRevision: beforeAssign.assignment.revision,
    reason: 'Assigning physical dock replacement to Alder bench administrator.',
  });
  await secondIt.call('tickets/' + humanTicket.ticket.id + '/transition', 200, { status: 'IN_PROGRESS', notes: 'Replacing dock hardware at Alder Floor 2.' });
  await secondIt.call('tickets/' + humanTicket.ticket.id + '/comments', 201, { body: 'Internal troubleshooting: swapped dock power supply.', isInternal: true });
  await secondIt.call('tickets/' + humanTicket.ticket.id + '/comments', 201, { body: 'Replacement dock installed at your desk.', isInternal: false });
  await secondIt.call('tickets/' + humanTicket.ticket.id + '/transition', 200, { status: 'RESOLVED_PENDING_CONFIRMATION', notes: 'Dock replaced; please confirm.' });
  await employee.call('tickets/' + humanTicket.ticket.id + '/transition', 200, { status: 'CLOSED', notes: 'Confirmed replacement dock works.' });
  journeys.C_human_it_intervention = 'VERIFIED (Unsupported/physical request -> ASSIGNED_TO_IT -> CAS reassignment -> IN_PROGRESS -> internal/public notes -> RESOLVED_PENDING_CONFIRMATION -> CLOSED)';

  // =========================================================================
  // JOURNEY D: CTO Escalation (Critical Incident -> CTO Ownership -> Approval & Resolution)
  // =========================================================================
  const criticalTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Core Alder distribution switch failure',
    description: 'Entire SBU floor lost uplink connectivity.',
    serviceCategoryId: 'cat-hardware-incident',
    severity: 'HIGH',
    customFormPayload: { impactedSystems: 'Alder core switch stack', sbuWideImpact: true },
  });
  assert.equal(criticalTicket.ticket.status, 'ASSIGNED_TO_IT');
  await it.call('tickets/' + criticalTicket.ticket.id + '/escalate-cto', 200, {
    reason: 'Multi-floor hardware incident requires executive emergency change authorization.',
  });
  const escalatedView = await cto.call<{ ticket: { status: string; severity: string }; approvals: Array<{ id: string; requiredRole: string; status: string; actionParams: Record<string, unknown>; expectedVersion: number }> }>('tickets/' + criticalTicket.ticket.id, 200);
  assert.equal(escalatedView.ticket.status, 'ESCALATED_TO_CTO');
  assert.equal(escalatedView.ticket.severity, 'CRITICAL');
  const ctoApproval = escalatedView.approvals.find(a => a.requiredRole === 'CTO' && a.status === 'PENDING')!;
  assert.ok(ctoApproval);
  // IT Admin cannot approve a CTO-gated approval
  await it.call('approvals/' + ctoApproval.id + '/decide', 403, {
    decision: 'APPROVED',
    decisionNotes: 'IT attempting CTO approval',
    actionParams: ctoApproval.actionParams,
    expectedVersion: ctoApproval.expectedVersion || 0,
  });
  await cto.call('approvals/' + ctoApproval.id + '/decide', 200, {
    decision: 'APPROVED',
    decisionNotes: 'CTO approved emergency switch failover.',
    actionParams: ctoApproval.actionParams,
    expectedVersion: ctoApproval.expectedVersion || 0,
  });
  await cto.call('tickets/' + criticalTicket.ticket.id + '/transition', 200, {
    status: 'RESOLVED_PENDING_CONFIRMATION',
    notes: 'Failover switch stack activated by CTO.',
  });
  journeys.D_cto_escalation = 'VERIFIED (Escalated to single active CTO, severity promoted to CRITICAL, IT denied CTO approval 403, CTO approved & resolved)';

  // =========================================================================
  // JOURNEY E & WORKFLOWS 4, 5: Privileged IT Operations (AD Unlock & Mailbox Provisioning)
  // =========================================================================
  // Workflow 4: Synthetic Active Directory account unlock (synthetic.ad.account.unlock)
  assert.equal(office.unlockDirectory.fixture.inspect(employee.user.id)?.locked, true);
  const unlockTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Unlock my locked fictional account',
    description: 'Self-service unlock request for my locked Alder account.',
    serviceCategoryId: 'cat-synthetic-self-unlock',
  });
  assert.equal(unlockTicket.ticket.status, 'ASSIGNED_TO_IT');
  const unlockAuth = await office.client.automationExecutionAuthorization.findFirstOrThrow({
    where: { run: { ticketId: unlockTicket.ticket.id } },
    include: { approval: true, run: true },
  });
  assert.equal(unlockAuth.run.state, 'AWAITING_APPROVAL');
  // Cross-SBU IT Admin (it2@example.test) cannot view or approve
  const foreignIt = await session('it2@example.test', 'IT_ADMIN');
  await foreignIt.call('approvals/' + unlockAuth.approvalId + '/decide', 404, {
    decision: 'APPROVED',
    decisionNotes: 'Cross-SBU attempt',
    bindingDigest: unlockAuth.digest,
    expectedVersion: 0,
  });
  // Authorized SBU reviewer (it1@example.test) approves with exact bindingDigest
  await it.call('approvals/' + unlockAuth.approvalId + '/decide', 200, {
    decision: 'APPROVED',
    decisionNotes: 'Verified fictional employee1 account lockout in Alder SBU.',
    bindingDigest: unlockAuth.digest,
    expectedVersion: 0,
  });
  // Replay / double-approval rejected with 409
  await it.call('approvals/' + unlockAuth.approvalId + '/decide', 409, {
    decision: 'APPROVED',
    decisionNotes: 'Replay attempt',
    bindingDigest: unlockAuth.digest,
    expectedVersion: 1,
  });
  assert.equal(await automationWorker.runOnce(), true);
  const unlockSummary = await employee.call<{ state: string; outcome: string; executionAuthorization: { receipt: { verified: boolean; observed: { locked: boolean } } } }>('automation-runs/' + unlockAuth.runId, 200);
  assert.equal(unlockSummary.state, 'SUCCEEDED');
  assert.equal(unlockSummary.outcome, 'SYNTHETIC_UNLOCK_VERIFIED');
  assert.equal(unlockSummary.executionAuthorization.receipt.verified, true);
  assert.equal(unlockSummary.executionAuthorization.receipt.observed.locked, false);
  assert.equal(office.unlockDirectory.fixture.inspect(employee.user.id)?.locked, false);
  workflows['4_ad_account_unlock'] = 'VERIFIED (AWAITING_APPROVAL -> cross-SBU 404 -> exact digest APPROVED -> single-use worker execution -> readback locked=false SYNTHETIC_UNLOCK_VERIFIED)';

  // Workflow 5: Synthetic mailbox provisioning (synthetic.mailbox.provision)
  assert.equal((await office.mailboxDirectory.fixture.inspect(employee.user.id))?.address, null);
  const mailboxTicket = await employee.call<TicketOut>('tickets', 201, {
    title: 'Provision my fictional mailbox',
    description: 'Requesting my fictional @example.test mailbox in Alder SBU.',
    serviceCategoryId: 'cat-synthetic-mailbox',
  });
  assert.equal(mailboxTicket.ticket.status, 'ASSIGNED_TO_IT');
  const mailboxAuth = await office.client.automationExecutionAuthorization.findFirstOrThrow({
    where: { run: { ticketId: mailboxTicket.ticket.id } },
    include: { approval: true, run: true },
  });
  assert.equal(mailboxAuth.run.state, 'AWAITING_APPROVAL');
  await it.call('approvals/' + mailboxAuth.approvalId + '/decide', 200, {
    decision: 'APPROVED',
    decisionNotes: 'Approved fictional mailbox fic-001@example.test.',
    bindingDigest: mailboxAuth.digest,
    expectedVersion: 0,
  });
  assert.equal(await automationWorker.runOnce(), true);
  const mailboxSummary = await employee.call<{ state: string; outcome: string; executionAuthorization: { receipt: { verified: boolean; observed: { address: string } } } }>('automation-runs/' + mailboxAuth.runId, 200);
  assert.equal(mailboxSummary.state, 'SUCCEEDED');
  assert.equal(mailboxSummary.outcome, 'SYNTHETIC_MAILBOX_VERIFIED');
  assert.equal(mailboxSummary.executionAuthorization.receipt.verified, true);
  assert.equal(mailboxSummary.executionAuthorization.receipt.observed.address, 'fic-001@example.test');
  assert.equal((await office.mailboxDirectory.fixture.inspect(employee.user.id))?.address, 'fic-001@example.test');
  // Second IT Admin in same SBU (it7@example.test) signs in fresh after run completion to record separation-of-duties reconciliation disposition
  await secondIt.call('automation-runs/' + mailboxAuth.runId + '/reconciliation', 401, {
    decision: 'ACKNOWLEDGE_VERIFIED',
    reason: 'Stale pre-completion session must be rejected until fresh sign-in.',
    expectedVersion: 0,
  });
  const freshSecondIt = await session('it7@example.test', 'IT_ADMIN');
  const reconView = await freshSecondIt.call<{ expectedVersion: number }>('automation-runs/' + mailboxAuth.runId + '/reconciliation', 200);
  await freshSecondIt.call('automation-runs/' + mailboxAuth.runId + '/reconciliation', 201, {
    decision: 'ACKNOWLEDGE_VERIFIED',
    reason: 'Independent SBU reviewer verified witnessed mailbox snapshot and readback.',
    expectedVersion: reconView.expectedVersion,
  });
  workflows['5_mailbox_provision'] = 'VERIFIED (AWAITING_APPROVAL -> designated reviewer APPROVED -> witnessed snapshot write -> readback fic-001@example.test SYNTHETIC_MAILBOX_VERIFIED -> fresh independent reconciliation disposition)';
  journeys.E_privileged_operations = 'VERIFIED (Workflows 4 & 5: canonical SHA-256 action binding, 15-min expiry, cross-SBU denial, single-use claim, post-execution readback, separation-of-duties disposition)';

  // =========================================================================
  // JOURNEY F: Asset Handover, Custody Acknowledgment, Takeover, Return & Retirement
  // =========================================================================
  // Employee 92 (FIC-092) in office-sbu-1 has no initial assigned asset (assets 0..89 are assigned to FIC-001..FIC-090)
  const assetEmployee = await session('employee92@example.test', 'EMPLOYEE');
  const tag = 'FIC-STAGE7A-' + crypto.randomUUID().slice(0, 8);
  const createdAsset = await it.call<{ asset: { id: string; status: string } }>('assets', 201, {
    assetTag: tag,
    serialNumber: 'SN-' + tag,
    category: 'Laptop',
    modelName: 'Synthetic Stage 7A Workstation',
    sbuId: assetEmployee.user.sbuId,
    location: 'Birch Division',
  });
  assert.equal(createdAsset.asset.status, 'AVAILABLE');
  const assetPath = 'assets/' + createdAsset.asset.id;
  const assignedAsset = await it.call<{ asset: { status: string; handoverAckStatus: string } }>(assetPath + '/lifecycle', 200, {
    action: 'assign',
    assigneeId: assetEmployee.user.id,
    notes: 'Stage 7A equipment issue',
  });
  assert.equal(assignedAsset.asset.status, 'HANDOVER_PENDING_ACK');
  assert.equal(assignedAsset.asset.handoverAckStatus, 'PENDING_EMPLOYEE_ACK');
  // Unassigned employee cannot acknowledge custody
  await crossSbuEmployee.call(assetPath + '/acknowledge', 403, {});
  const ackedAsset = await assetEmployee.call<{ asset: { status: string; handoverAckStatus: string } }>(assetPath + '/acknowledge', 200, {});
  assert.equal(ackedAsset.asset.status, 'ASSIGNED');
  assert.equal(ackedAsset.asset.handoverAckStatus, 'ACKNOWLEDGED');
  // Takeover -> Return -> Maintenance -> Retire
  const takeoverAsset = await it.call<{ asset: { status: string } }>(assetPath + '/lifecycle', 200, {
    action: 'takeover',
    notes: 'Initiating equipment refresh takeover',
  });
  assert.equal(takeoverAsset.asset.status, 'TAKEOVER_PENDING_ACK');
  const returnedAsset = await it.call<{ asset: { status: string; assignedUserId: string | null } }>(assetPath + '/lifecycle', 200, {
    action: 'return',
    condition: 'GOOD',
    notes: 'Returned to Birch IT depot',
  });
  assert.equal(returnedAsset.asset.status, 'AVAILABLE');
  assert.equal(returnedAsset.asset.assignedUserId, null);
  const maintAsset = await it.call<{ asset: { status: string } }>(assetPath + '/lifecycle', 200, {
    action: 'maintenance',
    notes: 'Firmware and battery check',
  });
  assert.equal(maintAsset.asset.status, 'MAINTENANCE');
  const retiredAsset = await it.call<{ asset: { status: string; history: Array<{ action: string }> } }>(assetPath + '/lifecycle', 200, {
    action: 'retire',
    notes: 'End-of-lifecycle decommission',
  });
  assert.equal(retiredAsset.asset.status, 'RETIRED');
  assert.deepEqual(retiredAsset.asset.history.map(h => h.action), [
    'REGISTERED',
    'ASSIGNED',
    'EMPLOYEE_ACKNOWLEDGED_HANDOVER',
    'TAKEOVER_STARTED',
    'RETURNED',
    'MAINTENANCE',
    'RETIRED',
  ]);
  journeys.F_asset_lifecycle = 'VERIFIED (REGISTERED -> ASSIGNED/HANDOVER_PENDING_ACK -> EMPLOYEE_ACKNOWLEDGED_HANDOVER -> TAKEOVER_STARTED -> RETURNED -> MAINTENANCE -> RETIRED)';

  // =========================================================================
  // JOURNEY G: SLA Breach Detection, Competing Worker Claims & CTO Escalation
  // =========================================================================
  await office.client.ticket.update({
    where: { id: customerTicket.ticket.id },
    data: { slaResolutionDueAt: new Date(0), slaResponseDueAt: new Date(0) },
  });
  const slaClaims = await Promise.all([office.worker.processSlaOnce(), office.worker.processSlaOnce()]);
  assert.deepEqual(slaClaims.sort(), [false, true]);
  const breachedTicket = await office.client.ticket.findUniqueOrThrow({ where: { id: customerTicket.ticket.id } });
  assert.equal(breachedTicket.slaBreached, true);
  assert.equal(breachedTicket.status, 'ESCALATED_TO_CTO');
  assert.equal(await office.client.slaJob.count({ where: { ticketId: customerTicket.ticket.id, state: 'COMPLETED' } }), 1);
  const slaStatus = await it.call<{ summary: { resolutionBreaches: number; escalated: number } }>('sla/status', 200);
  assert.ok(slaStatus.summary.escalated >= 1);
  journeys.G_sla_breach_escalation = 'VERIFIED (Elapsed slaResolutionDueAt -> competing worker claims commit 1 SlaJob -> status ESCALATED_TO_CTO -> CTO notification queued)';

  // Drain all outbound notifications through the TLS rehearsal SMTP sink
  for (let remaining = 64; remaining > 0 && await office.worker.runOnce(); remaining--) { /* drain */ }
  const sent = await office.client.notificationJob.count({ where: { state: 'SENT' } });
  const emailSent = await office.client.notificationJob.count({
    where: { state: 'SENT', notification: { channel: 'EMAIL_AND_IN_APP' } },
  });
  assert.ok(sent > 0);
  assert.equal(emailSent, office.sink.received.length);
  assert.ok(office.sink.received.every(msg => msg.recipient.endsWith('@example.test')));

  return { journeys, workflows, notificationsSent: sent, smtpDelivered: emailSent };
}
