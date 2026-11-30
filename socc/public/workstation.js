(function () {
  const byId = id => document.getElementById(id);

  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  }

  async function wsCall(body) {
    const res = await fetch('/api/employee-workstation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/employee-workstation/config');
      const cfg = await res.json();
      if (cfg.aiitPortalUrl) {
        byId('ws-open-aiit').href = cfg.aiitPortalUrl;
      }
    } catch {}
  }

  async function refreshStatus() {
    const data = await wsCall({ action: 'status' });
    byId('ws-telemetry').textContent = JSON.stringify(data, null, 2);
    if (data?.mailClientConfig) {
      byId('ws-mail-meta').textContent =
        `${data.mailClientConfig.account} · IMAPS ${data.mailClientConfig.imapHost}:${data.mailClientConfig.imapPort} · SMTPS ${data.mailClientConfig.smtpHost}:${data.mailClientConfig.smtpPort}`;
    }
  }

  async function syncInbox() {
    const btn = byId('ws-sync-mail');
    const statusBox = byId('ws-mail-status');
    const listBox = byId('ws-inbox-list');
    btn.disabled = true;
    statusBox.textContent = 'Connecting from workstation-001 (10.220.17.2) to mail.office.test…';
    try {
      const res = await wsCall({ action: 'mail-sync' });
      listBox.replaceChildren();
      if (!res.ok) {
        statusBox.textContent = `ERROR [${res.errorCode || 'MAIL_SYNC_FAILED'}]: Cannot retrieve emails from ${res.server || 'mail.office.test'} — ${res.errorDetail || 'Connection failed'} (${res.elapsedMs ?? 0} ms)`;
        statusBox.style.borderLeft = '4px solid #b42318';
        return;
      }
      statusBox.style.borderLeft = '4px solid #16613a';
      statusBox.textContent = `Connected via TLS IMAPS to ${res.server} (${res.resolvedIp}) in ${res.elapsedMs} ms · ${res.count} message(s) in INBOX.`;
      if (!res.messages?.length) {
        listBox.append(el('div', 'Inbox is currently empty.', 'empty'));
      } else {
        for (const msg of res.messages) {
          const item = el('div', undefined, 'ws-mail-item');
          item.append(
            el('strong', `#${msg.seq} · ${msg.subject}`),
            el('div', `From: ${msg.from} · Message-ID: ${msg.messageId}`, 'muted'),
            el('p', msg.snippet || '')
          );
          listBox.append(item);
        }
      }
    } finally {
      btn.disabled = false;
    }
  }

  byId('ws-refresh').onclick = refreshStatus;
  byId('ws-sync-mail').onclick = syncInbox;

  byId('ws-send-btn').onclick = async () => {
    const btn = byId('ws-send-btn');
    const out = byId('ws-send-result');
    btn.disabled = true;
    out.textContent = 'Submitting outgoing message via TLS SMTPS…';
    try {
      const res = await wsCall({
        action: 'mail-send',
        to: byId('ws-send-to').value,
        subject: byId('ws-send-subject').value,
        body: byId('ws-send-body').value,
      });
      out.textContent = res.ok
        ? `Sent ${res.messageId} to ${res.to} via ${res.server} (${res.elapsedMs} ms)`
        : `SEND FAILED [${res.errorCode}]: ${res.errorDetail} (${res.elapsedMs ?? 0} ms)`;
    } finally {
      btn.disabled = false;
    }
  };

  byId('ws-browse-btn').onclick = async () => {
    const out = byId('ws-browse-result');
    out.textContent = 'Fetching http://intranet.office.test:8080/ over eth0…';
    const res = await wsCall({ action: 'web-browse' });
    out.textContent = JSON.stringify(res, null, 2);
  };

  loadConfig();
  refreshStatus();
})();
