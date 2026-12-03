# AIIT — English and Bangla (`বাংলা`) Translation Coverage Report

**Date:** 25 November 2026  
**Localization Module:** [apps/web/public/i18n.js](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/i18n.js)  
**AI Multilingual Handler:** [packages/connectors/src/index.ts](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/connectors/src/index.ts)

---

> The 25 November Codex handover adds public localization, Bangla built-in help, and Bangla intake notices. The table below records the Antigravity baseline. See the [updated scope and remaining review](../development-reports/codex-handover-final-ux-verification/08_LOCALIZATION_AND_ACCESSIBILITY.md).

## 1. Architecture & Persistence

- **Default Language:** English (`en`) is the default across all unauthenticated and newly opened sessions.
- **Language Selector Locations:**
  1. Persistent top header selector (`#lang-select` with `English` and `বাংলা`) available on both the Sign-In screen and all authenticated role workspaces.
  2. Secondary language preference selector (`#profile-lang-select`) inside the `My Profile` tab.
- **Preference Persistence:** Stored in `localStorage` under `aiit_lang` (`'en'` or `'bn'`), wrapped in `try/catch` so restricted/private browsing contexts degrade safely to `'en'`.
- **HTML Accessibility Attribute:** Switching languages immediately updates `document.documentElement.lang` (`<html lang="en">` ↔ `<html lang="bn">`), activating Bangla-optimized line-height (`1.72`), letter-spacing (`0`), and Bengali system font fallbacks (`Noto Sans Bengali`, `Kohinoor Bangla`, `Bangla Sangam MN`, `Vrinda`) in [design.css](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/design.css).
- **Safe Fallback:** `AIIT_I18N.t(key)` resolves `UI[currentLang]?.[key] ?? UI.en[key] ?? key`, ensuring any missing translation falls back cleanly to English without runtime errors or blank labels.
- **Internal Identifier Stability:** Changing the display language never mutates API payloads, enum values, database records, SBU codes, or user-authored ticket titles/descriptions/comments.

---

## 2. Scoped Translation Coverage Matrix

| Surface / Component | English (`en`) | Bangla (`বাংলা` / `bn`) | Dynamic User Content Preserved? | Automated Test Coverage |
| :--- | :---: | :---: | :---: | :---: |
| Header title, subtitle, safety banner, health pill, Sign Out | 100% | 100% | N/A | Yes (`tests/ux-plain-language.test.ts` + E2E) |
| Sign-In card (Enterprise OIDC & Development test mode) | 100% | 100% | Yes (identities/emails preserved) | Yes |
| Navigation menu across all 4 roles (`EMPLOYEE`, `CUSTOMER`, `IT_ADMIN`, `CTO`) | 100% | 100% | N/A | Yes |
| Employee & Customer Home (`How can we help you today?`, quick bar, 10 shortcuts, status buckets) | 100% | 100% | Yes (ticket titles & asset tags preserved) | Yes |
| Get IT Help form (headings, urgency descriptions, submit state, 12 custom field hints) | 100% | 100% *(custom schema field titles stay bilingual-compatible; hints fully translated)* | Yes | Yes |
| 9 Service Categories (`CATEGORY_FRIENDLY` names & plain descriptions) | 100% | 100% | N/A | Yes |
| 12 Request Lifecycle Statuses (`label`, `happening`, `who`, `action`, `next`, 4-stage stepper) | 100% (`12/12`) | 100% (`12/12`) | N/A | Yes (`12/12` verified in unit test) |
| 15 Timeline Event Labels (`EVENT_LABELS`) | 100% (`15/15`) | 100% (`15/15`) | Yes (notes & actor names preserved) | Yes |
| Request Detail response actions (`Yes, it works now`, `No, I still need help`, `I don't understand`, `Contact IT Support`) | 100% | 100% | Yes | Yes |
| Equipment Management (`My Equipment`, status badges, receipt confirmation, IT disclosure forms) | 100% | 100% | Yes (serials, tags, models preserved) | Yes |
| IT Support & CTO Dashboards (KPI cards, quick work views, executive summary, SLA/report labels) | 100% | 100% | Yes | Yes |
| Friendly Error Messages (`401`, `403`, `409`, `429`, `502`, `503`, validation) | 100% | 100% | N/A | Yes |
| Free-text & Shortcut Intake Comprehension (English, বাংলা, and Banglish) | Supported | Supported (`ইন্টারনেট`, `ওয়াইফাই`, `ইমেইল`, `আউটলুক`, `প্রিন্টার`, `পাসওয়ার্ড`, `ল্যাপটপ`, `wifi kaj korche na`, `mail jacche na`) | Yes | Yes |
| Deterministic AI Troubleshooting Responses | Supported | Supported (responds in বাংলা when user input contains Bengali script) | Yes | Yes |
| Public Marketing Landing Page (`/`) | English | Not localized (out of portal operational scope; retains original signature wordmark) | N/A | Documented limitation |
| Stored Knowledge Base Articles (`/api/kb` seed body text) | English | UI chrome translated; seeded KB article bodies remain in their authored language (English) | Yes | Documented limitation |
| Server-Generated Stored Notification Records (`/api/notifications`) | Plain English | Notification UI chrome & badges translated; stored notification subject/body generated in plain English at creation time | Yes | Documented limitation |

---

## 3. Mandatory Flag: AI-Authored Bangla Translations Requiring Human Linguistic Review

In accordance with Section 13 of the milestone specification (*"Flag any AI-generated Bangla translations that require human linguistic review"*), **all Bangla (`bn`) strings introduced in this milestone were authored by an AI engineering assistant** and have **not yet been reviewed by a native human Bengali UX copywriter or representative office staff**.

Specifically, a native speaker should review the following items before production rollout:

1. **Politeness Register & Office Tone (`apps/web/public/i18n.js` lines 235–450)**:
   - Formal-polite `আপনি / আপনার / করুন` register is used consistently. Confirm whether your organization prefers standard Bangla terms (`সরঞ্জাম` for Equipment, `অনুরোধ` for Support Request, `সহায়তা` for Help) or commonly spoken Dhaka office loanwords (`ডিভাইস`, `রিকোয়েস্ট`, `সাপোর্ট`).
2. **IT Role & Escalation Titles (`apps/web/public/i18n.js` lines 278–283, 587–605)**:
   - `প্রধান প্রযুক্তি কর্মকর্তা (CTO)` and `আইটি সাপোর্ট বিশেষজ্ঞ` — confirm alignment with internal HR job titles across your SBUs.
3. **Equipment Handover & Custody Phrases (`apps/web/public/i18n.js` lines 387–415)**:
   - `সরঞ্জাম বুঝে পেয়েছি নিশ্চিত করুন` (`Confirm Equipment Received`) and `প্রাপ্তি নিশ্চিতকরণের অপেক্ষায়` (`Waiting for Receipt Confirmation`) — verify legal/HR clarity if equipment acknowledgements serve as formal custody receipts.
4. **AI Troubleshooting Steps in বাংলা (`packages/connectors/src/index.ts` lines 570–668)**:
   - Mixed technical nouns (`Outlook`, `Wi-Fi`, `File > Account Settings`, `TLS/STARTTLS`) are intentionally kept in English inside Bangla sentences because desktop OS/Outlook menus in Bangladesh offices typically run in English. Confirm this convention with IT Support.
