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
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { authenticatedForwarders, configuredOrigin, proxyTokenHeader, validateProxyToken } from '../../../packages/shared/src/ingress.ts';
import { issueWorkstationContext, verifyWorkstationContext, workstationCookie, workstationKey } from '../../../packages/shared/src/workstation-context.ts';
import { aiitMark, getLandingHtml } from './landing.ts';

const WEB_PORT = Number(process.env.WEB_PORT || 3000);
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:4000';

export function getPortalHtml(apiBaseUrl = '', nonce?: string, synthetic = false, embedParent?: string): string {
  const nonceAttribute = nonce ? ` nonce="${nonce}"` : '';
  const embedAttributes = embedParent ? ` data-embed="workstation" data-embed-parent="${embedParent}"` : '';
  return `<!DOCTYPE html>
<html lang="en"${embedAttributes}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark" />
  <meta name="theme-color" content="#090a0d" />
  <title>AIIT — Office IT Help &amp; Support</title>
  <style${nonceAttribute}>
    .device-launch #login-section { display: none; }
    :root {
      --bg-primary: #090a0d;
      --bg-card: #111318;
      --bg-elevated: #171a22;
      --border: rgba(255, 255, 255, 0.12);
      --text-main: #f8f8f6;
      --text-muted: #8e909b;
      --accent: #5b3fe0;
      --accent-hover: #6d52f0;
      --success: #14b8a6;
      --warning: #f59e0b;
      --danger: #f43f5e;
      --critical: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: var(--bg-primary);
      color: var(--text-main);
      line-height: 1.6;
      min-height: 100vh;
    }
    header {
      background: var(--bg-card);
      border-bottom: 1px solid var(--border);
      padding: 0.85rem 1.5rem;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 1rem;
    }
    .brand { display: flex; align-items: center; gap: 0.75rem; }
    .brand-badge {
      background: linear-gradient(135deg, #5d3ec9, #462ba6);
      color: #fff;
      font-weight: 800;
      padding: 0.4rem 0.65rem;
      border-radius: 8px;
      font-size: 0.9rem;
      letter-spacing: 0.04em;
    }
    .container { max-width: 1360px; margin: 0 auto; padding: 1.5rem; }
    .banner-mock {
      background: #eeeaf6;
      border: 1px solid #d9d0ec;
      color: #463566;
      padding: 0.6rem 1rem;
      border-radius: 8px;
      font-size: 0.86rem;
      margin-bottom: 1.15rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .grid-metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 1rem;
      margin-bottom: 1.5rem;
    }
    .metric-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 1rem 1.25rem;
    }
    .metric-label { font-size: 0.82rem; color: var(--text-muted); font-weight: 600; }
    .metric-value { font-size: 1.85rem; font-weight: 700; margin-top: 0.25rem; }
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
      border-bottom: 1px solid var(--border);
      padding-bottom: 0.75rem;
    }
    button {
      cursor: pointer;
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      border-radius: 7px;
      border: 1px solid transparent;
      padding: 0.5rem 0.95rem;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .btn-primary { background: var(--accent); color: #fff; }
    .btn-primary:hover { background: var(--accent-hover); }
    .btn-secondary { background: #fff; color: var(--text-main); border-color: var(--border); }
    .btn-secondary:hover { background: var(--bg-elevated); }
    .btn-success { background: #1f6853; color: #fff; }
    .btn-danger { background: #9e2f3e; color: #fff; }
    .btn-warning { background: #7d5008; color: #fff; }
    .tab-btn { background: transparent; color: var(--text-muted); border: 1px solid transparent; }
    .tab-btn.active { background: var(--bg-elevated); color: var(--accent-hover); border-color: var(--accent); }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 1.25rem;
      margin-bottom: 1.25rem;
    }
    .card h2 { font-size: 1.2rem; margin-bottom: 0.75rem; }
    .form-group { margin-bottom: 1rem; }
    label { display: block; font-size: 0.88rem; font-weight: 600; margin-bottom: 0.35rem; color: var(--text-main); }
    input, select, textarea {
      width: 100%;
      background: #fff;
      border: 1px solid #b8b9c4;
      color: var(--text-main);
      padding: 0.6rem 0.75rem;
      border-radius: 7px;
      font-size: 0.92rem;
    }
    textarea { min-height: 96px; resize: vertical; }
    .badge {
      display: inline-block;
      padding: 0.22rem 0.6rem;
      font-size: 0.76rem;
      font-weight: 600;
      border-radius: 999px;
    }
    .badge-status { background: #ece7fa; color: #4e2f8e; }
    .badge-resolved { background: #dff0e8; color: #1d5c45; }
    .badge-cto { background: #f7e5ee; color: #7e224c; }
    .badge-it { background: #f8eedb; color: #734b10; }
    .layout-split {
      display: grid;
      grid-template-columns: 1fr 1.2fr;
      gap: 1.25rem;
    }
    @media (max-width: 960px) { .layout-split { grid-template-columns: 1fr; } }
    .ticket-row {
      padding: 0.9rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 0.65rem;
      background: #fff;
      cursor: pointer;
    }
    .ticket-row:hover, .ticket-row.selected { border-color: var(--accent); background: #f6f3fd; }
    .ai-box {
      background: #f2eefb;
      border-left: 4px solid var(--accent);
      padding: 1rem;
      border-radius: 8px;
      margin: 0.85rem 0;
      font-size: 0.92rem;
      white-space: pre-wrap;
    }
    .timeline-item {
      border-left: 2px solid #dcd6ec;
      padding-left: 0.85rem;
      margin-bottom: 0.7rem;
      font-size: 0.86rem;
    }
    .alert-error {
      background: #fbe9eb;
      border: 1px solid #ebbec5;
      color: #7e2531;
      padding: 0.8rem 1rem;
      border-radius: 8px;
      margin-bottom: 1rem;
    }
    .alert-success {
      background: #e6f3ec;
      border: 1px solid #bdddc9;
      color: #1f5c43;
      padding: 0.8rem 1rem;
      border-radius: 8px;
      margin-bottom: 1rem;
    }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { text-align: left; padding: 0.7rem; border-bottom: 1px solid var(--border); }
    th { color: var(--text-muted); font-weight: 600; }
  </style>
  <link rel="stylesheet" href="/assets/design.css" />${embedParent ? '\n  <link rel="stylesheet" href="/assets/workstation-embed.css" />' : ''}
  <script src="/assets/device-launch.js"></script>
  <script src="/assets/vendor/gsap.min.js" defer></script>
  <script src="/assets/motion.js"></script>
</head>
<body class="app-page">
  <a class="skip-link" id="skip-link-el" href="#workspace-section">Skip to main content</a>
  <header role="banner">
    <div class="brand">
      <button class="app-menu" id="app-menu" aria-label="Toggle workspace navigation" aria-expanded="false" aria-controls="workspace-navigation">☰ Menu</button>
      <a href="/" class="brand-home" aria-label="AIIT home">${aiitMark}<span class="brand-badge">AIIT</span></a>
      <div>
        <h1 id="app-header-title" style="font-size: 1.05rem; font-weight: 700;">AIIT — Office IT Help &amp; Support</h1>
        <p id="app-header-subtitle" style="font-size: 0.8rem; color: var(--text-muted);">Simple IT help when something stops working.</p>
      </div>
    </div>
    <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
      <label class="lang-switcher" for="lang-select">
        <span id="lang-select-label">Language:</span>
        <select id="lang-select" aria-label="Choose language">
          <option value="en">English</option>
          <option value="bn">বাংলা</option>
        </select>
      </label>
      <div id="connection-status" data-state="checking" role="status">
        <span id="health-pill" class="sr-only">Checking connection…</span>
      </div>
      <div id="user-header-controls" style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;"></div>
    </div>
  </header>

  <main class="container" role="main">
    ${synthetic ? '<p class="banner-mock" id="synthetic-env-banner"><strong>SYNTHETIC ENVIRONMENT — FICTIONAL DATA</strong></p>' : ''}
    <div id="connection-notice" class="connection-notice" hidden>
      <span id="connection-message" role="status"></span>
      <button class="btn-secondary" id="retry-health" type="button">Try again</button>
    </div>
    <span id="support-safety-banner" class="sr-only">Office IT Support Assistant</span>

    <div id="global-feedback" aria-live="polite"></div>
    <p id="pending-approval-notice" class="banner-mock" role="status" hidden>This computer is waiting for approval by your CTO. You can already use Ask AIIT, see this computer's health and open help requests.</p>

    <!-- SIGN-IN VIEW -->
    <section id="login-section" class="card" style="max-width: 560px; margin: 2rem auto;">
      <div class="login-index" aria-hidden="true">${aiitMark}<span class="micro">AIIT / Workspace</span></div>
      <svg class="login-art" viewBox="0 0 320 146" aria-hidden="true"><use href="/assets/support-graphics.svg#signin"/></svg>
      <h2 id="login-heading">Sign in to get IT help</h2>
      <p id="auth-mode-notice" style="color: var(--text-muted); font-size: 0.92rem; margin-bottom: 1.1rem;">
        Checking sign-in options…
      </p>
      <div class="form-group" id="dev-identity-group">
        <label for="login-identity-select" id="dev-identity-label">Test account (development mode)</label>
        <select id="login-identity-select" aria-label="Select Development Identity"></select>
      </div>
      <div class="form-group" id="dev-email-group">
        <label for="login-email-input" id="login-email-label">Work Email Address</label>
        <input type="email" id="login-email-input" placeholder="e.g., employee@example.test" />
      </div>
      <a id="enterprise-login-btn" class="btn-primary" href="/api/auth/oidc/login" style="display:none;width:100%;text-align:center;">Sign in with Office Account ↗</a>
      <button id="login-submit-btn" class="btn-primary" type="button" disabled>Sign in (Test Mode) ↗</button>
    </section>

    <!-- AUTHENTICATED WORKSPACE -->
    <div id="workspace-section" style="display: none;" tabindex="-1">
      <nav class="tabs" id="workspace-navigation" aria-label="Main Support Menu">
        <div class="nav-primary" id="nav-primary">
          <button class="tab-btn active" data-tab="dashboard" id="tab-btn-dashboard" type="button">Home</button>
          <button class="tab-btn" data-tab="assistant" id="tab-btn-assistant" type="button">Ask AIIT</button>
          <button class="tab-btn" data-tab="tickets" id="tab-btn-tickets" type="button">My Requests</button>
          <button class="tab-btn" data-tab="notifications" id="tab-btn-notifications" type="button">Notifications</button>
        </div>
        <details class="nav-group" id="nav-support" hidden>
          <summary id="nav-support-label">Support Tools</summary>
          <div class="nav-popover" id="nav-support-items">
          </div>
        </details>
        <details class="nav-group" id="nav-devices" hidden>
          <summary id="nav-devices-label">Devices &amp; Approvals</summary>
          <div class="nav-popover" id="nav-devices-items">
            <button class="tab-btn" data-tab="approvals" id="tab-btn-approvals" type="button" style="display:none;">Waiting for Approval</button>
            <button class="tab-btn" data-tab="terminal" id="tab-btn-terminal" type="button" style="display:none;">Terminal &amp; Automation</button>
            <button class="tab-btn" data-tab="infra" id="tab-btn-infra" type="button" style="display:none;">Server Ops (Mail &amp; DNS)</button>
          </div>
        </details>
        <details class="nav-group" id="nav-reports" hidden>
          <summary id="nav-reports-label">Admin &amp; Reports</summary>
          <div class="nav-popover" id="nav-reports-items">
            <button class="tab-btn" data-tab="sla" id="tab-btn-sla" type="button" style="display:none;">Reports &amp; Support Targets</button>
            <button class="tab-btn" data-tab="cto" id="tab-btn-cto" type="button" style="display:none;">CTO Review &amp; Critical Issues</button>
            <button class="tab-btn" data-tab="audit" id="tab-btn-audit" type="button" style="display:none;">Activity History &amp; System Status</button>
          </div>
        </details>
        <details class="nav-group" id="nav-more">
          <summary id="nav-more-label">More</summary>
          <div class="nav-popover" id="nav-more-items">
            <button class="tab-btn" data-tab="create" id="tab-btn-create" type="button">Get IT Help</button>
            <button class="tab-btn" data-tab="assets" id="tab-btn-assets" type="button">My Equipment</button>
            <button class="tab-btn" data-tab="kb" id="tab-btn-kb" type="button">Help and Solutions</button>
            <button class="tab-btn" data-tab="catalog" id="tab-btn-catalog" type="button">Common Services</button>
            <button class="tab-btn" data-tab="profile" id="tab-btn-profile" type="button">My Profile</button>
          </div>
        </details>
      </nav>

      <div class="workspace-heading">
        <div>
          <div class="eyebrow" id="workspace-breadcrumb">Home</div>
          <h2 id="workspace-greeting">How can we help you today?</h2>
          <p id="workspace-context">Tell us your IT problem. We'll help you solve it.</p>
        </div>
        <button class="btn-primary" id="quick-create" type="button">Get IT Help</button>
      </div>

      <div class="grid-metrics" id="metrics-container"></div>

      <!-- TAB: HOME / OVERVIEW -->
      <section id="tab-dashboard" class="tab-panel" style="display:none">
        <div id="employee-home-hero"></div>
        <div id="device-health-banner" class="health-banner-slot" aria-live="polite"></div>
        <div id="role-home-summary"></div>
        <div id="device-health-panel"></div>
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
        <div class="ask-aiit">
          <div class="ask-header">
            <span class="ask-mark" aria-hidden="true">${aiitMark}</span>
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
            <textarea id="assistant-input" rows="2" maxlength="5000" placeholder="Tell me what's wrong..."></textarea>
            <button class="btn-primary" type="submit" id="assistant-submit-btn">Send</button>
          </form>
          <div class="ask-footer">
            <span id="assistant-privacy">Keep passwords and one-time codes private.</span>
            <button class="btn-secondary" id="assistant-contact" type="button">Contact IT Support</button>
          </div>
        </div>
      </section>

      <!-- TAB: COMMON SERVICES (CATALOG) -->
      <section id="tab-catalog" class="tab-panel" style="display:none">
        <div class="card">
          <h2 id="catalog-heading">Common IT Services</h2>
          <p id="catalog-sub" style="font-size:13.5px;color:var(--muted);margin:10px 0 22px">Choose what you need help with below, and we will open the right form for you.</p>
          <div id="catalog-grid" class="catalog-grid"></div>
        </div>
      </section>

      <!-- TAB: NOTIFICATIONS -->
      <section id="tab-notifications" class="tab-panel" style="display:none">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
            <div>
              <h2 id="notifications-heading" style="margin-bottom:4px;">Notifications</h2>
              <p id="notifications-sub" style="font-size:13px;color:var(--muted);">Clear updates about your support requests and equipment.</p>
            </div>
            <button class="btn-secondary" id="refresh-notifications" type="button">Check for New Updates</button>
          </div>
          <div id="notifications-list"></div>
        </div>
      </section>

      <!-- TAB: REQUESTS (TICKETS) -->
      <section id="tab-tickets" class="tab-panel">
        <div id="tickets-quick-views" class="queue-pills"></div>
        <div class="card" style="padding: 0.9rem 1.25rem; display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center;">
          <input type="search" id="filter-search" aria-label="Search support requests" placeholder="Search by request number or problem..." style="max-width: 280px;" />
          <select id="filter-status" aria-label="Filter by request stage" style="max-width: 240px;">
            <option value="">All Request Stages</option>
            <option value="RESOLVED_PENDING_CONFIRMATION">Problem Solved — Needs Confirmation</option>
            <option value="AI_HANDLING">AIIT is Checking</option>
            <option value="ASSIGNED_TO_IT">IT Support Will Help</option>
            <option value="IN_PROGRESS">IT Support is Working on It</option>
            <option value="ESCALATED_TO_CTO">Sent to CTO for Review</option>
            <option value="CLOSED">Completed</option>
          </select>
          <select id="filter-severity" aria-label="Filter by urgency" style="max-width:190px">
            <option value="">All Urgency Levels</option>
            <option value="LOW">Low Urgency</option>
            <option value="MEDIUM">Normal</option>
            <option value="HIGH">Urgent</option>
            <option value="CRITICAL">Critical Office Issue</option>
          </select>
          <label id="assigned-to-me-filter" hidden style="display:inline-flex;align-items:center;gap:6px;margin:0;"><input type="checkbox" id="filter-assigned-to-me" style="width:auto;min-height:18px;" /> <span>Assigned to me</span></label>
          <button id="refresh-tickets-btn" class="btn-secondary" type="button">Update List</button>
        </div>

        <div class="layout-split">
          <div class="card">
            <h2><span id="tickets-list-heading">My Support Requests</span> (<span id="ticket-count-label">0</span>)</h2>
            <div id="ticket-list-container"></div>
            <div style="display:flex;gap:10px;align-items:center;margin-top:20px">
              <button class="btn-secondary" id="previous-page" type="button">←</button>
              <span id="page-label" style="font-size:13px">Page 1</span>
              <button class="btn-secondary" id="next-page" type="button">→</button>
            </div>
          </div>
          <div class="card" id="ticket-detail-container">
            <p style="color: var(--text-muted);">Select a request on the left to see its current progress, solution steps, and messages.</p>
          </div>
        </div>
      </section>

      <!-- TAB: GET IT HELP (CREATE REQUEST) -->
      <section id="tab-create" class="tab-panel" style="display: none;">
        <div class="card" style="max-width: 780px;">
          <h2 id="create-form-heading">Get IT Help</h2>
          <p id="create-form-sub" style="color:var(--text-muted);font-size:0.92rem;margin-bottom:1.15rem;">Fill in a few simple details below. AIIT will check if there is an instant fix, or connect you with IT Support.</p>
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
              <p class="field-hint" id="ticket-desc-hint" style="margin-bottom:6px;">Share what you were doing and any message you saw on screen. For your safety, never enter passwords or one-time codes.</p>
              <textarea id="ticket-description" required minlength="10" placeholder="Describe the problem in everyday words…"></textarea>
            </div>
            <button type="submit" class="btn-primary" id="submit-ticket-btn">Send Request &amp; Get Help</button>
          </form>
        </div>
      </section>

      <!-- TAB: EQUIPMENT (ASSETS) -->
      <section id="tab-assets" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="assets-heading">My Equipment</h2>
          <p id="assets-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;">View office equipment assigned to you, confirm newly received items, or request changes.</p>
          <div id="assets-quick-actions" class="equip-actions"></div>
          <div id="assets-container"></div>
        </div>
      </section>

      <!-- TAB: HELP AND SOLUTIONS (KNOWLEDGE BASE) -->
      <section id="tab-kb" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="kb-heading">Help and Solutions</h2>
          <p id="kb-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:0.85rem;">Simple step-by-step guides for common office IT tasks.</p>
          <label for="kb-search" id="kb-search-label">Search help guides</label>
          <input id="kb-search" type="search" placeholder="Type a topic such as Wi-Fi, Outlook, password, or equipment…" style="margin:8px 0 20px">
          <div id="kb-manage" hidden></div>
          <div id="kb-container"></div>
        </div>
      </section>

      <!-- TAB: WAITING FOR APPROVAL -->
      <section id="tab-approvals" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="approvals-heading">Requests Waiting for Approval</h2>
          <p id="approvals-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;">Review sensitive account, email, or equipment actions before they are carried out.</p>
          <label for="approval-reason" id="approval-reason-label">Reason for your decision (required)</label>
          <textarea id="approval-reason" minlength="5" maxlength="1000" placeholder="Briefly explain why you are approving or declining this request…"></textarea>
          <div id="approvals-container" style="margin-top:22px"></div>
        </div>
      </section>

      <!-- TAB: SERVER OPS — MAIL & DNS (IT_ADMIN & CTO ONLY; the API enforces every rule) -->
      <section id="tab-infra" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="infra-heading">Server Ops (Mail &amp; DNS)</h2>
          <p id="infra-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;">Every change starts as a read-only dry-run with a snapshot. A different administrator approves it, the server change is verified afterwards, and it can be rolled back from the snapshot. Ask AIIT can only suggest these operations; it can never run or approve them.</p>
          <div id="infra-root" data-testid="infra-root"></div>
        </div>
      </section>

      <!-- TAB: TERMINAL & AUTOMATION (IT_ADMIN & CTO ONLY) -->
      <section id="tab-terminal" class="tab-panel" style="display: none;">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:1rem;margin-bottom:1rem;">
            <div>
              <h2 id="terminal-heading">Terminal &amp; Automation</h2>
              <p id="terminal-sub" style="color:var(--text-muted);font-size:0.9rem;">Policy-governed remote diagnostics, approved repair runbooks, real-time sanitized output, and managed device enrollment.</p>
            </div>
            <div style="display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;">
              <span id="terminal-estop-badge" class="badge badge-resolved">Execution Engine Active</span>
              <button type="button" id="btn-terminal-refresh" class="btn-secondary">Refresh Devices &amp; Jobs</button>
              <button type="button" id="btn-terminal-estop" class="btn-danger">Emergency Execution Stop</button>
            </div>
          </div>
          <div id="terminal-workspace-root"></div>
        </div>
      </section>

      <!-- TAB: SUPPORT TARGETS & REPORTS -->
      <section id="tab-sla" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="sla-heading">Support Time Targets &amp; Operational Reports</h2>
          <button class="btn-secondary" id="sla-review-btn" type="button">Check Delayed Requests</button>
          <div id="sla-status-container" style="margin-top:20px"></div>
          <div id="reports-container" style="margin-top:20px"></div>
        </div>
      </section>

      <!-- TAB: CTO REVIEW -->
      <section id="tab-cto" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="cto-heading">CTO Review — Critical &amp; Escalated Problems <span class="sr-only">CTO Escalation Dashboard</span></h2>
          <p id="cto-sub" style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 1rem;">
            High-impact office problems and requests sent to the CTO for executive review.
          </p>
          <div id="cto-executive-summary" style="margin-bottom:1.25rem;"></div>
          <div id="cto-escalation-container"></div>
        </div>
        <div class="card" id="device-access-root" data-testid="device-access-root" hidden></div>
        <div class="card" id="user-access-root" data-testid="user-access-root" hidden></div>
      </section>

      <!-- TAB: ACTIVITY HISTORY & SYSTEM STATUS -->
      <section id="tab-audit" class="tab-panel" style="display: none;">
        <div class="card">
          <h2 id="audit-heading">Activity History &amp; System Status</h2>
          <p id="audit-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;">Authorized log of support actions and service connections.</p>
          <details class="tech-disclosure" open style="margin-bottom:1.25rem;">
            <summary>Service Connection &amp; Adapter Details</summary>
            <div id="connector-health-box" style="margin-top:0.75rem;"></div>
          </details>
          <h3 style="font-size:1rem;margin-bottom:0.5rem;">Recent Activity History</h3>
          <div id="audit-logs-container" style="margin-top: 0.75rem;"></div>
        </div>
      </section>

      <!-- TAB: MY PROFILE -->
      <section id="tab-profile" class="tab-panel" style="display: none;">
        <div class="card" style="max-width: 720px;">
          <h2 id="profile-heading">My Profile &amp; Support Options</h2>
          <p id="profile-sub" style="color:var(--text-muted);font-size:0.9rem;margin-bottom:1.25rem;">Your office details, language preference, and ways to reach IT Support.</p>
          <div id="profile-details-box"></div>
        </div>
      </section>
    </div>
    <footer style="color:var(--text-muted);padding:1rem 0;font-size:0.82rem;">Powered by Upstra Communications Limited</footer>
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
    let healthState = 'checking';
    let signInNoticeKey = 'signingInCheck';
    let signInUnavailable = false;

    function i18n() {
      return (typeof window !== 'undefined' && window.AIIT_I18N) ? window.AIIT_I18N : null;
    }
    function trText(key, fallback) {
      const mod = i18n();
      return mod ? mod.t(key) : (fallback || key);
    }

    const SESSION_CHANGED = 'Session changed. Refresh this view.';
    /** keep: stays until something replaces it (signed out while the person was away). */
    function showFeedback(message, type = 'success', keep = false) {
      const box = document.getElementById('global-feedback');
      if (message === SESSION_CHANGED) return; // An answer for the account that has just signed out concerns nobody.
      if (!box || (!keep && box.firstElementChild?.dataset.keep === message)) return;
      box.innerHTML = '<div class="' + (type === 'error' ? 'alert-error' : 'alert-success') + '" role="alert">' + (type === 'error' ? '' : supportGraphic('check', 'feedback-check')) + escapeHtml(message) + '</div>';
      const shown = box.firstElementChild;
      if (keep) shown.dataset.keep = message;
      else setTimeout(() => { if (shown?.parentElement === box) shown.remove(); }, 7000);
    }

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    /**
     * The operating system of this browser's computer, so that without an AIIT app launch the API checks an online device of
     * this kind and never an older or offline one. Phones and tablets send nothing (an iPad reports itself as a Mac).
     */
    const clientPlatform = (() => {
      const nav = typeof navigator === 'undefined' ? null : navigator;
      if (!nav) return '';
      const text = [nav.userAgentData && nav.userAgentData.platform, nav.platform, nav.userAgent].filter(Boolean).join(' ');
      if (/android|iphone|ipad|ipod|cros/i.test(text) || (/mac/i.test(text) && nav.maxTouchPoints > 1)) return '';
      if (/win/i.test(text)) return 'windows';
      if (/mac/i.test(text)) return 'macos';
      if (/linux|x11/i.test(text)) return 'linux';
      return '';
    })();

    /** An error a person can read; status, code and the original text stay available to the view that shows it. */
    function requestError(raw, status, code) {
      const mod = i18n();
      return Object.assign(new Error(mod ? mod.friendlyError(raw, status, code) : raw), { status, code: code || null, raw });
    }

    // The same change sent twice by a double click shares one request, so nothing is created or decided twice.
    const writesInFlight = new Map();
    function apiFetch(path, options = {}) {
      const method = (options.method || 'GET').toUpperCase();
      if (method === 'GET') return sendApiRequest(path, options);
      const key = sessionEpoch + ' ' + method + ' ' + path + ' ' + (options.body || '');
      const running = writesInFlight.get(key);
      if (running) return running;
      const request = sendApiRequest(path, options).finally(() => writesInFlight.delete(key));
      writesInFlight.set(key, request);
      return request;
    }

    async function sendApiRequest(path, options) {
      const headers = Object.assign({ 'Content-Type': 'application/json', 'Accept-Language': i18n()?.lang || 'en' }, options.headers || {});
      if (clientPlatform) headers['X-AIIT-Client-Platform'] = clientPlatform;
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const requestToken = authToken;
      const requestEpoch = sessionEpoch;
      const controller = new AbortController();
      const aiSubmission = options.method === 'POST' && (path === '/api/ai/ask' || path === '/api/tickets' || (path.startsWith('/api/infra/operations/') && (path.endsWith('/approve') || path.endsWith('/rollback'))));
      const timeout = setTimeout(() => controller.abort(), aiSubmission ? 45000 : 8000);
      const init = Object.assign({}, options, { headers, signal: controller.signal });
      delete init.acceptError;
      let res, data;
      try {
        res = await fetch(API_BASE + path, init);
        data = await res.json();
      } catch (error) {
        const raw = error.name === 'AbortError'
          ? 'Request timed out. Check the API service and retry.'
          : 'API unavailable or invalid response. Check the API service and retry.';
        const code = error.name === 'AbortError' ? 'TIMEOUT' : navigator.onLine === false ? 'OFFLINE' : 'NETWORK';
        // The connection indicator follows what really happens, not only the check made when the page opened.
        if (code !== 'TIMEOUT' && requestEpoch === sessionEpoch) { healthState = 'down'; renderConnection(); }
        throw requestError(raw, 0, code);
      } finally {
        clearTimeout(timeout);
      }
      if (requestEpoch !== sessionEpoch || requestToken !== authToken) throw new Error(SESSION_CHANGED);
      if (healthState === 'down' && path !== '/api/health') { healthState = 'checking'; void loadHealth(); }
      if (res.status === 401 && !path.startsWith('/api/auth/')) {
        const wasSignedIn = Boolean(currentUser);
        sessionEpoch++; authToken = ''; csrfToken = ''; currentUser = null;
        if (typeof resetPrivateViews === 'function') resetPrivateViews();
        document.getElementById('workspace-section').style.display = 'none';
        document.getElementById('login-section').style.display = 'block';
        document.getElementById('user-header-controls').innerHTML = '';
        document.body.classList.remove('authenticated', 'nav-open');
        const expired = requestError('Session expired or invalid', 401, 'SESSION_EXPIRED');
        // Shown here so that every view, including a background refresh, explains why the sign-in page appeared.
        if (wasSignedIn) showFeedback(expired.message, 'error', true);
        throw expired;
      }
      if (!res.ok && !options.acceptError) {
        const rawMsg = (data.error && data.error.message) || ('Request failed with status ' + res.status);
        throw requestError(rawMsg, res.status, data.error && data.error.code);
      }
      return data;
    }

    function supportGraphic(name, className = '') {
      return '<svg class="' + className + '" aria-hidden="true" focusable="false"><use href="/assets/support-graphics.svg#' + name + '"/></svg>';
    }

    function renderConnection() {
      const keys = { checking: 'healthChecking', ready: 'healthReady', degraded: 'healthDegraded', down: 'healthDown' };
      const unavailable = signInUnavailable && !currentUser;
      const label = trText(unavailable ? 'signInUnavailable' : keys[healthState]);
      const status = document.getElementById('connection-status');
      status.dataset.state = unavailable ? 'down' : healthState;
      status.title = label;
      document.getElementById('health-pill').textContent = label;
      document.getElementById('connection-message').textContent = label;
      document.getElementById('connection-notice').hidden = !unavailable && healthState !== 'degraded' && healthState !== 'down';
    }

    async function loadHealth() {
      try {
        const health = await apiFetch('/api/health', { acceptError: true });
        if (typeof health.status !== 'string') throw new Error('Invalid health response');
        healthState = health.status === 'DEGRADED' ? 'degraded' : 'ready';
        const healthBox = document.getElementById('connector-health-box');
        if (healthBox) {
          healthBox.innerHTML = '<pre style="background:#24232a;color:#f4f1fa;padding:0.85rem;border-radius:8px;overflow:auto;font-size:0.8rem;">' +
            escapeHtml(JSON.stringify({ status: health.status, components: health.components }, null, 2)) + '</pre>';
        }
      } catch {
        healthState = 'down';
      }
      renderConnection();
    }

    /**
     * Opens AIIT with the one-time token. The server pins this browser to the computer either way; a person already signed in
     * stays signed in. False (no account signed in yet, or a used link) shows the normal sign-in.
     */
    async function signInFromDevice(token) {
      try {
        // A session that is already open in this browser still needs its CSRF token to be replaced.
        const existing = await apiFetch('/api/auth/me', { acceptError: true }).catch(() => null);
        csrfToken = existing?.csrfToken || '';
        const res = await apiFetch('/api/auth/device-launch', { method: 'POST', body: JSON.stringify({ token }) });
        if (!res.user) throw new Error('Sign-in required');
        authToken = ''; csrfToken = res.csrfToken || ''; sessionEpoch++;
        currentUser = res.user;
        await renderAuthenticatedWorkspace();
        return true;
      } catch {
        csrfToken = ''; currentUser = null;
        document.getElementById('login-section').style.display = 'block';
        return false;
      }
    }

    async function initAuth() {
      const developmentButton = document.getElementById('login-submit-btn');
      developmentButton.disabled = true;
      void loadHealth();
      // Set by device-launch.js. The token is for this site's own API only, and the sign-in card is shown again if it fails.
      const launchToken = window.AIIT_DEVICE_LAUNCH;
      if (launchToken) {
        delete window.AIIT_DEVICE_LAUNCH;
        const signedIn = !API_BASE && await signInFromDevice(launchToken);
        document.documentElement.classList.remove('device-launch');
        if (signedIn) return;
      }
      const config = await apiFetch('/api/auth/config').catch(() => null);
      const development = config?.mode === 'development';
      signInUnavailable = !development && !config?.ready;
      renderConnection();
      const enterpriseButton = document.getElementById('enterprise-login-btn');
      const devIdentityGroup = document.getElementById('dev-identity-group');
      const devEmailGroup = document.getElementById('dev-email-group');
      enterpriseButton.style.display = config?.mode === 'enterprise' && config.ready ? 'inline-flex' : 'none';
      developmentButton.style.display = development ? 'inline-flex' : 'none';
      if (devIdentityGroup) devIdentityGroup.style.display = development ? 'block' : 'none';
      if (devEmailGroup) devEmailGroup.style.display = development ? 'block' : 'none';
      if (development) {
        // Without the list a person can still type their work email.
        await loadLoginIdentities().catch(error => showFeedback(error.message, 'error'));
      } else {
        document.getElementById('login-identity-select').style.display = 'none';
        document.getElementById('login-email-input').style.display = 'none';
        signInNoticeKey = config?.mode === 'enterprise' && config.ready ? 'signInSub' : 'signInUnavailable';
        document.getElementById('auth-mode-notice').textContent = trText(signInNoticeKey);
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
      signInNoticeKey = 'devNoticeReady';
      document.getElementById('auth-mode-notice').textContent = trText(signInNoticeKey);
    }

    document.getElementById('retry-health').onclick = () => {
      if (currentUser) loadHealth();
      else { initAuth().catch(err => showFeedback(err.message, 'error')); }
    };

    document.getElementById('login-identity-select').onchange = (e) => {
      document.getElementById('login-email-input').value = e.target.value;
    };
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
        document.getElementById('global-feedback').replaceChildren();
        await renderAuthenticatedWorkspace();
        document.getElementById('workspace-section').focus();
      } catch (err) {
        showFeedback(err.message, 'error');
      } finally { button.disabled = false; }
    };

    /** Signed in, but the first data could not be loaded: back to the sign-in card, whose Retry opens the workspace, never a blank page. */
    async function renderAuthenticatedWorkspace() {
      try {
        await openWorkspace();
      } catch (error) {
        if (currentUser) {
          currentUser = null;
          document.getElementById('login-section').style.display = 'block';
          document.getElementById('login-submit-btn').disabled = false;
          signInUnavailable = true;
          renderConnection();
        }
        throw error;
      }
    }

    async function openWorkspace() {
      if (!currentUser.preferredLanguage && i18n()?.lang === 'bn' && typeof saveNotificationLanguage === 'function') {
        saveNotificationLanguage('bn');
      }
      document.getElementById('login-section').style.display = 'none';
      document.getElementById('workspace-section').style.display = 'none';

      const isAdminOrCto = currentUser.roleName === 'IT_ADMIN' || currentUser.roleName === 'CTO';
      document.body.classList.toggle('staff-workspace', isAdminOrCto);
      document.getElementById('tab-btn-approvals').style.display = isAdminOrCto ? 'inline-block' : 'none';
      document.getElementById('tab-btn-terminal').style.display = isAdminOrCto ? 'inline-block' : 'none';
      document.getElementById('tab-btn-infra').style.display = isAdminOrCto ? 'inline-block' : 'none';
      document.getElementById('tab-btn-sla').style.display = isAdminOrCto ? 'inline-block' : 'none';
      document.getElementById('tab-btn-cto').style.display = isAdminOrCto ? 'inline-block' : 'none';
      document.getElementById('tab-btn-audit').style.display = isAdminOrCto ? 'inline-block' : 'none';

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
      // A computer that joined by itself opens in Ask AIIT, which is most of what it may use until the CTO assigns its role.
      switchTab(currentUser.autoJoinPending ? 'assistant' : 'dashboard');
      document.getElementById('workspace-section').style.display = 'block';
      document.getElementById('pending-approval-notice').hidden = !currentUser.autoJoinPending;
      document.body.classList.add('authenticated');
    }

    let refreshSeq = 0;
    async function refreshAllData() {
      const mine = ++refreshSeq;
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
      if (mine !== refreshSeq) return; // A newer page or filter was chosen while this answer was on its way.
      lastSummary = summary;

      const metricsBox = document.getElementById('metrics-container');
      if (isAdminOrCto) {
        const isBn = i18n()?.lang === 'bn';
        metricsBox.innerHTML =
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'মোট সাপোর্ট অনুরোধ' : 'Total Support Requests') + '</div><div class="metric-value" data-testid="metric-total">' + summary.totalAccessibleTickets + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'ব্যবহারকারীর নিশ্চিতকরণের অপেক্ষায়' : 'Waiting for User Confirmation') + '</div><div class="metric-value">' + summary.aiResolvedPendingConfirmation + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'আইটি সাপোর্ট পরিচালনা করছে' : 'Handled by IT Support') + '</div><div class="metric-value">' + summary.assignedToIT + '</div></div>' +
          '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সিটিও পর্যালোচনায়' : 'Sent to CTO for Review') + '</div><div class="metric-value" style="color:var(--critical);">' + summary.escalatedToCTO + '</div></div>';
      } else {
        metricsBox.innerHTML = '<span class="sr-only" data-testid="metric-total">' + summary.totalAccessibleTickets + '</span>';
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
        const filtered = ['filter-search', 'filter-status', 'filter-severity'].some(id => document.getElementById(id).value) ||
          document.getElementById('filter-assigned-to-me').checked;
        const canAsk = !document.body.classList.contains('staff-workspace');
        container.innerHTML = '<div class="empty-state illustrated-empty">' + supportGraphic('empty') + '<p>' +
          escapeHtml(trText(filtered || !canAsk ? 'noRequestsMatch' : 'homeAllClear')) + '</p>' +
          (canAsk && !filtered ? '<button class="btn-secondary" type="button">Ask AIIT</button>' : '') + '</div>';
        const button = container.querySelector('button');
        if (button) button.onclick = () => switchTab('assistant');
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
      if (window.aiitKbManage && kbManageAccount !== currentUser?.id) { kbManageAccount = currentUser?.id; window.aiitKbManage.load(); }
    }
    let kbManageAccount = null;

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
      document.querySelectorAll('.tab-btn').forEach(b => {
        const active = b.dataset.tab === tabName;
        b.classList.toggle('active', active);
        if (active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.style.display = p.id === 'tab-' + tabName ? 'block' : 'none';
      });
      if (typeof onWorkspaceTab === 'function') onWorkspaceTab(tabName);
      if (tabName === 'assets') loadPanel(loadAssetsTab, 'assets-container');
      if (tabName === 'kb') loadPanel(loadKbTab, 'kb-container');
      if (tabName === 'approvals') loadPanel(loadApprovalsTab, 'approvals-container');
      if (tabName === 'terminal' && window.aiitTerminal) window.aiitTerminal.open();
      if (tabName === 'infra' && window.aiitInfra) window.aiitInfra.open();
      if (tabName === 'sla') loadPanel(loadSlaAndReportTab, 'sla-status-container');
      if (tabName === 'cto') {
        renderCtoDashboard().catch(error => showFeedback(error.message, 'error'));
        window.aiitUserAccess?.open();
      }
      if (tabName === 'audit') loadPanel(loadAuditTab, 'audit-logs-container');
      if (tabName === 'profile' && typeof renderProfileTab === 'function') renderProfileTab();
    }

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.onclick = () => switchTab(btn.getAttribute('data-tab'));
    });

    initAuth().catch(error => showFeedback(error.message, 'error'));
  </script>
  <script src="/assets/portal.js"></script>
  <script src="/assets/safe-fix.js"></script>
  <script src="/assets/insights.js"></script>
  <script src="/assets/kb-manage.js"></script>
  <script src="/assets/assistant.js"></script>
  <script src="/assets/terminal.js"></script>
  <script src="/assets/user-access.js"></script>
  <script src="/assets/infra-ops.js"></script>${embedParent ? '\n  <script src="/assets/workstation-embed.js"></script>' : ''}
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
  if (process.env.NODE_ENV === 'production') {
    const origin = configuredOrigin(process.env.APP_PUBLIC_URL);
    if (!origin?.startsWith('https://') || !upstream.enabled) throw new Error('PRODUCTION_REQUIRES_HTTPS_INGRESS');
  }
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Unsupported API proxy protocol');
  if (!isLoopbackDestination(target) || target.pathname !== '/' || target.search || target.hash) {
    throw new Error('WEB_API_DESTINATION_DENIED');
  }

  const launchEpoch = randomBytes(32);
  const consumedLaunches = new Map<string, number>();
  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = req.url || '/';
    // "//host" and similar targets are not paths on this site, and parsing them throws.
    if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\')) {
      res.writeHead(400, htmlSecurityHeaders());
      res.end('Invalid request target.');
      return;
    }

    const assets: Record<string, [string, string]> = {
      '/assets/design.css': ['design.css', 'text/css'],
      '/assets/public.js': ['public.js', 'text/javascript'],
      '/assets/i18n.js': ['i18n.js', 'text/javascript'],
      '/assets/assistant.js': ['assistant.js', 'text/javascript'],
      '/assets/terminal.js': ['terminal.js', 'text/javascript'],
      '/assets/portal.js': ['portal.js', 'text/javascript'],
      '/assets/device-launch.js': ['device-launch.js', 'text/javascript'],
      '/assets/insights.js': ['insights.js', 'text/javascript'],
      '/assets/safe-fix.js': ['safe-fix.js', 'text/javascript'],
      '/assets/kb-manage.js': ['kb-manage.js', 'text/javascript'],
      '/assets/user-access.js': ['user-access.js', 'text/javascript'],
      '/assets/infra-ops.js': ['infra-ops.js', 'text/javascript'],
      '/assets/enrollment.js': ['enrollment.js', 'text/javascript'],
      '/assets/workstation-embed.js': ['workstation-embed.js', 'text/javascript'],
      '/assets/workstation-embed.css': ['workstation-embed.css', 'text/css'],
      '/assets/grain.svg': ['grain.svg', 'image/svg+xml'],
      '/assets/support-graphics.svg': ['support-graphics.svg', 'image/svg+xml'],
      '/assets/atmosphere.svg': ['atmosphere.svg', 'image/svg+xml'],
      '/assets/motion.js': ['motion.js', 'text/javascript'],
      '/assets/scene-3d.js': ['scene-3d.js', 'text/javascript'],
      // Motion and 3D libraries, served locally so the CSP stays script-src 'self' and AIIT works offline.
      '/assets/vendor/gsap.min.js': ['vendor/gsap.min.js', 'text/javascript'],
      '/assets/vendor/ScrollTrigger.min.js': ['vendor/ScrollTrigger.min.js', 'text/javascript'],
      '/assets/vendor/three.aiit.min.js': ['vendor/three.aiit.min.js', 'text/javascript'],
    };
    const requestUrl = new URL(url, 'http://localhost');
    const pathname = requestUrl.pathname;
    if (assets[pathname]) {
      const [file, type] = assets[pathname];
      const vendor = file.startsWith('vendor/');
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
        ...(vendor ? { 'Cache-Control': 'public, max-age=86400' } : {}) });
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
          // The API stopped in the middle of an answer: end this one too, so the page shows an error instead of waiting.
          proxyRes.once('close', () => { if (!proxyRes.complete) res.destroy(); });
        }
      );
      const isStream = pathname.endsWith('/stream');
      const aiSubmission = req.method === 'POST' && (pathname === '/api/ai/ask' || pathname === '/api/tickets' ||
        pathname === '/api/workstation/api/ai/ask' || pathname === '/api/workstation/api/tickets' ||
        /^\/api\/infra\/operations\/[^/]+\/(?:approve|rollback)$/.test(pathname));
      res.once('close', () => { if (!res.writableFinished) proxyReq.destroy(); });
      proxyReq.setTimeout(aiSubmission ? 43000 : isStream ? 35000 : 10000, () => proxyReq.destroy(new Error('Backend request timed out')));
      proxyReq.on('error', () => {
        if (res.destroyed) return;
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'Backend API is unavailable.' } }));
      });
      req.pipe(proxyReq, { end: true });
      return;
    }

    const nonce = randomBytes(18).toString('base64');
    res.writeHead(200, { ...htmlSecurityHeaders(nonce), 'Cache-Control': 'no-store' });
    res.end(getPortalHtml('', nonce, synthetic && process.env.NODE_ENV === 'test'));
  };
  return http.createServer((req, res) => {
    try { handle(req, res); }
    catch (error) {
      // One bad request or unreadable file never stops the portal for everyone else.
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'ERROR', service: 'it-support-web', event: 'WEB_REQUEST_FAILED',
        code: (error as NodeJS.ErrnoException).code || (error as Error).name }));
      if (res.headersSent) res.destroy();
      else { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('AIIT could not show this page. Please try again.'); }
    }
  });
}

/** True when this file was started directly, including project paths that contain spaces. */
export function isDirectWebEntry(
  moduleUrl: string,
  argv1: string | undefined,
  io: { resolve: (value: string) => string; realpath: (value: string) => string } = {
    resolve: value => path.resolve(value),
    realpath: value => fs.realpathSync(value),
  },
): boolean {
  if (!argv1) return false;
  try {
    const resolved = pathToFileURL(io.resolve(argv1)).href;
    const real = pathToFileURL(io.realpath(argv1)).href;
    return moduleUrl === resolved || moduleUrl === real;
  } catch {
    return false;
  }
}

if (isDirectWebEntry(import.meta.url, process.argv[1])) {
  const server = createWebServer();
  server.once('error', (error: NodeJS.ErrnoException) => {
    console.error(JSON.stringify({ event: 'WEB_LISTEN_FAILED', code: error.code || 'LISTEN_FAILED', port: WEB_PORT }));
    process.exit(1);
  });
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
