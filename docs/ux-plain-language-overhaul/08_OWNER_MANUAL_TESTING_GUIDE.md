# AIIT — Simple Manual Testing Guide for the Project Owner

This guide lets you test the updated AIIT support application and the Synthetic Office Control Center (SOCC) step by step—no technical or programming knowledge needed.

---

## Before You Start: Where Everything Is Running

Both applications are already running on your Mac in a clean, empty state (`0` open support requests):

- **AIIT Support Portal (Main App):** http://127.0.0.1:3120/app
- **Public AIIT Landing Page:** http://127.0.0.1:3120/
- **Synthetic Office Control Center (Simulated Office):** http://127.0.0.1:7070

### Test Accounts for AIIT (`http://127.0.0.1:3120/app`)
Click **Sign in with Office Account ↗** and use any of these practice accounts (password for all accounts: `fictional-office-demo`):

| Who You Are Pretending to Be | Email Address | Password |
| :--- | :--- | :--- |
| **Office Employee** | `employee1@example.test` | `fictional-office-demo` |
| **Second Employee (Another Division)** | `employee25@example.test` | `fictional-office-demo` |
| **IT Support Specialist** | `it1@example.test` | `fictional-office-demo` |
| **Chief Technology Officer (CTO)** | `cto@example.test` | `fictional-office-demo` |

---

## Test 1: Switch Between English and বাংলা (Bangla)

1. Open http://127.0.0.1:3120/app in your browser.
2. In the top-right corner next to **Language**, change **English** to **বাংলা**.
3. Notice that the heading, sign-in button, and safety notice switch immediately to বাংলা.
4. Refresh the page (`Cmd + R`)—AIIT remembers your chosen language automatically.
5. Switch back to **English** (or stay in **বাংলা**—everything below works in both languages).

---

## Test 2: Report an Internet or Email Problem as an Employee

1. Click **Sign in with Office Account ↗** and sign in as `employee1@example.test` (password: `fictional-office-demo`).
2. You will see **"How can we help you today?"** with a simple text box and **10 common problem buttons** (`Internet Problem`, `Wi-Fi Problem`, `Email Problem`, `Computer Problem`, `Printer Problem`, `Password Problem`, `Software Problem`, `Request Equipment`, `Return Equipment`, `Other Problems`).
3. Try typing in everyday words in the box—for example:
   - `"My Outlook email is not sending messages"` (or in বাংলা: `"আমার আউটলুক ইমেইল কাজ করছে না"`), then click **Get Help**.
4. AIIT opens the **Get IT Help** form with the right topic already chosen for you. Click **Send Request & Get Help**.
5. AIIT opens **My Requests** and shows:
   - A **4-step progress bar** (`1. Received` → `2. Checking` → `3. Working on Fix` → `4. Solved`).
   - Clear answers to **What is happening?**, **Who is handling this?**, **Do you need to do anything?**, and **What happens next?**.
   - Numbered, easy-to-follow troubleshooting steps.
6. Test the response buttons:
   - Click **Yes, it works now** if you want to confirm the fix and complete the request, **or**
   - Click **No, I still need help** (or **I don't understand**) to send the request straight to a human in IT Support.

---

## Test 3: Check or Request Office Equipment

1. While signed in as `employee1@example.test`, click **My Equipment** in the left menu.
2. Review the equipment assigned to your name.
3. Click **Request New Equipment** or **Return Equipment** at the top of the page—AIIT pre-fills the request form for you so you only need to add a short note and click **Send Request & Get Help**.
4. Click **Notifications** in the left menu to see plain-English updates about your requests, and click **Mark as Read** on any unread update.
5. Click **Sign Out** in the top-right corner.

---

## Test 4: Handle & Escalate a Request as IT Support

1. Sign in as `it1@example.test` (password: `fictional-office-demo`).
2. You land on **Support Overview**, with quick buttons for **New Requests**, **Requests Assigned to Me**, **Requests Needing Attention**, and **Waiting for Approval**.
3. Click **Support Requests** in the left menu and select an open request.
4. Notice how essential details appear first (**Who Needs Help**, **How Urgent**, **Waiting Time**, **Approval Required?**, and **Recommended Next Step for IT**).
5. If you want technical details (raw status codes, SLA target time, AI logs), click **Show Technical & Diagnostic Details** to expand them.
6. Click **Start Working on Request**, then either:
   - Click **Mark Problem Solved** (which asks the employee to confirm it works), **or**
   - Click **Send to CTO for Review** to test escalating a major problem to the CTO.
7. Click **Sign Out**.

---

## Test 5: Review Critical Problems as the CTO

1. Sign in as `cto@example.test` (password: `fictional-office-demo`).
2. On **Executive Support Overview** and **CTO Review & Critical Issues**, review:
   - Total support requests, problems requiring CTO attention, approvals waiting, delayed requests, assigned equipment, and division (`SBU`) request counts.
   - Plain business-impact descriptions next to any escalated request.
3. Open an escalated request under **All Support Requests** and click **Approve & Mark Problem Solved** to complete the executive review.
4. Click **Sign Out**.

---

## Test 6: Trigger a Simulated Office Problem from SOCC (Optional)

1. Open http://127.0.0.1:7070 in a second browser tab.
2. If prompted for the operator access code, run this in Terminal to copy it:
   ```sh
   cat /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/operator-token
   ```
3. Create any simulated office problem (for example, an office DNS or printer issue).
4. Within a few seconds, the integration bridge automatically creates and tracks the corresponding support request inside AIIT (`http://127.0.0.1:3120/app`).

---

## Helpful Terminal Commands (If You Ever Restart Your Mac)

Run these from `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`:

- **Check live health of both apps:** `sh bridge/socc-aiit-ctl.sh status`
- **Reset back to a completely clean 0-request state anytime:** `sh bridge/socc-aiit-ctl.sh prepare-manual`
- **Stop both apps cleanly:** `sh bridge/socc-aiit-ctl.sh stop`
