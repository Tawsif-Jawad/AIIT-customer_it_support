# Manual Testing Guide and Simple User Guide (simplified UI)

This replaces the click-by-click steps in `10_MANUAL_EMPLOYEE_TESTING_GUIDE.md` (AIIT repository) for the new screens. Accounts and the start command are unchanged.

## Before you start

1. Start the office: `sh scripts/socc-v3-ctl.sh start` (in the SOCC folder). Wait for "Started".
2. Your operator access code is in `data/v3-runtime/operator-token` (or run `sh scripts/socc-v3-ctl.sh copy-token`). Each SOCC copy has its own code.

| What | Address | Sign in with |
|---|---|---|
| Office Control Center (SOCC) | http://127.0.0.1:17651/ | Operator access code |
| Employee 01's computer | http://127.0.0.1:17651/workstation | Nothing |
| Ask AIIT (employee) | http://127.0.0.1:13651/app | Enterprise Sign-In → `employee1@example.test` / `fictional-office-demo` |
| Ask AIIT (IT admin) | http://127.0.0.1:13651/app (private window) | `it1@example.test` / `fictional-office-demo` |

## The main test: Employee 01 can't receive email

1. **Open SOCC** and sign in with the access code. You land on **Home**: 7 employees, all "Working normally".
2. **Optional baseline:** open Employee 01's computer → **Email**. The inbox loads.
3. In SOCC click **Create an IT problem**.
4. Choose **Employee 01** → **Next**.
5. Choose **Cannot receive emails** → **Next**.
6. Read the summary ("Employee 01 will temporarily be unable to receive new emails…") → **Create problem**.
7. Wait 5–20 seconds. You see "Checking that the problem is happening", then **Problem is happening**. If you see "Unable to create problem", the reason is written underneath.
8. Click **Open employee workstation**.
9. Click **Email** (or **Refresh inbox**). You see "We couldn't connect to your email service." Earlier messages stay visible.
10. Click **Get IT Support**. When AIIT workstation embedding is enabled (`AIIT_WORKSTATION_EMBED_ORIGIN=http://127.0.0.1:17651`), the persistent **AIIT — IT Support** window opens directly on Employee 01's desktop (`#support`), signs in via a small office sign-in popup (`employee1@example.test` / `fictional-office-demo`), and pre-fills the plain-language symptom into Ask AIIT without auto-sending it (otherwise, copy the prepared description and open `http://127.0.0.1:13651/app`).
11. Review the prepared symptom in Ask AIIT (or enter `"I cannot receive emails."`) and press **Send**.
12. Within a few seconds SOCC's **Problems** page shows the request number and **Waiting for approval**, and Home counts it under **Active IT requests**.
13. In a private window sign in to AIIT as the IT admin, open the request, and click **Approve repair**.
14. Wait a few seconds for AIIT to say it is fixed.
15. Back on Employee 01's computer, open **Email** again. Messages sent during the outage now appear.
16. In Ask AIIT, Employee 01 clicks **Yes, it works now**.
17. In SOCC open **Problems**: the problem is under "Recently finished" as **Solved by IT Support**.
18. Open **History**: it lists the report, the approval, the repair check and the closed request in order.

## Other things to try

* **My Files:** on Employee 01's computer open **My Files**. Your team folder lists real files; open `team-notes.txt` or `office-contacts.csv`, and try **Download**. "Another team's folder" says Access denied, which is normal.
* **Permission problem:** in SOCC create **Access to the shared folder is denied** for Employee 01, then click **Refresh** in My Files. You see "You don't have permission…". Restore it in **Problems** and refresh again.
* **File server down:** choose **Whole office → Shared files are unavailable**. My Files says the folders are unavailable until you restore it.
* **Office Apps:** opens the document and spreadsheet viewers. Editing is not available.
* **If something stops:** SOCC shows a yellow or red message at the top ("…is not responding"). Restart the office with `sh scripts/socc-v3-ctl.sh stop` then `start`. Data is kept, and problems that were running are ended and checked automatically.

* **Operator restore:** create "Cannot send emails" for Employee 01, try sending from the workstation (it fails), then in **Problems** click **Restore normal operation** and confirm. It is shown as "Restored by an operator", not as an IT Support repair.
* **Unsupported problem:** in step 2, "Outlook profile is damaged (Windows only)" is greyed with the reason.
* **Whole office:** choose **Whole office** in step 1 for email service, shared files or office website outages.
* **Language:** pick বাংলা in the top bar (SOCC) or on the workstation. Both remember the choice.
* **Emergency:** bottom of **Problems** → **Emergency: restore everything** (asks first).
* **Technical staff:** **Advanced Tools** in the menu holds the infrastructure console, raw evidence and the old simulator.

## Simple user guide

**For office managers (SOCC)**
* **Home** shows how many employees are working normally and any current problems.
* **Employees** lists everyone. Only Employee 01 has a computer you can open.
* **Problems** shows what is happening now, who is handling it, and what finished recently. **View details** explains what happened step by step.
* **History** tells the story of every problem in plain words. Use the filters to find one employee, type, date or outcome.
* **Settings** has language, sign-out and links for technical staff.

**For employees (workstation)**
* Click an app on the desktop. **← Home** takes you back.
* If something fails, the message says what went wrong in plain words. Click **Try again** or **Get IT Support**.
* **Get IT Support** is always at the top right.

## Automated checks

```sh
node --test
node scripts/ui/verify-simplified-journey.mjs
node scripts/ui/verify-wizard-catalog-mapping.mjs
node scripts/ui/verify-language-a11y-responsive.mjs
```

The journey and mapping scripts create and undo real problems in the virtual office; run them when nobody else is testing. The Mac has 8 GB of memory: close other heavy apps first.
