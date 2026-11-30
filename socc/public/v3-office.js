(function () {
  const root = document.getElementById('v3-root');
  const refreshBtn = document.getElementById('v3-refresh');
  const emergencyBtn = document.getElementById('v3-emergency-btn');
  if (!root) return;

  let overviewData = null;
  let busy = false;
  let selectedSbu = 'sbu-1';
  let selectedTarget = 'employee-001';
  let selectedFaultId = 'FAULT-MAIL-INCOMING-001';
  let selectedDuration = 180;
  let lastMailWitness = null;

  const SBU_DEVICES = {
    'sbu-1': [
      { id: 'employee-001', label: 'Employee 01 — workstation-001 (Dedicated Linux VM · 10.220.17.2)' },
      { id: 'employee-007', label: 'Employee 07 — workstation-007 (Linux Endpoint · 10.220.15.2)' },
      { id: 'employee-008', label: 'Employee 08 — workstation-008 (Linux Endpoint · 10.220.16.2)' },
      { id: 'sbu-1', label: 'Entire SBU 1 Segment (OFFICE-ALDER)' },
    ],
    'sbu-2': [
      { id: 'employee-003', label: 'Employee 03 — workstation-003 (Linux Endpoint · 10.220.11.2)' },
      { id: 'employee-004', label: 'Employee 04 — workstation-004 (Linux Endpoint · 10.220.13.2)' },
      { id: 'sbu-2', label: 'Entire SBU 2 Segment (OFFICE-BIRCH)' },
    ],
    'sbu-3': [
      { id: 'employee-005', label: 'Employee 05 — workstation-005 (Linux Endpoint · 10.220.12.2)' },
      { id: 'employee-006', label: 'Employee 06 — workstation-006 (Linux Endpoint · 10.220.14.2)' },
      { id: 'sbu-3', label: 'Entire SBU 3 Segment (OFFICE-CEDAR)' },
    ],
    shared: [
      { id: 'office-mail', label: 'Shared Mail Server — mail.office.test (10.220.22.2)' },
      { id: 'office-files', label: 'Shared File Server — files.office.test (10.220.21.2)' },
      { id: 'office-http', label: 'Shared Intranet Web — intranet.office.test (10.220.20.2)' },
      { id: 'windows-workstation-01', label: 'Windows 11 Workstation — (Unsupported Check)' },
    ],
  };

  function token() {
    return sessionStorage.getItem('socc-operator') || '';
  }

  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  }

  function badge(label, tone) {
    return el('span', label, 'v3-badge ' + (tone || 'muted'));
  }

  async function v3Api(path, body) {
    const tok = token();
    if (!tok) throw new Error('Sign in with operator access code first');
    const headers = { 'X-SOCC-Operator-Token': tok };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['X-SOCC-Operator'] = '1';
    }
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.fault) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(msg) {
    const box = document.getElementById('toast');
    if (!box) return;
    box.textContent = msg;
    box.className = 'show';
    setTimeout(() => { box.className = ''; }, 4500);
  }

  async function loadOverview() {
    if (!token()) return;
    try {
      overviewData = await v3Api('/api/v3/overview');
      render();
    } catch (err) {
      if (err?.status === 401) {
        document.getElementById('logout')?.click();
        return;
      }
      root.replaceChildren(el('div', 'Unable to load SOCC 3.0 overview: ' + err.message, 'panel'));
    }
  }

  function stateBadge(f) {
    if (f.state === 'ACTIVE') return badge('Verified Active Fault (Real Infrastructure)', 'warn');
    if (f.state === 'RESOLVED' && f.recoveryAttribution?.startsWith('AIIT_')) {
      return badge('RESOLVED · AIIT-Assisted Recovery', 'aiit');
    }
    if (f.state === 'RESOLVED') {
      return badge('RESOLVED · ' + (f.recoveryAttribution === 'EMERGENCY_OPERATOR_RESTORE' ? 'Emergency Restore' : 'Operator Recovery'), 'ok');
    }
    if (f.state === 'EXPIRED') return badge('EXPIRED · Automatic TTL Rollback', 'ok');
    if (f.state === 'UNSUPPORTED') return badge('UNSUPPORTED OS / Licensing Boundary', 'muted');
    if (f.state === 'FAILED' || f.state === 'ROLLBACK_FAILED') return badge(f.state + ' · Unverified', 'err');
    return badge(f.state, 'muted');
  }

  function render() {
    if (!overviewData) return;
    const d = overviewData;
    const frag = document.createDocumentFragment();

    // 1. Distinction Banner
    const modeBanner = el('div', undefined, 'panel');
    const headRow = el('div', undefined, 'v3-fault-head');
    headRow.append(
      el('strong', 'Execution Boundary Classification: Real Infrastructure Faults vs Logical Simulation'),
      badge(d.virtualization?.infraVm?.ready ? 'Hybrid Dual-VM Office Online' : 'VM Runner Offline', d.virtualization?.infraVm?.ready ? 'ok' : 'err')
    );
    const note = el('p', 'Faults injected in this workspace modify real nftables firewall chains, tc netem queues, Samba AD memberships, disposable mail credentials, or isolated guest resources inside Apple Virtualization.framework Linux VMs. No fault is marked ACTIVE or RESOLVED without independent external protocol verification. Classic SOCC 1.0 logical simulations remain separated in "Create a problem".');
    const portalLinks = el('div', undefined, 'toolbar');
    const wsLink = el('a', 'Open Employee 01 Linux Workstation (/workstation)', 'btn-link secondary');
    wsLink.href = '/workstation';
    wsLink.target = '_blank';
    wsLink.rel = 'noopener noreferrer';
    const aiitLink = el('a', 'Open Ask AIIT Portal (' + d.aiitPortalUrl + ')', 'btn-link secondary');
    aiitLink.href = d.aiitPortalUrl;
    aiitLink.target = '_blank';
    aiitLink.rel = 'noopener noreferrer';
    portalLinks.append(wsLink, aiitLink);
    modeBanner.append(headRow, note, portalLinks);
    frag.append(modeBanner);

    // 2. Infrastructure Overview Cards
    const infraPanel = el('div', undefined, 'panel spaced');
    infraPanel.append(el('h3', '1. Infrastructure Overview (Measured Live Observations)'), el('p', 'Last verified: ' + d.measuredAt, 'muted'));
    const grid = el('div', undefined, 'v3-grid');

    const cards = [
      [
        'Docker Service Layer',
        d.docker?.daemonRunning ? badge('Docker Daemon Active', 'ok') : badge('Docker Unavailable on Host', 'muted'),
        d.docker?.reason || `Compose blueprint ready: ${d.docker?.composeBlueprintPresent ? 'Yes' : 'No'}`,
      ],
      [
        'Office Infra & Router VM',
        d.virtualization?.infraVm?.ready ? badge(`Running (PID ${d.virtualization.infraVm.pid})`, 'ok') : badge('Offline', 'err'),
        `${d.virtualization?.provider || 'VZ'} · 2 vCPUs / 768 MiB · Storage: ${d.virtualization?.infraVm?.storage?.mode || 'n/a'}`,
      ],
      [
        'Employee 01 Linux VM',
        d.virtualization?.employeeVm?.ready ? badge(`Online (PID ${d.virtualization.employeeVm.pid})`, 'ok') : badge('Offline', 'err'),
        `workstation-001 · IP ${d.virtualization?.employeeVm?.telemetry?.network?.ipAddress || 'n/a'} · Gateway RTT ${d.virtualization?.employeeVm?.telemetry?.network?.avgRttMs ?? 'n/a'} ms`,
      ],
      [
        'Windows Employee VM',
        badge(d.virtualization?.windowsVm?.status || 'UNSUPPORTED', 'muted'),
        d.virtualization?.windowsVm?.reason || 'No Windows ARM image/license provisioned; Linux results never substituted.',
      ],
      [
        'Virtual Router & Firewall',
        d.network?.ok ? badge('socc-gw Enforcing', 'ok') : badge('Unavailable', 'err'),
        `nftables tables: ${(d.network?.nftablesTables || []).length} · DHCP server: ${d.services?.dns?.dhcpEnabled ? 'Active' : 'Off'}`,
      ],
      [
        'Mail Stack (SMTPS / IMAPS)',
        d.services?.mail?.running === true ? badge('mail.office.test Healthy', 'ok') :
          d.services?.mail?.running === false ? badge('Stopped', 'err') : badge('Unavailable', 'muted'),
        `10.220.22.2 · TLS 1.2+ · SMTPS 1465 & IMAPS 1993`,
      ],
      [
        'Directory & File Server',
        d.services?.directory?.running === true ? badge('Samba AD DC Active', 'ok') :
          d.services?.directory?.running === false ? badge('Stopped', 'err') : badge('Unavailable', 'muted'),
        `10.220.21.2 · Realm ${d.services?.directory?.realm || 'DIRECTORY.OFFICE.TEST'} · Encrypted SMB 445`,
      ],
      [
        'SOCC–AIIT Bridge & Faults',
        d.bridge?.state === 'connected' ? badge('Bridge Connected', 'ok') : badge(d.bridge?.state || 'Bridge Idle', 'warn'),
        `Verified Active Faults: ${(d.activeFaults || []).length} · CPU Peak: ${d.virtualization?.infraVm?.systemHealth?.maxCoreBusyPercent ?? 0}%`,
      ],
    ];
    for (const [title, statusEl, desc] of cards) {
      const c = el('div', undefined, 'v3-card');
      c.append(el('h4', title), statusEl, el('p', desc, 'muted'));
      grid.append(c);
    }
    infraPanel.append(grid);
    frag.append(infraPanel);

    // 3. Registered Network Topology
    const topoPanel = el('div', undefined, 'panel spaced');
    topoPanel.append(
      el('h3', '2. Registered Hybrid Network Topology'),
      el('p', 'Management plane is isolated on host loopback/virtio-console; all employee traffic traverses socc-gw router.', 'muted')
    );
    const topoGrid = el('div', undefined, 'v3-topo');
    for (const node of d.topology?.nodes || []) {
      const box = el('div', undefined, 'v3-node ' + node.status);
      const tone = node.status === 'healthy' ? 'ok' : node.status === 'fault-active' || node.status === 'degraded' ? 'warn' : 'muted';
      box.append(
        el('strong', node.label),
        el('div', node.plane + (node.sbu ? ' · ' + node.sbu : ''), 'muted'),
        el('code', node.address),
        el('div', undefined, 'spaced')
      );
      box.lastChild.append(badge(node.status.toUpperCase(), tone));
      topoGrid.append(box);
    }
    topoPanel.append(topoGrid);
    frag.append(topoPanel);

    // 4. Real Fault Injection Center
    const injPanel = el('div', undefined, 'panel spaced');
    injPanel.append(
      el('h3', '3. Real Fault Injection Center'),
      el('p', 'Select SBU, target workstation/service, fault definition, and bounded TTL. Injection transitions to ACTIVE only if external verification confirms the symptom.', 'muted')
    );
    const formGrid = el('div', undefined, 'v3-form-grid');

    const sbuLabel = el('label', '1. Select SBU / Plane');
    const sbuSelect = el('select');
    for (const [val, txt] of [
      ['sbu-1', 'Business Unit 1 — OFFICE-ALDER (Includes Employee 01 VM)'],
      ['sbu-2', 'Business Unit 2 — OFFICE-BIRCH'],
      ['sbu-3', 'Business Unit 3 — OFFICE-CEDAR'],
      ['shared', 'Shared Office Servers & Platform Checks'],
    ]) {
      const opt = el('option', txt);
      opt.value = val;
      if (val === selectedSbu) opt.selected = true;
      sbuSelect.append(opt);
    }
    sbuSelect.onchange = () => {
      selectedSbu = sbuSelect.value;
      selectedTarget = SBU_DEVICES[selectedSbu][0].id;
      render();
    };
    sbuLabel.append(sbuSelect);

    const devLabel = el('label', '2. Select Employee / Device Target');
    const devSelect = el('select');
    for (const item of SBU_DEVICES[selectedSbu] || SBU_DEVICES['sbu-1']) {
      const opt = el('option', item.label);
      opt.value = item.id;
      if (item.id === selectedTarget) opt.selected = true;
      devSelect.append(opt);
    }
    devSelect.onchange = () => { selectedTarget = devSelect.value; render(); };
    devLabel.append(devSelect);

    const faultLabel = el('label', '3. Select Real Fault Definition');
    const faultSelect = el('select');
    for (const f of d.catalog || []) {
      const opt = el('option', `[P${f.priority} · ${f.category}] ${f.name}`);
      opt.value = f.faultId;
      if (f.faultId === selectedFaultId) opt.selected = true;
      faultSelect.append(opt);
    }
    faultSelect.onchange = () => {
      selectedFaultId = faultSelect.value;
      const def = (d.catalog || []).find(x => x.faultId === selectedFaultId);
      if (def) {
        selectedDuration = def.defaultDurationSeconds;
        if (def.defaultTarget && def.supportedTargetType === 'SHARED_SERVICE') {
          selectedSbu = 'shared';
          selectedTarget = def.defaultTarget;
        } else if (def.supportedTargetType === 'EMPLOYEE_VM_ONLY') {
          selectedSbu = 'sbu-1';
          selectedTarget = 'employee-001';
        }
      }
      render();
    };
    faultLabel.append(faultSelect);

    const durLabel = el('label', '4. Fault Duration (Seconds, Auto-Rollback)');
    const durInput = el('input');
    durInput.type = 'number';
    durInput.min = '15';
    durInput.max = '600';
    durInput.value = String(selectedDuration);
    durInput.onchange = () => { selectedDuration = Number(durInput.value) || 120; };
    durLabel.append(durInput);

    formGrid.append(sbuLabel, devLabel, faultLabel, durLabel);
    injPanel.append(formGrid);

    const chosenDef = (d.catalog || []).find(x => x.faultId === selectedFaultId);
    if (chosenDef) {
      const preview = el('div', undefined, 'preview');
      preview.append(
        el('strong', `${chosenDef.faultId} — ${chosenDef.name} (Risk: ${chosenDef.riskClassification})`),
        el('div', `Affected Scope: ${chosenDef.scopeAndImpact.scope} · Target: ${selectedTarget} · Max TTL: ${chosenDef.maxDurationSeconds}s`),
        el('div', `Blast Radius & Safety: ${chosenDef.scopeAndImpact.blastRadius}`),
        el('div', `Expected Symptoms: ${chosenDef.expectedSymptoms.join(' | ')}`),
        el('div', `Preconditions: ${chosenDef.preconditions.join(' | ')}`)
      );
      injPanel.append(preview);
    }

    const confirmBtn = el('button', busy ? 'Injecting & Verifying…' : 'Confirm & Inject Verified Fault');
    confirmBtn.id = 'v3-inject-btn';
    confirmBtn.disabled = busy;
    confirmBtn.onclick = async () => {
      busy = true;
      render();
      try {
        const res = await v3Api('/api/v3/faults', {
          faultId: selectedFaultId,
          target: selectedTarget,
          durationSeconds: selectedDuration,
        });
        toast(`Fault ${res.fault.faultId}: ${res.fault.state}`);
        await loadOverview();
      } catch (err) {
        toast('Fault injection rejected: ' + err.message);
        await loadOverview();
      } finally {
        busy = false;
        render();
      }
    };
    injPanel.append(confirmBtn);
    frag.append(injPanel);

    // 5. Colleague Test Email Witness Tool (for Phase F Live Mail Demonstration)
    const mailWitnessPanel = el('div', undefined, 'panel spaced');
    mailWitnessPanel.append(
      el('h3', '4. Office Mail Delivery & Server-Side Mailbox Witness'),
      el('p', 'Send a real TLS SMTPS email from Colleague (employee-003@office.test) to Employee 01 (employee-001@office.test) and verify server-side storage independently of client IMAPS retrieval.', 'muted')
    );
    const mailBar = el('div', undefined, 'toolbar');
    const sendTestBtn = el('button', 'Send Test Email to Employee 01', 'secondary');
    sendTestBtn.disabled = busy;
    sendTestBtn.onclick = async () => {
      busy = true;
      render();
      try {
        const mid = 'socc3-mail-' + Date.now();
        const sent = await v3Api('/api/v3/test-mail', {
          sender: 'employee-003',
          recipient: 'employee-001',
          messageId: mid,
          subject: 'Office Dispatch ' + mid,
          body: 'Real SMTPS test email delivered to mail.office.test (' + mid + ').',
        });
        const witness = await v3Api('/api/v3/server-mailbox', { recipient: 'employee-001', messageId: mid });
        lastMailWitness = { sent, serverMailbox: witness };
        toast('Sent ' + mid + ' (Server storedCount=' + witness.storedCount + ')');
      } catch (err) {
        toast('Mail test error: ' + err.message);
      } finally {
        busy = false;
        render();
      }
    };
    const checkServerBtn = el('button', 'Inspect Server Mailbox (employee-001@office.test)', 'secondary');
    checkServerBtn.disabled = busy;
    checkServerBtn.onclick = async () => {
      const witness = await v3Api('/api/v3/server-mailbox', { recipient: 'employee-001' });
      lastMailWitness = { serverMailbox: witness };
      render();
    };
    mailBar.append(sendTestBtn, checkServerBtn);
    mailWitnessPanel.append(mailBar);
    if (lastMailWitness) {
      mailWitnessPanel.append(el('pre', JSON.stringify(lastMailWitness, null, 2), 'v3-mono spaced'));
    }
    frag.append(mailWitnessPanel);

    // 6. Scenario Manager
    const scenPanel = el('div', undefined, 'panel spaced');
    scenPanel.append(
      el('h3', '5. Reusable Virtual Office Scenarios'),
      el('p', 'Pre-validated real-infrastructure scenarios with automatic conflict detection.', 'muted')
    );
    const scenGrid = el('div', undefined, 'v3-grid');
    for (const sc of d.scenarios || []) {
      const card = el('div', undefined, 'v3-card');
      card.append(el('h4', sc.name), el('p', sc.description, 'muted'));
      const runBtn = el('button', 'Launch Scenario', 'secondary');
      runBtn.disabled = busy;
      runBtn.onclick = async () => {
        busy = true;
        render();
        try {
          const r = await v3Api('/api/v3/scenarios/run', { scenarioId: sc.scenarioId });
          toast(`Scenario launched: ${r.name}`);
          await loadOverview();
        } catch (err) {
          toast('Scenario blocked: ' + err.message);
        } finally {
          busy = false;
          render();
        }
      };
      card.append(runBtn);
      scenGrid.append(card);
    }
    scenPanel.append(scenGrid);
    frag.append(scenPanel);

    // 7. Active & Historical Fault Lifecycle Ledger
    const histPanel = el('div', undefined, 'panel spaced');
    histPanel.append(
      el('h3', '6. Verified Fault Lifecycle & Historical Evidence Ledger'),
      el('p', 'Lifecycle: DRAFT → VALIDATED → INJECTING → ACTIVE → RECOVERING → RESOLVED (plus FAILED / EXPIRED / ROLLBACK_FAILED / UNSUPPORTED).', 'muted')
    );
    const rows = d.faultHistory || [];
    if (!rows.length) {
      histPanel.append(el('div', 'No SOCC 3.0 infrastructure faults recorded yet.', 'empty'));
    } else {
      for (const f of rows) {
        const row = el('div', undefined, 'v3-fault-row');
        const top = el('div', undefined, 'v3-fault-head');
        const left = el('div');
        left.append(
          el('strong', `${f.name} (${f.faultId})`),
          el('div', `Instance: ${f.instanceId} · Target: ${f.target} · Plane: ${f.injectionPlane}` + (f.aiitTicketId ? ` · AIIT Ticket: ${f.aiitTicketId}` : ''), 'muted'),
          el('div', `Created: ${f.createdAt}` + (f.expiresAt ? ` · Expires: ${f.expiresAt}` : '') + (f.resolvedAt ? ` · Resolved: ${f.resolvedAt}` : ''), 'muted')
        );
        const right = el('div', undefined, 'toolbar');
        right.append(stateBadge(f));
        if (f.state === 'ACTIVE' || f.state === 'ROLLBACK_FAILED') {
          const rbBtn = el('button', 'Restore Device', 'secondary');
          rbBtn.disabled = busy;
          rbBtn.onclick = async () => {
            busy = true;
            render();
            try {
              await v3Api('/api/v3/faults/rollback', { instanceId: f.instanceId });
              toast('Device restored and independently verified');
              await loadOverview();
            } catch (err) {
              toast('Rollback failed: ' + err.message);
            } finally {
              busy = false;
              render();
            }
          };
          right.append(rbBtn);
        }
        top.append(left, right);
        const details = el('details', undefined, 'spaced');
        details.append(
          el('summary', 'Inspect Lifecycle Transitions & Verification Evidence'),
          el('pre', JSON.stringify({
            history: f.history,
            recoveryAttribution: f.recoveryAttribution,
            activeVerificationEvidence: f.activeVerificationEvidence,
            recoveryVerificationEvidence: f.recoveryVerificationEvidence,
          }, null, 2), 'v3-mono')
        );
        row.append(top, details);
        histPanel.append(row);
      }
    }
    frag.append(histPanel);

    root.replaceChildren(frag);
  }

  if (refreshBtn) {
    refreshBtn.onclick = () => loadOverview();
  }
  if (emergencyBtn) {
    emergencyBtn.onclick = async () => {
      if (!confirm('Execute Emergency Restore across all active virtual office faults and verify connectivity?')) return;
      busy = true;
      try {
        const res = await v3Api('/api/v3/emergency-restore', { confirm: 'EMERGENCY_RESTORE' });
        toast(`Emergency restore complete: ${res.restoredFaultIds?.length || 0} restored, ${res.unresolvedFailures?.length || 0} unresolved`);
        await loadOverview();
      } catch (err) {
        toast('Emergency restore alert: ' + err.message);
      } finally {
        busy = false;
      }
    };
  }

  window.addEventListener('socc-auth', ev => {
    if (ev.detail?.loggedIn) {
      loadOverview();
    } else {
      overviewData = null;
      root.replaceChildren();
    }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#v3-office') loadOverview();
  });
  setInterval(() => {
    if (location.hash === '#v3-office' && token() && !busy) loadOverview();
  }, 6000);
  if (location.hash === '#v3-office' && token()) setTimeout(loadOverview, 150);
})();
