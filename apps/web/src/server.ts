/**
 * Enterprise IT Support Web Application Server (apps/web/src/server.ts)
 * Serves the responsive, plain-language, bilingual (English / বাংলা) Office IT Support Portal
 * and proxies /api/* to the Backend API.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { isLoopbackDestination } from '../../../packages/shared/src/isolation.ts';
import https from 'node:https';
import fs from 'node:fs';
import { authenticatedForwarders, configuredOrigin, proxyTokenHeader, validateProxyToken } from '../../../packages/shared/src/ingress.ts';
import { issueWorkstationContext, verifyWorkstationContext, workstationCookie, workstationKey } from '../../../packages/shared/src/workstation-context.ts';
import { getLandingHtml } from './landing.ts';

const WEB_PORT = Number(process.env.WEB_PORT || 3000);
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:4000';

/** Original AIIT assistant mark: a four-point spark inside an orbit. Decorative; callers keep it aria-hidden. */
function brandGlyph(className: string): string {
  return `<svg class="${className}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` +
    '<rect x="4" y="4" width="56" height="56" rx="18" fill="#3550d4"/>' +
    '<g class="glyph-orbit"><circle cx="32" cy="32" r="17" fill="none" stroke="#fff" stroke-opacity=".38" stroke-width="2" stroke-dasharray="3 6"/>' +
    '<circle cx="49" cy="32" r="3.2" fill="#fff"/></g>' +
    '<g class="glyph-core"><path d="M32 20.5l3.3 8.2 8.2 3.3-8.2 3.3L32 43.5l-3.3-8.2-8.2-3.3 8.2-3.3z" fill="#fff"/></g></svg>';
}

const SHELL_ICONS: Record<string, string> = {
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
};
function icon(name: string): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SHELL_ICONS[name]}</svg>`;
}

export function getPortalHtml(apiBaseUrl = '', nonce?: string, synthetic = false, embedParent?: string): string {
  const nonceAttribute = nonce ? ` nonce="${nonce}"` : '';
  const embedAttributes = embedParent ? ` data-embed="workstation" data-embed-parent="${embedParent}"` : '';
  return `<!DOCTYPE html>
<html lang="en"${embedAttributes}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>AIIT — IT Support Assistant</title>
  <style${nonceAttribute}>
    /* First-paint guard: the full design system loads from /assets/app.css. */
    [hidden] { display: none !important; }
    body { margin: 0; background: #f7f7f8; color: #16181d; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  </style>
  <link rel="stylesheet" href="/assets/app.css" />${embedParent ? '\n  <link rel="stylesheet" href="/assets/workstation-embed.css" />' : ''}
</head>
<body class="app-page">
  <a class="skip-link" id="skip-link-el" href="#workspace-section">Skip to main content</a>
  <header role="banner" class="topbar">
    <div class="brand">
      <button class="app-menu icon-btn" id="app-menu" type="button" aria-label="Toggle workspace navigation" aria-expanded="false" aria-controls="workspace-navigation">${icon('menu')}</button>
      <a class="brand-link" href="/" aria-label="AIIT home">${brandGlyph('brand-glyph')}<span class="brand-badge">AIIT</span></a>
      <div class="brand-title">
        <h1 id="app-header-title">AIIT</h1>
        <p id="app-header-subtitle">Your IT support assistant</p>
      </div>
    </div>
    <div class="topbar-actions">
      <div class="conn" id="conn-status" role="status">
        <span id="support-safety-banner" class="sr-only">AIIT IT support assistant. IT Support staff are available whenever you need a person.</span>
        <span id="health-pill" class="badge badge-status">Checking connection…</span>
        <button id="retry-health" type="button">Retry health</button>
      </div>
      <label class="lang-switcher" for="lang-select">
        <span id="lang-select-label">Language:</span>
        ${icon('globe')}
        <select id="lang-select" aria-label="Choose language">
          <option value="en">English</option>
          <option value="bn">বাংলা</option>
        </select>
      </label>
      <div id="user-header-controls"></div>
    </div>
  </header>

  <div class="nav-scrim" id="nav-scrim" aria-hidden="true"></div>
  <nav class="tabs" id="workspace-navigation" aria-label="Main Support Menu">
    <span class="nav-indicator" id="nav-indicator" aria-hidden="true"></span>
    <div class="nav-section" id="nav-primary"></div>
    <div class="nav-section" id="nav-secondary" hidden><div class="nav-section-label" id="nav-secondary-label"></div></div>
    <div id="nav-parking" hidden>
      <button class="tab-btn active" data-tab="dashboard" id="tab-btn-dashboard" type="button">Home</button>
      <button class="tab-btn" data-tab="tickets" id="tab-btn-tickets" type="button">My Requests</button>
      <button class="tab-btn" data-tab="assets" id="tab-btn-assets" type="button">Device Health</button>
      <button class="tab-btn" data-tab="kb" id="tab-btn-kb" type="button">Help guides</button>
      <button class="tab-btn" data-tab="notifications" id="tab-btn-notifications" type="button">Notifications</button>
      <button class="tab-btn" data-tab="assistant" id="tab-btn-assistant" type="button">Ask AIIT</button>
      <button class="tab-btn" data-tab="catalog" id="tab-btn-catalog" type="button">IT services</button>
      <button class="tab-btn" data-tab="approvals" id="tab-btn-approvals" type="button">Approvals</button>
      <button class="tab-btn" data-tab="terminal" id="tab-btn-terminal" type="button">Automation</button>
      <button class="tab-btn" data-tab="sla" id="tab-btn-sla" type="button">Reports &amp; SLAs</button>
      <button class="tab-btn" data-tab="cto" id="tab-btn-cto" type="button">Escalations</button>
      <button class="tab-btn" data-tab="audit" id="tab-btn-audit" type="button">Audit &amp; system</button>
      <button class="tab-btn" data-tab="profile" id="tab-btn-profile" type="button">Profile &amp; settings</button>
    </div>
    <p class="nav-foot">Powered by Upstra Communications Limited</p>
  </nav>

  <main class="container" role="main" id="main">
    ${synthetic ? '<p class="alert-info" id="synthetic-env-banner"><strong>SYNTHETIC ENVIRONMENT — FICTIONAL DATA</strong></p>' : ''}
    <div id="global-feedback" aria-live="polite"></div>

    <!-- SIGN-IN VIEW -->
    <section id="login-section" class="card" aria-labelledby="login-heading">
      <div class="login-art" aria-hidden="true">${brandGlyph('login-glyph')}</div>
      <h2 id="login-heading">Sign in to get IT help</h2>
      <p id="auth-mode-notice">Checking sign-in options…</p>
      <div class="form-group" id="dev-identity-group">
        <label for="login-identity-select" id="dev-identity-label">Test account (development mode)</label>
        <select id="login-identity-select" aria-label="Select Development Identity"></select>
      </div>
      <div class="form-group" id="dev-email-group">
        <label for="login-email-input" id="login-email-label">Work Email Address</label>
        <input type="email" id="login-email-input" autocomplete="username" placeholder="e.g., employee@example.test" />
      </div>
      <a id="enterprise-login-btn" class="btn-primary" href="/api/auth/oidc/login" style="display:none;">Sign in with Office Account ↗</a>
      <button id="login-submit-btn" class="btn-primary" type="button" disabled>Sign in (Test Mode) ↗</button>
      <details class="login-help">
        <summary>Trouble signing in?</summary>
        <p>Check whether the failure is on this portal, the organization’s sign-in page, or your Windows sign-in screen.</p>
        <p>Use your organization’s approved help channel for lockout, expiry, MFA, or access-policy errors. Share the displayed error and whether the sign-in page loads. Keep passwords and verification codes private.</p>
      </details>
      <p class="login-foot">Powered by Upstra Communications Limited</p>
    </section>

    <!-- AUTHENTICATED WORKSPACE -->
    <div id="workspace-section" style="display: none;">
      <div class="workspace-inner">
      <div class="workspace-heading">
        <div>
          <div class="eyebrow" id="workspace-breadcrumb">Home</div>
          <h2 id="workspace-greeting">How can we help you today?</h2>
          <p id="workspace-context">Tell us your IT problem. We'll help you solve it.</p>
        </div>
        <button class="btn-primary" id="quick-create" data-tab="create" type="button">Get IT Help</button>
      </div>

      <div class="grid-metrics" id="metrics-container"></div>

      <!-- TAB: HOME / OVERVIEW -->
      <section id="tab-dashboard" class="tab-panel" style="display:none" aria-labelledby="workspace-greeting">
        <div id="employee-home-hero"></div>
        <div id="role-home-summary"></div>
        <div class="overview-grid" id="default-overview-grid">
          <div class="card">
            <h2 id="recent-requests-heading">Recent Support Requests</h2>
            <div id="overview-tickets"></div>
            <button class="btn-secondary" data-go="tickets" id="btn-view-all-requests" type="button" style="margin-top:12px;">See all my requests</button>
          </div>
          <div class="card" id="overview-secondary-card">
            <h2 id="overview-secondary-heading">My Assigned Equipment</h2>
            <div id="overview-distribution"></div>
          </div>
        </div>
      </section>

      <section id="tab-assistant" class="tab-panel" style="display:none">
        <div class="ask-aiit" id="ask-aiit">
          <div class="ask-header">
            <span class="ask-avatar" aria-hidden="true">${brandGlyph('ask-glyph')}</span>
            <div><h2 id="assistant-heading">Ask AIIT</h2><p id="assistant-subtitle">Your personal IT assistant</p></div>
            <div class="ask-actions">
              <button class="btn-secondary" id="assistant-new" type="button">New conversation</button>
              <button class="btn-secondary" id="assistant-requests" type="button">My requests</button>
            </div>
          </div>
          <div id="assistant-context" hidden></div>
          <div id="assistant-messages" class="ask-messages" role="log" aria-labelledby="assistant-heading"></div>
          <div id="assistant-feedback" role="status"></div>
          <form id="assistant-form" class="ask-form">
            <label class="sr-only" for="assistant-input" id="assistant-input-label">Your message</label>
            <textarea id="assistant-input" rows="1" maxlength="5000" placeholder="Tell me what's wrong..."></textarea>
            <button class="btn-primary" type="submit" id="assistant-submit-btn">Send</button>
          </form>
          <div class="ask-footer">
            <span id="assistant-privacy">Keep passwords and one-time codes private.</span>
            <button class="btn-secondary" id="assistant-contact" type="button">Contact IT Support</button>
          </div>
        </div>
      </section>

      <!-- TAB: IT SERVICES (CATALOG) -->
      <section id="tab-catalog" class="tab-panel" style="display:none">
        <div class="card">
          <h2 id="catalog-heading" class="view-title">IT services</h2>
          <p id="catalog-sub" class="muted" style="margin:6px 0 20px">Choose what you need help with below, and we will open the right form for you.</p>
          <div id="catalog-grid" class="catalog-grid" data-stagger></div>
        </div>
      </section>

      <!-- TAB: NOTIFICATIONS -->
      <section id="tab-notifications" class="tab-panel" style="display:none">
        <div class="card">
          <div class="section-title">
            <div>
              <h2 id="notifications-heading" class="view-title">Notifications</h2>
              <p id="notifications-sub" class="muted">Clear updates about your support requests and equipment.</p>
            </div>
            <button class="btn-secondary" id="refresh-notifications" type="button">Check for New Updates</button>
          </div>
          <div id="notifications-list"></div>
        </div>
      </section>

      <!-- TAB: REQUESTS (TICKETS) -->
      <section id="tab-tickets" class="tab-panel">
        <div class="section-title"><h2 id="tickets-view-title" class="view-title">Requests</h2></div>
        <div id="tickets-quick-views" class="queue-pills"></div>
        <div class="filter-bar" id="ticket-filters" role="search">
            <input type="search" id="filter-search" aria-label="Search support requests" placeholder="Search by request number or problem..." />
            <select id="filter-status" aria-label="Filter by request stage">
              <option value="">All Request Stages</option>
              <option value="RESOLVED_PENDING_CONFIRMATION">Problem Solved — Needs Confirmation</option>
              <option value="AI_HANDLING">AIIT is Checking</option>
              <option value="ASSIGNED_TO_IT">IT Support Will Help</option>
              <option value="IN_PROGRESS">IT Support is Working on It</option>
              <option value="ESCALATED_TO_CTO">Sent to CTO for Review</option>
              <option value="CLOSED">Completed</option>
            </select>
            <select id="filter-severity" aria-label="Filter by urgency">
              <option value="">All Urgency Levels</option>
              <option value="LOW">Low Urgency</option>
              <option value="MEDIUM">Normal</option>
              <option value="HIGH">Urgent</option>
              <option value="CRITICAL">Critical Office Issue</option>
            </select>
            <label id="assigned-to-me-filter" hidden style="display:inline-flex;align-items:center;gap:6px;margin:0;"><input type="checkbox" id="filter-assigned-to-me" /> <span>Assigned to me</span></label>
            <button id="refresh-tickets-btn" class="btn-secondary" type="button">Update List</button>
        </div>

        <div class="layout-split" style="margin-top:16px">
          <div class="card">
            <h2><span id="tickets-list-heading">My Support Requests</span> (<span id="ticket-count-label">0</span>)</h2>
            <div id="ticket-list-container"></div>
            <div style="display:flex;gap:10px;align-items:center;margin-top:16px">
              <button class="btn-secondary btn-sm" id="previous-page" type="button">←</button>
              <span id="page-label" style="font-size:13px">Page 1</span>
              <button class="btn-secondary btn-sm" id="next-page" type="button">→</button>
            </div>
          </div>
          <div class="card" id="ticket-detail-container">
            <p style="color: var(--text-muted);">Select a request on the left to see its current progress, solution steps, and messages.</p>
          </div>
        </div>
      </section>

      <!-- TAB: REQUEST FORM (CREATE REQUEST) -->
      <section id="tab-create" class="tab-panel" style="display: none;">
        <div class="card" style="max-width: 760px;">
          <h2 id="create-form-heading" class="view-title">Get IT Help</h2>
          <p id="create-form-sub" class="muted" style="margin:6px 0 20px;">Fill in a few simple details below. AIIT will check if there is an instant fix, or connect you with IT Support.</p>
          <form id="create-ticket-form">
            <div class="form-group">
              <label for="ticket-category" id="ticket-cat-label">What kind of help do you need?</label>
              <select id="ticket-category" required></select>
            </div>
            <div id="ticket-service-fields"></div>
            <div class="form-group">
              <label for="ticket-title" id="ticket-title-label">Short summary of the problem</label>
              <input type="text" id="ticket-title" required minlength="5" placeholder="For example: Cannot connect to office Wi-Fi on 3rd floor" />
            </div>
            <div class="form-group">
              <label for="ticket-severity" id="ticket-severity-label">How much is this affecting your work?</label>
              <select id="ticket-severity">
                <option value="LOW" id="opt-sev-low">Low — I have a question or minor issue, and I can still work</option>
                <option value="MEDIUM" id="opt-sev-med" selected>Normal — Something is not working properly for me</option>
                <option value="HIGH" id="opt-sev-high">Urgent — I cannot do my work or several people are affected</option>
                <option value="CRITICAL" id="opt-sev-crit">Critical — Our whole department or office cannot work</option>
              </select>
            </div>
            <div class="form-group">
              <label for="ticket-description" id="ticket-desc-label">Tell us what happened</label>
              <p class="field-hint" id="ticket-desc-hint" style="margin:0 0 6px;">Share what you were doing and any message you saw on screen. For your safety, never enter passwords or one-time codes.</p>
              <textarea id="ticket-description" required minlength="10" placeholder="Describe the problem in everyday words…"></textarea>
            </div>
            <button type="submit" class="btn-primary" id="submit-ticket-btn">Send Request &amp; Get Help</button>
          </form>
        </div>
      </section>

      <!-- TAB: DEVICE HEALTH & EQUIPMENT (ASSETS) -->
      <section id="tab-assets" class="tab-panel" style="display: none;">
        <section id="device-health-section" aria-labelledby="device-health-heading" class="card">
          <div class="section-title">
            <div>
              <h2 id="device-health-heading" class="view-title">Device health</h2>
              <p id="device-health-sub" class="muted">What AIIT currently knows about your managed devices.</p>
            </div>
            <button class="btn-secondary btn-sm" id="device-health-refresh" type="button">Check again</button>
          </div>
          <div id="device-health-container" aria-live="polite"></div>
        </section>
        <div class="card">
          <h2 id="assets-heading">My Equipment</h2>
          <p id="assets-sub" class="muted" style="margin:6px 0 16px;">View office equipment assigned to you, confirm newly received items, or request changes.</p>
          <div id="assets-quick-actions" class="equip-actions"></div>
          <div id="assets-container"></div>
        </div>
      </section>

      <!-- TAB: HELP GUIDES (KNOWLEDGE BASE) -->
      <section id="tab-kb" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="kb-heading" class="view-title">Help and Solutions</h2>
          <p id="kb-sub" class="muted" style="margin:6px 0 16px;">Simple step-by-step guides for common office IT tasks.</p>
          <label for="kb-search" id="kb-search-label">Search help guides</label>
          <input id="kb-search" type="search" placeholder="Type a topic such as Wi-Fi, Outlook, password, or equipment…" style="margin:4px 0 16px">
          <div id="kb-container"></div>
        </div>
      </section>

      <!-- TAB: APPROVALS -->
      <section id="tab-approvals" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="approvals-heading" class="view-title">Requests Waiting for Approval</h2>
          <p id="approvals-sub" class="muted" style="margin:6px 0 16px;">Review sensitive account, email, or equipment actions before they are carried out.</p>
          <label for="approval-reason" id="approval-reason-label">Reason for your decision (required)</label>
          <textarea id="approval-reason" minlength="5" maxlength="1000" placeholder="Briefly explain why you are approving or declining this request…"></textarea>
          <div id="approvals-container" style="margin-top:22px"></div>
        </div>
      </section>

      <!-- TAB: AUTOMATION (TERMINAL; IT_ADMIN & CTO ONLY) -->
      <section id="tab-terminal" class="tab-panel" style="display: none;">
        <div class="card">
          <div class="section-title" style="align-items:flex-start">
            <div>
              <h2 id="terminal-heading" class="view-title">Terminal &amp; Automation</h2>
              <p id="terminal-sub" class="muted">Policy-governed remote diagnostics, approved repair runbooks, real-time sanitized output, and managed device enrollment.</p>
            </div>
            <div style="display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;">
              <span id="terminal-estop-badge" class="badge badge-resolved">Execution Engine Active</span>
              <button type="button" id="btn-terminal-refresh" class="btn-secondary btn-sm">Refresh Devices &amp; Jobs</button>
              <button type="button" id="btn-terminal-estop" class="btn-danger btn-sm">Emergency Execution Stop</button>
            </div>
          </div>
          <div id="terminal-workspace-root"></div>
        </div>
      </section>

      <!-- TAB: SUPPORT TARGETS & REPORTS -->
      <section id="tab-sla" class="tab-panel" style="display: none;">
        <div class="card">
          <div class="section-title">
            <h2 id="sla-heading" class="view-title">Support Time Targets &amp; Operational Reports</h2>
            <button class="btn-secondary" id="sla-review-btn" type="button">Check Delayed Requests</button>
          </div>
          <div id="sla-status-container" style="margin-top:12px"></div>
          <div id="reports-container" style="margin-top:20px"></div>
        </div>
      </section>

      <!-- TAB: ESCALATIONS / CTO REVIEW -->
      <section id="tab-cto" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="cto-heading" class="view-title">CTO Review — Critical &amp; Escalated Problems <span class="sr-only">CTO Escalation Dashboard</span></h2>
          <p id="cto-sub" class="muted" style="margin:6px 0 16px;">
            High-impact office problems and requests sent to the CTO for executive review.
          </p>
          <div id="cto-executive-summary" style="margin-bottom:1.25rem;"></div>
          <div id="cto-escalation-container"></div>
        </div>
      </section>

      <!-- TAB: AUDIT & SYSTEM STATUS -->
      <section id="tab-audit" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="audit-heading" class="view-title">Activity History &amp; System Status</h2>
          <p id="audit-sub" class="muted" style="margin:6px 0 16px;">Authorized log of support actions and service connections.</p>
          <details class="tech-disclosure" style="margin-bottom:1.25rem;">
            <summary>Service Connection &amp; Adapter Details</summary>
            <div id="connector-health-box" style="margin-top:0.75rem;"></div>
          </details>
          <h3 style="margin-bottom:0.5rem;">Recent Activity History</h3>
          <div id="audit-logs-container" style="margin-top: 0.75rem;"></div>
        </div>
      </section>

      <!-- TAB: PROFILE & SETTINGS -->
      <section id="tab-profile" class="tab-panel" style="display: none;">
        <div class="card" style="max-width: 720px;">
          <h2 id="profile-heading" class="view-title">My Profile &amp; Support Options</h2>
          <p id="profile-sub" class="muted" style="margin:6px 0 20px;">Your office details, language preference, and ways to reach IT Support.</p>
          <div id="profile-details-box"></div>
        </div>
      </section>
      </div>
    </div>
  </main>
  <noscript>AIIT requires JavaScript. Enable JavaScript to sign in and get IT support.</noscript>

  <script src="/assets/i18n.js"></script>
  <script${nonceAttribute}>
    const API_BASE = '${apiBaseUrl}';
    localStorage.removeItem('itsupport_token'); // Remove historical persisted bearer tokens.
    let authToken = '';
    let csrfToken = '';
    let sessionEpoch = 0;
    let currentUser = null;
    let catalogCategories = [];
    let currentTickets = [];
    let selectedTicketId = null;
    let ticketPage = 1;
    let ticketPages = 1;
    let lastSummary = null;
    let lastHealth = null;

    function i18n() {
      return (typeof window !== 'undefined' && window.AIIT_I18N) ? window.AIIT_I18N : null;
    }
    function trText(key, fallback) {
      const mod = i18n();
      return mod ? mod.t(key) : (fallback || key);
    }

    function showFeedback(message, type = 'success') {
      const box = document.getElementById('global-feedback');
      if (!box) return;
      box.innerHTML = '<div class="' + (type === 'error' ? 'alert-error' : 'alert-success') + '" role="' + (type === 'error' ? 'alert' : 'status') + '">' + escapeHtml(message) + '</div>';
      const shown = box.firstElementChild;
      setTimeout(() => { if (shown?.parentElement === box) shown.remove(); }, 7000);
    }

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    async function apiFetch(path, options = {}) {
      const headers = Object.assign({ 'Content-Type': 'application/json', 'Accept-Language': i18n()?.lang || 'en' }, options.headers || {});
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const requestToken = authToken;
      const requestEpoch = sessionEpoch;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let res, data;
      try {
        res = await fetch(API_BASE + path, Object.assign({}, options, { headers, signal: controller.signal }));
        data = await res.json();
      } catch (error) {
        const raw = error.name === 'AbortError'
          ? 'Request timed out. Check the API service and retry.'
          : 'API unavailable or invalid response. Check the API service and retry.';
        const mod = i18n();
        throw new Error(mod ? mod.friendlyError(raw, 0) : raw);
      } finally {
        clearTimeout(timeout);
      }
      if (requestEpoch !== sessionEpoch || requestToken !== authToken) throw new Error('Session changed. Refresh this view.');
      if (res.status === 401 && !path.startsWith('/api/auth/')) {
        sessionEpoch++; authToken = ''; csrfToken = ''; currentUser = null;
        if (typeof resetPrivateViews === 'function') resetPrivateViews();
        document.getElementById('workspace-section').style.display = 'none';
        document.getElementById('login-section').style.display = 'block';
        document.getElementById('user-header-controls').innerHTML = '';
        document.body.classList.remove('authenticated', 'nav-open');
        const mod = i18n();
        throw new Error(mod ? mod.friendlyError('Session expired or invalid', 401) : 'Session expired or invalid. Sign in again.');
      }
      if (!res.ok && !options.acceptError) {
        const rawMsg = (data.error && data.error.message) || ('Request failed with status ' + res.status);
        const mod = i18n();
        throw Object.assign(new Error(mod ? mod.friendlyError(rawMsg, res.status) : rawMsg), { status: res.status });
      }
      return data;
    }

    async function loadHealth() {
      try {
        const health = await apiFetch('/api/health', { acceptError: true });
        if (typeof health.status !== 'string') throw new Error('Invalid health response');
        lastHealth = health;
        const pill = document.getElementById('health-pill');
        if (pill) {
          pill.textContent = health.status === 'DEGRADED'
            ? trText('healthDegraded', 'Support Partially Available')
            : trText('healthReady', 'Support System Online');
          pill.className = 'badge ' + (health.status === 'DEGRADED' ? 'badge-it' : 'badge-resolved');
        }
        const healthBox = document.getElementById('connector-health-box');
        if (healthBox) {
          healthBox.innerHTML = '<pre style="background:#24232a;color:#f4f1fa;padding:0.85rem;border-radius:8px;overflow:auto;font-size:0.8rem;">' +
            escapeHtml(JSON.stringify({ status: health.status, components: health.components }, null, 2)) + '</pre>';
        }
      } catch (e) {
        const pill = document.getElementById('health-pill');
        if (pill) {
          pill.textContent = trText('healthDown', 'Support Connection Issue — Try Again');
          pill.className = 'badge badge-it';
        }
      }
    }

    async function initAuth() {
      const developmentButton = document.getElementById('login-submit-btn');
      developmentButton.disabled = true;
      void loadHealth();
      const config = await apiFetch('/api/auth/config').catch(() => null);
      const development = config?.mode === 'development';
      const enterpriseButton = document.getElementById('enterprise-login-btn');
      const devIdentityGroup = document.getElementById('dev-identity-group');
      const devEmailGroup = document.getElementById('dev-email-group');
      enterpriseButton.style.display = config?.mode === 'enterprise' && config.ready ? 'inline-flex' : 'none';
      developmentButton.style.display = development ? 'inline-flex' : 'none';
      if (devIdentityGroup) devIdentityGroup.style.display = development ? 'block' : 'none';
      if (devEmailGroup) devEmailGroup.style.display = development ? 'block' : 'none';
      if (development) {
        await loadLoginIdentities();
      } else {
        document.getElementById('login-identity-select').style.display = 'none';
        document.getElementById('login-email-input').style.display = 'none';
        document.getElementById('auth-mode-notice').textContent = config?.mode === 'enterprise'
          ? (config.ready ? trText('enterpriseNoticeReady', 'Enterprise sign-in is active. Sign in with your office email and password.') : 'Enterprise sign-in is configured, but not ready right now.')
          : trText('signInUnavailable', 'Sign-in is temporarily unavailable. Please wait a moment and click "Retry health" to try again.');
      }
      const existing = await apiFetch('/api/auth/me', { acceptError: true }).catch(() => null);
      if (existing?.error?.code === 'WORKSTATION_IDENTITY_DENIED' && window.blockWorkstationIdentity) {
        window.blockWorkstationIdentity();
        return;
      }
      if (existing?.user) {
        csrfToken = existing.csrfToken || '';
        currentUser = existing.user;
        await renderAuthenticatedWorkspace();
      } else {
        document.getElementById('workspace-section').style.display = 'none';
        document.getElementById('login-section').style.display = 'block';
        document.body.classList.remove('authenticated', 'nav-open');
        if (development) developmentButton.disabled = false;
      }
    }

    async function loadLoginIdentities() {
      const select = document.getElementById('login-identity-select');
      const email = document.getElementById('login-email-input');
      select.style.display = '';
      email.style.display = '';
      const data = await apiFetch('/api/auth/identities');
      const previousEmail = email.value.trim();
      select.innerHTML = data.identities.map(u =>
        '<option value="' + escapeHtml(u.email) + '">' + escapeHtml(u.displayName) + ' (' + escapeHtml(u.roleName) + ' - ' + escapeHtml(u.sbuCode) + ')</option>'
      ).join('');
      if (previousEmail && data.identities.some(u => u.email === previousEmail)) select.value = previousEmail;
      syncLoginIdentity();
      document.getElementById('auth-mode-notice').textContent = trText('devNoticeReady', 'Test mode is active. Choose a test account or enter an email address to sign in.');
    }

    document.getElementById('retry-health').onclick = () => {
      if (currentUser) loadHealth();
      else { initAuth().catch(err => showFeedback(err.message, 'error')); }
    };

    document.getElementById('login-identity-select').onchange = (e) => {
      document.getElementById('login-email-input').value = e.target.value;
    };
    // The email box decides who signs in, so the test-account list always shows that same account,
    // or no account when the email is not one of them (for example a browser-filled address).
    function syncLoginIdentity() {
      const select = document.getElementById('login-identity-select');
      const email = document.getElementById('login-email-input').value.trim().toLowerCase();
      if (!email) {
        // An empty box signs in the account shown in the list, so the list must show one.
        if (select.selectedIndex < 0 && select.options?.length) select.selectedIndex = 0;
        return;
      }
      const match = Array.from(select.options || []).find(option => option.value.toLowerCase() === email);
      select.selectedIndex = match ? match.index : -1;
    }
    document.getElementById('login-email-input').oninput = syncLoginIdentity;
    document.getElementById('login-email-input').onchange = syncLoginIdentity;
    document.getElementById('login-submit-btn').onclick = async () => {
      const button = document.getElementById('login-submit-btn');
      button.disabled = true;
      const email = document.getElementById('login-email-input').value.trim() ||
        document.getElementById('login-identity-select').value;
      try {
        const res = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email })
        });
        authToken = ''; csrfToken = res.csrfToken || ''; sessionEpoch++;
        currentUser = res.user;
        showFeedback((i18n()?.lang === 'bn' ? 'স্বাগতম, ' : 'Welcome, ') + currentUser.displayName + '!');
        await renderAuthenticatedWorkspace();
      } catch (err) {
        showFeedback(err.message, 'error');
      } finally { button.disabled = false; }
    };

    async function renderAuthenticatedWorkspace() {
      if (!currentUser.preferredLanguage && i18n()?.lang === 'bn' && typeof saveNotificationLanguage === 'function') {
        saveNotificationLanguage('bn');
      }
      document.getElementById('login-section').style.display = 'none';
      document.getElementById('workspace-section').style.display = 'none';

      // Role-specific navigation is arranged by ui.js. Backend authorization stays authoritative;
      // staff-only views are additionally hidden for other roles here.
      const isAdminOrCto = currentUser.roleName === 'IT_ADMIN' || currentUser.roleName === 'CTO';
      for (const id of ['tab-btn-approvals', 'tab-btn-terminal', 'tab-btn-sla', 'tab-btn-cto', 'tab-btn-audit']) {
        document.getElementById(id).hidden = !isAdminOrCto;
      }
      if (window.aiitShell) window.aiitShell.arrange(currentUser);

      const catRes = await apiFetch('/api/catalog');
      catalogCategories = catRes.categories;
      if (typeof populateCategorySelects === 'function') populateCategorySelects();
      else {
        document.getElementById('ticket-category').innerHTML = catalogCategories.map(c =>
          '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>'
        ).join('');
      }

      if (typeof applyTranslationsAndRoleChrome === 'function') applyTranslationsAndRoleChrome();

      await refreshAllData();
      if (typeof setupWorkspace === 'function') setupWorkspace();
      switchTab('dashboard');
      document.getElementById('workspace-section').style.display = 'block';
      document.body.classList.add('authenticated');
    }

    async function refreshAllData() {
      const isItAdmin = currentUser?.roleName === 'IT_ADMIN';
      const isAdminOrCto = currentUser?.roleName === 'IT_ADMIN' || currentUser?.roleName === 'CTO';
      const assignmentFilter = document.getElementById('filter-assigned-to-me');
      document.getElementById('assigned-to-me-filter').hidden = !isItAdmin;
      if (!isItAdmin) assignmentFilter.checked = false;

      const [summary, ticketsRes] = await Promise.all([
        apiFetch('/api/analytics/summary'),
        apiFetch('/api/tickets?status=' + encodeURIComponent(document.getElementById('filter-status').value) +
          '&search=' + encodeURIComponent(document.getElementById('filter-search').value) +
          '&severity=' + encodeURIComponent(document.getElementById('filter-severity').value) +
          '&page=' + ticketPage +
          (assignmentFilter.checked ? '&assignedToMe=true' : ''))
      ]);
      lastSummary = summary;

      const metricsBox = document.getElementById('metrics-container');
      if (isAdminOrCto) {
        const isBn = i18n()?.lang === 'bn';
        metricsBox.innerHTML =
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'মোট সাপোর্ট অনুরোধ' : 'All requests') + '</div><div class="metric-value" data-testid="metric-total">' + summary.totalAccessibleTickets + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'ব্যবহারকারীর নিশ্চিতকরণের অপেক্ষায়' : 'Waiting for the employee to confirm') + '</div><div class="metric-value">' + summary.aiResolvedPendingConfirmation + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'আইটি সাপোর্ট পরিচালনা করছে' : 'With IT support') + '</div><div class="metric-value">' + summary.assignedToIT + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সিটিও পর্যালোচনায়' : 'Sent to the CTO') + '</div><div class="metric-value" style="color:var(--critical);">' + summary.escalatedToCTO + '</div></div>';
      } else {
        const isBn = i18n()?.lang === 'bn';
        const closedCount = summary.byStatus?.CLOSED || 0;
        const activeCount = Math.max(0, summary.totalAccessibleTickets - closedCount - summary.aiResolvedPendingConfirmation);
        metricsBox.innerHTML =
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'আমার মোট অনুরোধ' : 'My Total Requests') + '</div><div class="metric-value" data-testid="metric-total">' + summary.totalAccessibleTickets + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'আপনার মতামত প্রয়োজন' : 'Needs Your Reply') + '</div><div class="metric-value">' + summary.aiResolvedPendingConfirmation + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'বর্তমানে কাজ চলছে' : 'Being Handled Now') + '</div><div class="metric-value">' + activeCount + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সমাধান সম্পন্ন' : 'Completed Requests') + '</div><div class="metric-value">' + closedCount + '</div></div>';
      }

      ticketPages = ticketsRes.pagination.totalPages;
      document.getElementById('page-label').textContent = 'Page ' + ticketPage + ' of ' + ticketPages;
      document.getElementById('previous-page').disabled = ticketPage <= 1;
      document.getElementById('next-page').disabled = ticketPage >= ticketPages;
      currentTickets = ticketsRes.items;
      if (typeof renderOverview === 'function') renderOverview(summary);
      document.getElementById('ticket-count-label').textContent = String(ticketsRes.pagination.total);
      renderTicketList();

      if (selectedTicketId) {
        await inspectTicket(selectedTicketId).catch(() => {});
      } else if (currentTickets.length > 0) {
        await inspectTicket(currentTickets[0].id).catch(() => {});
      }

      renderCtoDashboard().catch(error => showFeedback(error.message, 'error'));
    }

    function renderTicketList() {
      const container = document.getElementById('ticket-list-container');
      if (currentTickets.length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted);padding:1rem 0;">' + escapeHtml(trText('noRequestsMatch', 'No support requests match your current filter.')) + '</p>';
        return;
      }
      const mod = i18n();
      const isAdminOrCto = currentUser && ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
      container.innerHTML = currentTickets.map(t => {
        const st = mod ? mod.statusInfo(t.status) : { icon: '●', badge: 'badge-status', label: t.status };
        const sevLabel = mod ? mod.t('sev_' + t.severity) : t.severity;
        const waitText = mod ? mod.formatWaitingTime(t.createdAt) : '';
        return '<div role="button" tabindex="0" class="ticket-row ' + (t.id === selectedTicketId ? 'selected' : '') + '" data-ticket-id="' + escapeHtml(t.id) + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:0.35rem;flex-wrap:wrap;">' +
            '<strong>' + escapeHtml(t.ticketNumber) + '</strong>' +
            '<span class="badge ' + st.badge + '">' + escapeHtml(st.icon + ' ' + st.label) + '</span>' +
          '</div>' +
          '<div style="font-weight:600;font-size:0.95rem;">' + escapeHtml(t.title) + '</div>' +
          '<div style="font-size:0.82rem;color:var(--text-muted);margin-top:0.3rem;">' +
            (isAdminOrCto
              ? escapeHtml(t.requesterName) + ' • ' + escapeHtml(t.sbuCode) + ' • ' + escapeHtml(sevLabel) + (waitText ? ' • ' + escapeHtml(waitText) : '')
              : escapeHtml(t.categoryName || '') + ' • ' + escapeHtml(sevLabel) + (waitText ? ' • ' + escapeHtml(waitText) : '')) +
          '</div>' +
        '</div>';
      }).join('');

      container.querySelectorAll('.ticket-row').forEach(el => {
        el.onclick = () => inspectTicket(el.getAttribute('data-ticket-id')).catch(error => showFeedback(error.message, 'error'));
        el.onkeydown = e => { if(e.key === 'Enter' || e.key === ' ') {e.preventDefault();el.click();} };
      });
    }

    async function inspectTicket(ticketId) {
      const box = document.getElementById('ticket-detail-container');
      if (selectedTicketId !== ticketId) {
        box.textContent = i18n()?.lang === 'bn' ? 'অনুরোধের তথ্য লোড হচ্ছে…' : 'Loading request details…';
      }
      selectedTicketId = ticketId;
      renderTicketList();
      const detail = await apiFetch('/api/tickets/' + encodeURIComponent(ticketId)).catch(error => {
        if (selectedTicketId === ticketId) {
          box.textContent = i18n()?.lang === 'bn'
            ? 'অনুরোধটি লোড করা যায়নি। পুনরায় চেষ্টা করতে আবার নির্বাচন করুন।'
            : 'Unable to load ticket. Select it again to retry.';
          throw error;
        }
      });
      if (!detail || selectedTicketId !== ticketId) return;
      if (typeof renderRichTicketDetail === 'function') {
        renderRichTicketDetail(detail);
        return;
      }
    }

    async function renderCtoDashboard() {
      const ctoBox = document.getElementById('cto-escalation-container');
      if (!ctoBox) return;
      if (!currentUser || !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) return;
      if (typeof renderRichCtoDashboard === 'function') {
        await renderRichCtoDashboard();
        return;
      }
    }

    document.getElementById('create-ticket-form').onsubmit = async (e) => {
      e.preventDefault();
      const submitButton = document.getElementById('submit-ticket-btn');
      if (submitButton.disabled || !e.currentTarget.reportValidity()) return;
      submitButton.disabled = true;
      const origLabel = submitButton.textContent;
      submitButton.textContent = trText('submittingBtn', 'Sending your request…');
      try {
        const res = await apiFetch('/api/tickets', {
          method: 'POST',
          body: JSON.stringify({
            serviceCategoryId: document.getElementById('ticket-category').value,
            title: document.getElementById('ticket-title').value,
            severity: document.getElementById('ticket-severity').value,
            description: document.getElementById('ticket-description').value,
            customFormPayload: collectServiceFields('ticket'),
          })
        });
        document.getElementById('ticket-title').value = '';
        document.getElementById('ticket-description').value = '';
        renderServiceFields('ticket');
        selectedTicketId = res.ticket.id;
        document.getElementById('ticket-detail-container').textContent = 'Loading request details…';
        const stInfo = i18n() ? i18n().statusInfo(res.ticket.status).label : res.ticket.status;
        showFeedback((i18n()?.lang === 'bn' ? 'আপনার অনুরোধ জমা হয়েছে (' + res.ticket.ticketNumber + ') — বর্তমান অবস্থা: ' : 'Request submitted (' + res.ticket.ticketNumber + ') — ') + stInfo);
        switchTab('tickets');
        await refreshAllData();
      } catch (err) {
        showFeedback(err.message, 'error');
      } finally {
        submitButton.disabled = false;
        submitButton.textContent = origLabel;
      }
    };

    document.getElementById('filter-assigned-to-me').onchange = () => {
      ticketPage = 1;
      refreshAllData().catch(error => showFeedback(error.message, 'error'));
    };
    document.getElementById('refresh-tickets-btn').onclick = () => { ticketPage = 1; refreshAllData().catch(error => showFeedback(error.message, 'error')); };

    async function loadSlaAndReportTab() {
      if (typeof renderRichSlaAndReports === 'function') {
        await renderRichSlaAndReports();
      }
    }

    async function loadAssetsTab() {
      if (typeof renderRichAssetsTab === 'function') {
        await renderRichAssetsTab();
      }
    }

    async function loadKbTab() {
      const lang = i18n()?.lang || 'en';
      const term = document.getElementById('kb-search').value;
      const data = await apiFetch('/api/kb?' + new URLSearchParams({ lang, q: term }));
      if ((i18n()?.lang || 'en') !== lang || document.getElementById('kb-search').value !== term) return;
      document.getElementById('kb-container').innerHTML = data.items.map(k =>
        '<div style="border-bottom:1px solid var(--border);padding:1rem 0;">' +
          '<h3 style="font-size:1.02rem;margin-bottom:0.35rem;">' + escapeHtml(k.title) + '</h3>' +
          '<p style="white-space:pre-wrap;color:var(--text-main);font-size:0.92rem;">' + escapeHtml(k.content) + '</p>' +
        '</div>'
      ).join('') || '<p class="empty-state">' + escapeHtml(trText('kbEmpty', 'No help guides matched your search.')) + '</p>';
    }

    async function loadApprovalsTab() {
      if (typeof renderRichApprovalsTab === 'function') {
        await renderRichApprovalsTab();
      }
    }

    async function loadAuditTab() {
      await loadHealth();
      const data = await apiFetch('/api/audit-logs');
      const isBn = i18n()?.lang === 'bn';
      document.getElementById('audit-logs-container').innerHTML = '<table><thead><tr><th>' + (isBn ? 'সময়' : 'Time') + '</th><th>' + (isBn ? 'ব্যক্তি / সিস্টেম' : 'Person / System') + '</th><th>' + (isBn ? 'ভূমিকা' : 'Role') + '</th><th>' + (isBn ? 'কাজ' : 'Activity') + '</th><th>' + (isBn ? 'বিষয়' : 'Item') + '</th></tr></thead><tbody>' +
        data.items.slice(0, 30).map(l =>
          '<tr>' +
            '<td>' + new Date(l.createdAt).toLocaleTimeString() + '</td>' +
            '<td>' + escapeHtml(l.actorEmail || 'Automated System') + '</td>' +
            '<td>' + escapeHtml(l.actorRole || '-') + '</td>' +
            '<td><strong>' + escapeHtml(l.action) + '</strong></td>' +
            '<td>' + escapeHtml(l.resource) + '</td>' +
          '</tr>'
        ).join('') + '</tbody></table>';
    }

    async function loadPanel(loader, targetId) {
      const box = document.getElementById(targetId);
      box.innerHTML = '<p class="loading-note" role="status">' + (i18n()?.lang === 'bn' ? 'লোড হচ্ছে…' : 'Loading…') + '</p>';
      try { await loader(); } catch(error) {
        const retryLabel = i18n()?.lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Try again';
        box.innerHTML = '<div class="alert-error" role="alert">' + escapeHtml(error.message) + '</div><button class="btn-secondary" type="button">' + retryLabel + '</button>';
        box.querySelector('button').onclick = () => loadPanel(loader, targetId);
      }
    }

    function switchTab(tabName) {
      document.body.classList.remove('nav-open');
      document.getElementById('app-menu').setAttribute('aria-expanded', 'false');
      if (typeof onWorkspaceTab === 'function') onWorkspaceTab(tabName);
      document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.style.display = p.id === 'tab-' + tabName ? 'block' : 'none';
      });
      if (tabName === 'assets') loadPanel(loadAssetsTab, 'assets-container');
      if (tabName === 'kb') loadPanel(loadKbTab, 'kb-container');
      if (tabName === 'approvals') loadPanel(loadApprovalsTab, 'approvals-container');
      if (tabName === 'terminal' && window.aiitTerminal) window.aiitTerminal.open();
      if (tabName === 'sla') loadPanel(loadSlaAndReportTab, 'sla-status-container');
      if (tabName === 'cto') renderCtoDashboard().catch(error => showFeedback(error.message, 'error'));
      if (tabName === 'audit') loadPanel(loadAuditTab, 'audit-logs-container');
      if (tabName === 'profile' && typeof renderProfileTab === 'function') renderProfileTab();
    }

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.onclick = () => switchTab(btn.getAttribute('data-tab'));
    });

    initAuth().catch(error => showFeedback(error.message, 'error'));
  </script>
  <script src="/assets/portal.js"></script>
  <script src="/assets/assistant.js"></script>
  <script src="/assets/terminal.js"></script>
  <script src="/assets/ui.js"></script>${embedParent ? '\n  <script src="/assets/workstation-embed.js"></script>' : ''}
</body>
</html>`;
}

// Optional, explicitly configured embedding of the EMPLOYEE support view inside the SOCC
// virtual workstation. Only an exact loopback http(s) origin is accepted; anything else
// disables the embed route. All other pages keep frame-ancestors 'none' and X-Frame-Options DENY.
export function workstationEmbedOrigin(value = process.env.AIIT_WORKSTATION_EMBED_ORIGIN): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!loopback || !['http:', 'https:'].includes(url.protocol) || url.origin !== value || url.username || url.password) return undefined;
    return url.origin;
  } catch { return undefined; }
}

function htmlSecurityHeaders(nonce?: string, frameAncestor?: string, connectSource = "'self'") {
  const nonceSource = nonce ? ` 'nonce-${nonce}'` : '';
  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': [
      "default-src 'none'", "base-uri 'none'", `frame-ancestors ${frameAncestor ?? "'none'"}`, "object-src 'none'",
      "form-action 'self'", `connect-src ${connectSource}`, "img-src 'self' data:",
      "script-src 'self'" + nonceSource, "style-src 'self'" + nonceSource, "style-src-attr 'unsafe-inline'",
    ].join('; '),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  // X-Frame-Options cannot name an allowed origin; CSP frame-ancestors is authoritative when embedding.
  if (frameAncestor) delete headers['X-Frame-Options'];
  return headers;
}

export function createWebServer(apiTargetUrl = API_URL, synthetic = false): http.Server {
  const target = new URL(apiTargetUrl);
  const upstream = authenticatedForwarders(process.env.WEB_TRUSTED_PROXY_IPS, process.env.WEB_PROXY_TOKEN);
  const apiProxyToken = validateProxyToken(process.env.WEB_API_PROXY_TOKEN);
  const production = process.env.NODE_ENV === 'production';
  if (production) {
    if (process.env.AIIT_PRODUCTION_PROFILE !== 'single-host-v1') throw new Error('PRODUCTION_WEB_PROFILE_REQUIRED');
    const origin = configuredOrigin(process.env.APP_PUBLIC_URL);
    if (!origin?.startsWith('https://') || !isLoopbackDestination(new URL(origin)) || !upstream.enabled) throw new Error('PRODUCTION_REQUIRES_HTTPS_INGRESS');
  }
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Unsupported API proxy protocol');
  if (!isLoopbackDestination(target) || target.pathname !== '/' || target.search || target.hash) {
    throw new Error('WEB_API_DESTINATION_DENIED');
  }

  if (production && (!apiProxyToken || process.env.WEB_TRUSTED_PROXY_IPS !== '127.0.0.1' ||
    apiProxyToken === process.env.WEB_PROXY_TOKEN)) throw new Error('PRODUCTION_WEB_PROXY_CONFIG_INVALID');

  const launchEpoch = randomBytes(32);
  const consumedLaunches = new Map<string, number>();
  return http.createServer((req, res) => {
    if (production && !upstream.authenticated(req.socket.remoteAddress, req.headers)) {
      res.writeHead(403).end();
      return;
    }
    const url = req.url || '/';

    const assets: Record<string, [string, string]> = {
      '/assets/design.css': ['design.css', 'text/css'],
      '/assets/app.css': ['app.css', 'text/css'],
      '/assets/ui.js': ['ui.js', 'text/javascript'],
      '/assets/public.js': ['public.js', 'text/javascript'],
      '/assets/i18n.js': ['i18n.js', 'text/javascript'],
      '/assets/assistant.js': ['assistant.js', 'text/javascript'],
      '/assets/terminal.js': ['terminal.js', 'text/javascript'],
      '/assets/portal.js': ['portal.js', 'text/javascript'],
      '/assets/enrollment.js': ['enrollment.js', 'text/javascript'],
      '/assets/workstation-embed.js': ['workstation-embed.js', 'text/javascript'],
      '/assets/workstation-embed.css': ['workstation-embed.css', 'text/css'],
      '/assets/grain.svg': ['grain.svg', 'image/svg+xml'],
      '/assets/atmosphere.svg': ['atmosphere.svg', 'image/svg+xml'],
    };
    const requestUrl = new URL(url, 'http://localhost');
    const pathname = requestUrl.pathname;
    if (assets[pathname]) {
      const [file, type] = assets[pathname];
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(fs.readFileSync(new URL('../public/' + file, import.meta.url)));
      return;
    }
    if (pathname === '/secure-enrollment' && req.method === 'GET') {
      res.writeHead(200, {...htmlSecurityHeaders(),'Cache-Control':'no-store'});
      res.end(fs.readFileSync(new URL('../public/enrollment.html', import.meta.url)));
      return;
    }
    if (pathname === '/') {
      res.writeHead(200, htmlSecurityHeaders());
      res.end(getLandingHtml(requestUrl.searchParams.get('lang') === 'bn' ? 'bn' : 'en'));
      return;
    }
    if (pathname === '/app/workstation' || pathname === '/internal/workstation-launch') {
      const embedParent = workstationEmbedOrigin();
      const audience = workstationEmbedOrigin(process.env.APP_PUBLIC_URL);
      const key = workstationKey();
      if (!embedParent || !audience || !key || req.headers.host !== new URL(audience).host ||
          new URL(embedParent).hostname !== new URL(audience).hostname ||
          new URL(embedParent).protocol !== new URL(audience).protocol || embedParent === audience) {
        res.writeHead(404, htmlSecurityHeaders());
        res.end('Workstation support is unavailable.');
        return;
      }
      const launchKey = createHmac('sha256', key).update(launchEpoch).digest();
      if (pathname === '/internal/workstation-launch') {
        const supplied = req.headers.authorization;
        const expected = 'Bearer ' + key.toString('hex');
        if (req.method !== 'POST' || req.headers.origin || typeof supplied !== 'string' ||
            Buffer.byteLength(supplied) !== expected.length ||
            !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
          res.writeHead(403, { 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ launch: issueWorkstationContext(launchKey, 'launch', audience, 30) }));
        return;
      }
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' });
        res.end();
        return;
      }
      const launch = requestUrl.searchParams.get('launch');
      if (launch !== null) {
        const claims = verifyWorkstationContext(launchKey, 'launch', audience, launch);
        for (const [nonce, expires] of consumedLaunches) if (expires <= Date.now()) consumedLaunches.delete(nonce);
        if (!claims || consumedLaunches.has(claims.nonce) || consumedLaunches.size >= 4096) {
          res.writeHead(403, { ...htmlSecurityHeaders(), 'Cache-Control': 'no-store' });
          res.end('Workstation launch was denied.');
          return;
        }
        consumedLaunches.set(claims.nonce, claims.expires);
        const context = issueWorkstationContext(key, 'session', audience, 3600);
        res.writeHead(303, { ...htmlSecurityHeaders(undefined, embedParent), 'Cache-Control': 'no-store',
          Location: '/app/workstation',
          'Set-Cookie': `${workstationCookie}=${context}; HttpOnly; SameSite=Strict; Path=/api/workstation/; Max-Age=3600${audience.startsWith('https:') ? '; Secure' : ''}`,
        });
        res.end();
        return;
      }
      const embedNonce = randomBytes(18).toString('base64');
      res.writeHead(200, { ...htmlSecurityHeaders(embedNonce, embedParent, audience + '/api/workstation/'), 'Cache-Control': 'no-store' });
      res.end(getPortalHtml('/api/workstation', embedNonce, synthetic && process.env.NODE_ENV === 'test', embedParent));
      return;
    }
    if (!pathname.startsWith('/api/') && pathname !== '/app') {
      res.writeHead(404, htmlSecurityHeaders());
      res.end('<h1>Page not found</h1><a href="/">Return to AIIT</a>');
      return;
    }
    // Proxy /api/* requests to the backend API server
    if (url.startsWith('/api/')) {
      let client: string;
      try { client = upstream.resolve(req.socket.remoteAddress, req.headers); }
      catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'INVALID_INGRESS' } }));
        return;
      }
      const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate',
        'te', 'trailer', 'transfer-encoding', 'upgrade', ...((req.headers.connection ?? '').toLowerCase().split(',').map(name => name.trim()))]);
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) =>
        !hopHeaders.has(name) && name !== proxyTokenHeader && name !== 'forwarded' && !name.startsWith('x-forwarded-') && name !== 'x-real-ip'));
      headers['x-forwarded-for'] = client;
      if (apiProxyToken) headers[proxyTokenHeader] = apiProxyToken;
      const proxyReq = (target.protocol === 'https:' ? https : http).request(
        {
          hostname: target.hostname === '[::1]' ? '::1' : target.hostname,
          port: target.port,
          path: url,
          method: req.method,
          agent: false,
          headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          if (String(proxyRes.headers['content-type'] || '').includes('text/event-stream')) {
            res.flushHeaders?.();
          }
          proxyRes.pipe(res, { end: true });
        }
      );
      const isStream = pathname.endsWith('/stream');
      proxyReq.setTimeout(isStream ? 35000 : 10000, () => proxyReq.destroy(new Error('Backend request timed out')));
      proxyReq.on('error', () => {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'Backend API is unavailable.' } }));
      });
      req.pipe(proxyReq, { end: true });
      return;
    }

    const nonce = randomBytes(18).toString('base64');
    res.writeHead(200, { ...htmlSecurityHeaders(nonce), 'Cache-Control': 'no-store' });
    res.end(getPortalHtml('', nonce, synthetic && process.env.NODE_ENV === 'test'));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createWebServer();
  const stop = () => server.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  server.listen(WEB_PORT, '127.0.0.1', () => {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'INFO',
        service: 'it-support-web',
        event: 'WEB_SERVER_LISTENING',
        url: `http://localhost:${WEB_PORT}`,
      })
    );
  });
}
