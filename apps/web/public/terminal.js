/* Terminal & Automation Dashboard Controller (IT_ADMIN & CTO Only)
 * Connects strictly to real backend execution endpoints (/api/terminal/*),
 * renders sanitized stdout/stderr via DOM textContent (XSS & ANSI safe),
 * streams live output via EventSource (SSE) with polling fallback,
 * and supports device enrollment, revocation, approvals, AI troubleshooting, cancellation, and Emergency Stop.
 */
(() => {
  let devices = [];
  let commands = [];
  let jobs = [];
  let policy = null;
  let selectedDeviceId = '';
  let selectedJobId = '';
  let activeStream = null;
  let pollTimer = null;
  let initializedDom = false;

  function rootEl() {
    return document.getElementById('terminal-workspace-root');
  }

  function closeStream() {
    if (activeStream) {
      activeStream.close();
      activeStream = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function stripControlChars(s) {
    return String(s || '')
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  }

  function formatAgo(iso) {
    if (!iso) return 'Never';
    const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (diffSec < 60) return diffSec + 's ago';
    if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm ago';
    return new Date(iso).toLocaleTimeString();
  }

  function buildSkeleton() {
    const root = rootEl();
    if (!root || initializedDom) return;
    initializedDom = true;

    root.innerHTML =
      '<div class="layout-split" style="margin-bottom:1.25rem;">' +
        // Left Column: Device Selector, Device Telemetry, Execution Form & AI Troubleshooter
        '<div>' +
          '<div class="card" style="background:#faf9fc;margin-bottom:1rem;">' +
            '<h3 style="font-size:1rem;margin-bottom:0.65rem;">1. Managed Target Device</h3>' +
            '<div class="form-group">' +
              '<label for="term-device-select">Select Enrolled Computer</label>' +
              '<select id="term-device-select" data-testid="term-device-select"></select>' +
            '</div>' +
            '<div id="term-device-telemetry" class="it-context-grid" style="font-size:0.84rem;margin-bottom:0.75rem;"></div>' +
            '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;">' +
              '<button type="button" id="btn-term-revoke-device" class="btn-danger" style="font-size:0.8rem;padding:0.35rem 0.75rem;">Revoke Selected Device</button>' +
            '</div>' +
            '<details class="tech-disclosure" style="margin-top:0.85rem;">' +
              '<summary>Enroll New Managed Device Agent</summary>' +
              '<form id="term-enroll-form" style="margin-top:0.75rem;">' +
                '<div class="form-group">' +
                  '<label for="term-enroll-hostname">Expected Device Hostname</label>' +
                  '<input id="term-enroll-hostname" required placeholder="e.g. macbook-01.local, DESKTOP-01, or lab-linux-01" />' +
                '</div>' +
                '<div class="form-group">' +
                  '<label for="term-enroll-platform">Operating System</label>' +
                  '<select id="term-enroll-platform">' +
                    '<option value="macos">macOS (Zsh / Darwin)</option>' +
                    '<option value="windows">Windows (PowerShell / CMD)</option>' +
                    '<option value="linux">Linux (Bash / systemd)</option>' +
                  '</select>' +
                '</div>' +
                '<div class="form-group">' +
                  '<label for="term-enroll-user">Person who uses this computer</label>' +
                  '<select id="term-enroll-user">' +
                    '<option value="">Unassigned — IT can manage it, the person will not see its status</option>' +
                  '</select>' +
                '</div>' +
                '<button type="submit" class="btn-secondary">Generate One-Time Enrollment Token</button>' +
              '</form>' +
              '<div id="term-enroll-token-output" style="margin-top:0.65rem;"></div>' +
            '</details>' +
          '</div>' +

          '<div class="card" style="margin-bottom:1rem;">' +
            '<h3 style="font-size:1rem;margin-bottom:0.65rem;">2. Approved Command &amp; Runbook Execution</h3>' +
            '<form id="term-exec-form">' +
              '<div class="form-group">' +
                '<label for="term-mode-select">Execution Mode</label>' +
                '<select id="term-mode-select" data-testid="term-mode-select">' +
                  '<option value="MODE_B_IT_CONTROLLED">Mode B — IT Controlled Execution</option>' +
                  '<option value="MODE_A_AI_AUTOMATIC">Mode A — AI Automatic Policy Execution</option>' +
                  '<option value="MODE_C_RESTRICTED_MAINTENANCE" disabled>Mode C — Restricted Maintenance Terminal (Disabled by Policy)</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label for="term-kind-filter">Catalogue Filter</label>' +
                '<select id="term-kind-filter">' +
                  '<option value="ALL">All Approved Diagnostics &amp; Repair Runbooks</option>' +
                  '<option value="DIAGNOSTIC">Diagnostics Only (Low Risk)</option>' +
                  '<option value="REPAIR">Automated Repair Runbooks (Medium Risk)</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label for="term-command-select">Approved Command / Runbook</label>' +
                '<select id="term-command-select" data-testid="term-command-select" required></select>' +
              '</div>' +
              '<div id="term-command-meta" style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.75rem;"></div>' +
              '<div id="term-param-fields"></div>' +
              '<div class="form-group">' +
                '<label for="term-ticket-select">Associate Support Ticket (Optional)</label>' +
                '<select id="term-ticket-select"><option value="">No linked ticket (Standalone IT Maintenance)</option></select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label for="term-justification">Operational Justification</label>' +
                '<input id="term-justification" placeholder="Reason for diagnostic or repair action…" />' +
              '</div>' +
              '<button type="submit" id="btn-term-execute" data-testid="btn-term-execute" class="btn-primary">Execute Approved Command</button>' +
            '</form>' +
          '</div>' +

          '<div class="card" style="background:#faf9fc;">' +
            '<h3 style="font-size:1rem;margin-bottom:0.5rem;">3. AI-Assisted Ticket Troubleshooting</h3>' +
            '<p style="font-size:0.83rem;color:var(--text-muted);margin-bottom:0.65rem;">Select an open ticket to let AIIT identify the target device, select an approved runbook, and run safe diagnostics.</p>' +
            '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;">' +
              '<button type="button" id="btn-term-ai-plan" class="btn-secondary">Preview AI Runbook Plan</button>' +
              '<button type="button" id="btn-term-ai-run" class="btn-primary">Run AI Autonomous Diagnostic</button>' +
            '</div>' +
            '<div id="term-ai-plan-box" style="margin-top:0.75rem;font-size:0.85rem;"></div>' +
          '</div>' +
        '</div>' +

        // Right Column: Genuine Terminal Output Viewport, Live Job Status, Cancel, History & Audit Viewer
        '<div>' +
          '<div class="card" style="background:#15161e;color:#e5e9f0;border-color:#2e3440;margin-bottom:1rem;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;padding-bottom:0.65rem;border-bottom:1px solid #2e3440;margin-bottom:0.75rem;">' +
              '<div>' +
                '<strong style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:0.9rem;color:#88c0d0;" id="term-viewport-title">AIIT Secure Terminal Viewport</strong>' +
                '<div style="font-size:0.76rem;color:#a3be8c;" id="term-viewport-meta">Select or run an execution job to view genuine device output.</div>' +
              '</div>' +
              '<div style="display:flex;gap:0.5rem;align-items:center;">' +
                '<span id="term-job-status-badge" data-testid="term-job-status" class="badge badge-status">IDLE</span>' +
                '<button type="button" id="btn-term-cancel-job" data-testid="btn-term-cancel" class="btn-danger" style="padding:0.3rem 0.7rem;font-size:0.78rem;" disabled>Cancel Execution</button>' +
              '</div>' +
            '</div>' +
            '<pre id="term-output-screen" data-testid="term-output-screen" tabindex="0" aria-live="polite" style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:0.83rem;line-height:1.5;min-height:300px;max-height:440px;overflow:auto;white-space:pre-wrap;word-break:break-word;margin:0;color:#eceff4;"></pre>' +
            '<div id="term-job-footer" style="margin-top:0.75rem;padding-top:0.6rem;border-top:1px solid #2e3440;font-size:0.78rem;color:#d8dee9;display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;">' +
              '<span id="term-exit-code">Exit Code: —</span>' +
              '<span id="term-duration">Duration: —</span>' +
              '<span id="term-approval-state">Approval: —</span>' +
              '<span id="term-verification-state">Verification: —</span>' +
            '</div>' +
          '</div>' +

          '<div class="card" style="margin-bottom:1rem;">' +
            '<h3 style="font-size:1rem;margin-bottom:0.65rem;">Command Execution History</h3>' +
            '<div id="term-history-container" data-testid="term-history-container"></div>' +
          '</div>' +

          '<div class="card">' +
            '<h3 style="font-size:1rem;margin-bottom:0.65rem;">Terminal Security &amp; Execution Audit Records</h3>' +
            '<div id="term-audit-container"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    bindEvents();
  }

  function bindEvents() {
    document.getElementById('btn-terminal-refresh').onclick = () => refreshTerminalWorkspace().catch(e => showFeedback(e.message, 'error'));

    document.getElementById('btn-terminal-estop').onclick = async () => {
      if (!policy) return;
      const nextState = !policy.emergencyStopActive;
      const reason = nextState
        ? 'Emergency execution stop triggered by administrator from Terminal & Automation dashboard.'
        : 'Administrator cleared emergency execution stop after verification.';
      try {
        await apiFetch('/api/terminal/emergency-stop', {
          method: 'POST',
          body: JSON.stringify({ active: nextState, reason }),
        });
        showFeedback(nextState ? 'Emergency Execution Stop ACTIVATED. Active jobs cancelled.' : 'Emergency Execution Stop cleared.');
        await refreshTerminalWorkspace();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    document.getElementById('term-device-select').onchange = e => {
      selectedDeviceId = e.target.value;
      renderSelectedDeviceTelemetry();
      renderCommandOptions();
    };

    document.getElementById('term-kind-filter').onchange = () => renderCommandOptions();
    document.getElementById('term-command-select').onchange = () => renderCommandMetaAndParams();

    document.getElementById('btn-term-revoke-device').onclick = async () => {
      if (!selectedDeviceId) return;
      try {
        await apiFetch('/api/terminal/devices/' + encodeURIComponent(selectedDeviceId) + '/revoke', {
          method: 'POST',
          body: JSON.stringify({ reason: 'Revoked from IT Admin Terminal & Automation dashboard' }),
        });
        showFeedback('Device revoked and pending jobs cancelled.');
        await refreshTerminalWorkspace();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    const assigneeSelect = document.getElementById('term-enroll-user');
    apiFetch('/api/auth/identities').then(data => {
      for (const person of data.identities || []) {
        if (person.roleName === 'SYSTEM_SERVICE') continue;
        const option = document.createElement('option');
        option.value = person.id;
        option.textContent = person.displayName + ' · ' + person.roleName + ' · ' + person.sbuCode;
        assigneeSelect.append(option);
      }
    }).catch(() => {});

    document.getElementById('term-enroll-form').onsubmit = async e => {
      e.preventDefault();
      const hostname = document.getElementById('term-enroll-hostname').value.trim();
      const platform = document.getElementById('term-enroll-platform').value;
      const assignedUserId = document.getElementById('term-enroll-user').value;
      try {
        const res = await apiFetch('/api/terminal/devices/enrollment-tokens', {
          method: 'POST',
          body: JSON.stringify({
            expectedHostname: hostname,
            platform,
            ...(assignedUserId ? { assignedUserId } : {}),
          }),
        });
        const box = document.getElementById('term-enroll-token-output');
        box.replaceChildren();
        const alert = document.createElement('div');
        alert.className = 'alert-success';
        alert.style.fontSize = '0.8rem';
        const title = document.createElement('strong');
        title.textContent = 'One-Time Enrollment Token Issued (Expires ' + new Date(res.tokenRecord.expiresAt).toLocaleTimeString() + '):';
        const cmdPre = document.createElement('pre');
        cmdPre.style.marginTop = '6px';
        cmdPre.style.whiteSpace = 'pre-wrap';
        cmdPre.style.wordBreak = 'break-all';
        cmdPre.textContent = res.launch?.command || '';
        const note = document.createElement('p');
        note.style.marginTop = '6px';
        note.textContent = res.launch?.note || '';
        alert.append(title, cmdPre, note);
        box.append(alert);
        document.getElementById('term-enroll-hostname').value = '';
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    document.getElementById('term-exec-form').onsubmit = async e => {
      e.preventDefault();
      if (!selectedDeviceId) {
        showFeedback('Enroll and select an online managed device first.', 'error');
        return;
      }
      const commandId = document.getElementById('term-command-select').value;
      const executionMode = document.getElementById('term-mode-select').value;
      const ticketId = document.getElementById('term-ticket-select').value || null;
      const justification = document.getElementById('term-justification').value.trim();
      const parameters = {};
      document.querySelectorAll('#term-param-fields [data-param-name]').forEach(el => {
        if (el.value !== '') {
          parameters[el.dataset.paramName] = el.dataset.paramType === 'integer' ? Number(el.value) : el.value;
        }
      });

      const btn = document.getElementById('btn-term-execute');
      btn.disabled = true;
      try {
        const res = await apiFetch('/api/terminal/executions', {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            deviceId: selectedDeviceId,
            commandId,
            parameters,
            executionMode,
            ticketId,
            justification: justification || undefined,
          }),
        });
        selectedJobId = res.job.id;
        if (res.job.status === 'AWAITING_APPROVAL') {
          showFeedback('Approval required (' + res.approval.id + '). Approve it in "Waiting for Approval" to release execution.');
        } else {
          showFeedback('Execution job ' + res.job.id + ' queued for device.');
        }
        await refreshTerminalWorkspace();
        await watchJob(res.job.id);
      } catch (err) {
        showFeedback(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    document.getElementById('btn-term-cancel-job').onclick = async () => {
      if (!selectedJobId) return;
      try {
        await apiFetch('/api/terminal/executions/' + encodeURIComponent(selectedJobId) + '/cancel', {
          method: 'POST',
          body: '{}',
        });
        showFeedback('Cancellation requested for job ' + selectedJobId + '.');
        await inspectJob(selectedJobId);
        await refreshTerminalWorkspace();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    const runAiTroubleshoot = async autoExecute => {
      const ticketId = document.getElementById('term-ticket-select').value;
      if (!ticketId) {
        showFeedback('Select an associated support ticket first to run AI troubleshooting.', 'error');
        return;
      }
      try {
        const res = await apiFetch('/api/terminal/ai/troubleshoot', {
          method: 'POST',
          body: JSON.stringify({ ticketId, autoExecute }),
        });
        const box = document.getElementById('term-ai-plan-box');
        box.replaceChildren();
        const card = document.createElement('div');
        card.style.padding = '0.65rem';
        card.style.border = '1px solid var(--border)';
        card.style.borderRadius = '6px';
        card.style.background = '#fff';
        const p1 = document.createElement('p');
        p1.textContent = res.plan.explanation;
        card.append(p1);
        if (res.plan.recommendedDiagnostic) {
          const p2 = document.createElement('p');
          p2.style.marginTop = '4px';
          p2.textContent = 'Diagnostic: ' + res.plan.recommendedDiagnostic.commandName + ' (' + res.plan.recommendedDiagnostic.commandId + ')';
          card.append(p2);
        }
        if (res.plan.recommendedRepair) {
          const p3 = document.createElement('p');
          p3.style.marginTop = '4px';
          p3.textContent = 'Follow-up Repair: ' + res.plan.recommendedRepair.commandName + (res.plan.recommendedRepair.requiresApproval ? ' [Approval Required]' : '');
          card.append(p3);
        }
        box.append(card);
        if (res.job) {
          selectedJobId = res.job.id;
          showFeedback('AI autonomous diagnostic job ' + res.job.id + ' dispatched.');
          await refreshTerminalWorkspace();
          await watchJob(res.job.id);
        }
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    document.getElementById('btn-term-ai-plan').onclick = () => runAiTroubleshoot(false);
    document.getElementById('btn-term-ai-run').onclick = () => runAiTroubleshoot(true);
  }

  function renderPolicyBanner() {
    if (!policy) return;
    const badge = document.getElementById('terminal-estop-badge');
    const btn = document.getElementById('btn-terminal-estop');
    if (policy.emergencyStopActive) {
      badge.textContent = 'EMERGENCY STOP ACTIVE';
      badge.className = 'badge badge-cto';
      btn.textContent = 'Clear Emergency Stop';
      btn.className = 'btn-success';
    } else {
      badge.textContent = 'Execution Engine Active';
      badge.className = 'badge badge-resolved';
      btn.textContent = 'Emergency Execution Stop';
      btn.className = 'btn-danger';
    }
    const modeOpt = document.querySelector('#term-mode-select option[value="MODE_C_RESTRICTED_MAINTENANCE"]');
    if (modeOpt) {
      modeOpt.disabled = !policy.maintenanceModeCEnabled;
      modeOpt.textContent = policy.maintenanceModeCEnabled
        ? 'Mode C — Restricted Maintenance Terminal (Enabled)'
        : 'Mode C — Restricted Maintenance Terminal (Disabled by Policy)';
    }
  }

  function renderDevices() {
    const sel = document.getElementById('term-device-select');
    if (!devices.length) {
      sel.innerHTML = '<option value="">No managed devices enrolled yet</option>';
      selectedDeviceId = '';
      renderSelectedDeviceTelemetry();
      return;
    }
    if (!selectedDeviceId || !devices.some(d => d.id === selectedDeviceId)) {
      selectedDeviceId = devices[0].id;
    }
    sel.innerHTML = devices
      .map(
        d =>
          '<option value="' +
          escapeHtml(d.id) +
          '">' +
          escapeHtml(d.hostname + ' · ' + d.platform.toUpperCase() + ' · ' + d.status) +
          '</option>'
      )
      .join('');
    sel.value = selectedDeviceId;
    renderSelectedDeviceTelemetry();
  }

  function renderSelectedDeviceTelemetry() {
    const box = document.getElementById('term-device-telemetry');
    const revokeBtn = document.getElementById('btn-term-revoke-device');
    const dev = devices.find(d => d.id === selectedDeviceId);
    if (!dev) {
      box.innerHTML = '<div style="grid-column:1/-1;color:var(--text-muted);">No managed device enrolled. Expand "Enroll New Managed Device Agent" below to register a test workstation.</div>';
      revokeBtn.disabled = true;
      return;
    }
    revokeBtn.disabled = dev.status === 'REVOKED';
    const statusBadge = dev.status === 'ONLINE' ? 'badge-resolved' : dev.status === 'REVOKED' ? 'badge-cto' : 'badge-it';
    box.innerHTML =
      '<div><strong>Hostname:</strong><br>' + escapeHtml(dev.hostname) + '</div>' +
      '<div><strong>OS / Arch:</strong><br>' + escapeHtml(dev.platform + ' (' + dev.osVersion + ' · ' + dev.arch + ')') + '</div>' +
      '<div><strong>Status:</strong><br><span class="badge ' + statusBadge + '" data-testid="term-device-status">' + escapeHtml(dev.status) + '</span></div>' +
      '<div><strong>Last Heartbeat:</strong><br>' + escapeHtml(formatAgo(dev.lastHeartbeatAt)) + '</div>';
  }

  function renderCommandOptions() {
    const sel = document.getElementById('term-command-select');
    const kindFilter = document.getElementById('term-kind-filter').value;
    const dev = devices.find(d => d.id === selectedDeviceId);
    const prev = sel.value;

    const filtered = commands.filter(cmd => {
      if (kindFilter !== 'ALL' && cmd.kind !== kindFilter) return false;
      if (dev && !cmd.supportedPlatforms.includes(dev.platform)) return false;
      return true;
    });

    sel.innerHTML = filtered
      .map(
        c =>
          '<option value="' +
          escapeHtml(c.id) +
          '">[' +
          escapeHtml(c.category) +
          ' · ' +
          escapeHtml(c.riskLevel) +
          '] ' +
          escapeHtml(c.name) +
          (c.requiresHumanApproval ? ' (Approval Required)' : '') +
          '</option>'
      )
      .join('');
    if (prev && filtered.some(c => c.id === prev)) sel.value = prev;
    renderCommandMetaAndParams();
  }

  function renderCommandMetaAndParams() {
    const cmdId = document.getElementById('term-command-select').value;
    const entry = commands.find(c => c.id === cmdId);
    const metaBox = document.getElementById('term-command-meta');
    const paramBox = document.getElementById('term-param-fields');
    paramBox.replaceChildren();

    if (!entry) {
      metaBox.textContent = 'No compatible command available for the selected filter/OS.';
      return;
    }

    metaBox.textContent =
      entry.description +
      ' | ID: ' +
      entry.id +
      '@' +
      entry.version +
      ' | Timeout: ' +
      Math.round(entry.maxExecutionTimeMs / 1000) +
      's | Approval: ' +
      (entry.requiresHumanApproval ? 'Required (' + (entry.requiredApprovalRole || 'IT_ADMIN') + ')' : 'Not required (Low Risk)');

    for (const spec of entry.allowedParameters || []) {
      const group = document.createElement('div');
      group.className = 'form-group';
      const label = document.createElement('label');
      label.textContent = spec.label + (spec.required ? ' (required)' : '');
      let input;
      if (spec.allowedValues && spec.allowedValues.length) {
        input = document.createElement('select');
        for (const val of spec.allowedValues) {
          input.add(new Option(val, val, val === String(spec.defaultValue || ''), val === String(spec.defaultValue || '')));
        }
      } else {
        input = document.createElement('input');
        input.type = spec.type === 'integer' ? 'number' : 'text';
        if (spec.defaultValue !== undefined) input.value = String(spec.defaultValue);
      }
      input.dataset.paramName = spec.name;
      input.dataset.paramType = spec.type;
      input.required = Boolean(spec.required);
      group.append(label, input);
      paramBox.append(group);
    }
  }

  function renderTicketOptions() {
    const sel = document.getElementById('term-ticket-select');
    const prev = sel.value;
    const opts = ['<option value="">No linked ticket (Standalone IT Maintenance)</option>'].concat(
      (currentTickets || []).map(
        t => '<option value="' + escapeHtml(t.id) + '">' + escapeHtml(t.ticketNumber + ' — ' + t.title.slice(0, 55)) + '</option>'
      )
    );
    sel.innerHTML = opts.join('');
    if (prev) sel.value = prev;
  }

  function renderHistory() {
    const box = document.getElementById('term-history-container');
    if (!jobs.length) {
      box.innerHTML = '<p style="color:var(--text-muted);font-size:0.88rem;">No terminal execution jobs recorded yet.</p>';
      return;
    }
    box.innerHTML =
      '<table><thead><tr><th>Job / Command</th><th>Device</th><th>Mode &amp; Risk</th><th>Status</th><th>Exit</th><th>Duration</th><th>Action</th></tr></thead><tbody>' +
      jobs
        .slice(0, 15)
        .map(j => {
          const badge =
            j.status === 'SUCCEEDED'
              ? 'badge-resolved'
              : ['FAILED', 'TIMED_OUT', 'BLOCKED', 'CANCELLED'].includes(j.status)
                ? 'badge-cto'
                : 'badge-it';
          return (
            '<tr data-job-row="' + escapeHtml(j.id) + '">' +
              '<td><strong>' + escapeHtml(j.commandName) + '</strong><br><small style="color:var(--text-muted);">' + escapeHtml(j.commandId) + '</small></td>' +
              '<td>' + escapeHtml(j.deviceHostname) + ' (' + escapeHtml(j.devicePlatform) + ')</td>' +
              '<td><small>' + escapeHtml(j.executionMode.replace('MODE_', '')) + ' · ' + escapeHtml(j.riskLevel) + '</small></td>' +
              '<td><span class="badge ' + badge + '">' + escapeHtml(j.status) + '</span></td>' +
              '<td>' + (j.exitCode === null || j.exitCode === undefined ? '—' : escapeHtml(String(j.exitCode))) + '</td>' +
              '<td>' + (j.durationMs !== null && j.durationMs !== undefined ? escapeHtml(j.durationMs + 'ms') : '—') + '</td>' +
              '<td><button type="button" class="btn-secondary btn-term-view-job" data-job-id="' + escapeHtml(j.id) + '" style="padding:4px 8px;font-size:12px;">Inspect</button></td>' +
            '</tr>'
          );
        })
        .join('') +
      '</tbody></table>';

    box.querySelectorAll('.btn-term-view-job').forEach(btn => {
      btn.onclick = () => watchJob(btn.dataset.jobId).catch(err => showFeedback(err.message, 'error'));
    });
  }

  async function renderAuditLogs() {
    const box = document.getElementById('term-audit-container');
    const data = await apiFetch('/api/audit-logs').catch(() => ({ items: [] }));
    const termLogs = (data.items || []).filter(
      item =>
        item.resource === 'TerminalExecutionJob' ||
        item.resource === 'ManagedDevice' ||
        item.resource === 'DeviceEnrollmentToken' ||
        item.resource === 'TerminalPolicy' ||
        String(item.action).includes('TERMINAL') ||
        String(item.action).includes('DEVICE')
    );
    if (!termLogs.length) {
      box.innerHTML = '<p style="color:var(--text-muted);font-size:0.86rem;">No terminal audit events recorded yet.</p>';
      return;
    }
    box.innerHTML =
      '<table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Resource</th></tr></thead><tbody>' +
      termLogs
        .slice(0, 12)
        .map(
          l =>
            '<tr>' +
              '<td>' + escapeHtml(new Date(l.createdAt).toLocaleTimeString()) + '</td>' +
              '<td>' + escapeHtml(l.actorEmail || 'Device Agent / Engine') + '</td>' +
              '<td><strong>' + escapeHtml(l.action) + '</strong></td>' +
              '<td>' + escapeHtml(l.resource + (l.resourceId ? ' (' + l.resourceId.slice(0, 14) + ')' : '')) + '</td>' +
            '</tr>'
        )
        .join('') +
      '</tbody></table>';
  }

  function renderJobViewport(job, chunks) {
    document.getElementById('term-viewport-title').textContent =
      job.commandName + ' (' + job.commandId + '@' + job.commandVersion + ')';
    document.getElementById('term-viewport-meta').textContent =
      'Job ' + job.id + ' · Target ' + job.deviceHostname + ' (' + job.devicePlatform + ') · ' + job.policyReason;

    const statusBadge = document.getElementById('term-job-status-badge');
    statusBadge.textContent = job.status;
    statusBadge.className =
      'badge ' +
      (job.status === 'SUCCEEDED'
        ? 'badge-resolved'
        : ['FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED'].includes(job.status)
          ? 'badge-cto'
          : 'badge-it');

    const active = ['AWAITING_APPROVAL', 'QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(job.status);
    document.getElementById('btn-term-cancel-job').disabled = !active;

    const screen = document.getElementById('term-output-screen');
    let text = '';
    if (chunks && chunks.length) {
      text = chunks.map(c => (c.stream === 'stderr' ? '[STDERR] ' + c.data : c.data)).join('');
    } else {
      if (job.stdoutPreview) text += job.stdoutPreview;
      if (job.stderrPreview) text += '\n[STDERR]\n' + job.stderrPreview;
    }
    if (!text) {
      text =
        job.status === 'AWAITING_APPROVAL'
          ? '[Waiting for human approval (' + (job.approvalId || '') + ') before dispatching to agent...]\n'
          : '[Waiting for device agent output...]\n';
    }
    // Render strictly with textContent to guarantee untrusted terminal output cannot inject HTML/JS
    screen.textContent = stripControlChars(text);
    screen.scrollTop = screen.scrollHeight;

    document.getElementById('term-exit-code').textContent =
      'Exit Code: ' + (job.exitCode === null || job.exitCode === undefined ? '—' : String(job.exitCode));
    document.getElementById('term-duration').textContent =
      'Duration: ' + (job.durationMs !== null && job.durationMs !== undefined ? job.durationMs + ' ms' : '—');
    document.getElementById('term-approval-state').textContent =
      'Approval: ' + (job.approvalStatus || (job.approvalId ? 'Required' : 'Auto/Policy'));
    document.getElementById('term-verification-state').textContent =
      'Verification: ' + (job.verification ? (job.verification.verified ? 'VERIFIED PASS' : 'FAILED') : 'Pending');
  }

  async function inspectJob(jobId) {
    const detail = await apiFetch('/api/terminal/executions/' + encodeURIComponent(jobId));
    renderJobViewport(detail.job, detail.chunks);
    return detail.job;
  }

  async function watchJob(jobId) {
    closeStream();
    selectedJobId = jobId;
    const job = await inspectJob(jobId);
    if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED', 'INTERRUPTED_NEEDS_REVIEW'].includes(job.status)) {
      return;
    }

    if (typeof EventSource === 'function') {
      const streamUrl =
        API_BASE +
        '/api/terminal/executions/' +
        encodeURIComponent(jobId) +
        '/stream?deviceId=' +
        encodeURIComponent(job.deviceId);
      const es = new EventSource(streamUrl);
      activeStream = es;
      es.addEventListener('chunk', ev => {
        try {
          const chunk = JSON.parse(ev.data);
          const screen = document.getElementById('term-output-screen');
          if (screen) {
            screen.textContent += stripControlChars(chunk.stream === 'stderr' ? '[STDERR] ' + chunk.data : chunk.data);
            screen.scrollTop = screen.scrollHeight;
          }
        } catch { /* ignore malformed event */ }
      });
      es.addEventListener('complete', () => {
        closeStream();
        inspectJob(jobId).catch(() => {});
        refreshTerminalWorkspace().catch(() => {});
      });
      es.onerror = () => {
        es.close();
        activeStream = null;
      };
    }

    // Companion status refresh poll while job is active
    pollTimer = setInterval(async () => {
      try {
        const latest = await inspectJob(jobId);
        if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED', 'INTERRUPTED_NEEDS_REVIEW'].includes(latest.status)) {
          closeStream();
          await refreshTerminalWorkspace();
        }
      } catch {
        closeStream();
      }
    }, 1000);
  }

  async function refreshTerminalWorkspace() {
    if (!currentUser || !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) return;
    buildSkeleton();
    const [devRes, cmdRes, execRes] = await Promise.all([
      apiFetch('/api/terminal/devices'),
      apiFetch('/api/terminal/commands'),
      apiFetch('/api/terminal/executions'),
    ]);
    devices = devRes.items || [];
    policy = devRes.policy || null;
    commands = cmdRes.items || [];
    jobs = execRes.items || [];

    renderPolicyBanner();
    renderDevices();
    renderCommandOptions();
    renderTicketOptions();
    renderHistory();
    await renderAuditLogs();

    if (selectedJobId && jobs.some(j => j.id === selectedJobId)) {
      await inspectJob(selectedJobId).catch(() => {});
    } else if (jobs.length > 0 && !selectedJobId) {
      selectedJobId = jobs[0].id;
      await inspectJob(selectedJobId).catch(() => {});
    }
  }

  window.aiitTerminal = {
    open() {
      refreshTerminalWorkspace().catch(err => showFeedback(err.message, 'error'));
    },
    reset() {
      closeStream();
      devices = [];
      commands = [];
      jobs = [];
      policy = null;
      selectedDeviceId = '';
      selectedJobId = '';
      initializedDom = false;
      const root = rootEl();
      if (root) root.replaceChildren();
    },
  };
})();
