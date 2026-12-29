# Ask AIIT conversational redesign

25 November 2026, Asia/Dhaka. The owner found that Ask AIIT looked like a chat over a technical form. It displayed a category, required connection and location fields, long instructions and a separate request panel. A support suggestion could also be labeled “Problem Solved.”

The new screen uses one composer, short replies and an expandable request summary. The employee can type a problem, answer one necessary question at a time, and use in-chat actions to check a fix or ask for help. Employee and customer dashboards retain their existing layouts.

## Screenshots

| Surface | Before | After |
| --- | --- | --- |
| Desktop | [Form-heavy baseline](screenshots/before-desktop.png) | [New conversation](screenshots/after-desktop.png) |
| Mobile | [Baseline](screenshots/before-mobile.png) | [Bangla conversation](screenshots/after-mobile-bangla.png) |
| Tablet | | [Conversation](screenshots/after-tablet.png) |

[One required question](screenshots/after-question-desktop.png) · [Verified repair ready for confirmation](screenshots/after-verified-dns.png)

## Workflow and safeguards

- The assistant uses existing catalog classification and asks only for required inputs that were not already established. It asks connection type and location separately. Confirmed options use the existing stored enums. Unspecified locations are recorded as unspecified. When a specialized option is unknown, the chat collects the details needed by the existing IT Support category. Its approval policy still applies.
- The active conversation and draft survive reload in the same browser tab and signed-in account. Closing the tab or signing out clears that local context. The request and its attachments remain in AIIT. Starting a new conversation is explicit, and previous requests can be opened in Ask AIIT from their details.
- Enter sends and Shift+Enter inserts a line break. The composer prevents duplicate clicks while an operation is pending. If a create response is ambiguous, the employee checks My requests before retrying. Typed follow-ups stay in the same conversation. Contact IT Support reopens a pending confirmation through the existing workflow or adds a message to a request already in progress.
- The existing upload endpoint, size limit and access checks apply when attaching a file to an owned, open request. Closing or reopening from a quick reply includes the live status and update timestamp. A stale action receives a conflict response and reloads the current status.
- The pending status is “Ready for you to check.” The chat displays a short suggested step, or a check prompt after verified recovery. It doesn’t close a request without employee confirmation or run a separate manual step for a verified DNS repair.

## Isolated owner preview

Open the [AIIT preview](http://127.0.0.1:13420/app) and the [synthetic office panel](http://127.0.0.1:17370). Use the existing fictional office sign-in. The older owner bridge remains paused and the automatic synthetic generator is off. Earlier previews and records were preserved.

1. Open Ask AIIT and describe a connection problem in your own words.
2. Answer the question AIIT asks. Refresh midway through and return to Ask AIIT to continue.
3. Try a follow-up and check whether it stays with the same request. Open My requests and try continuing one of them in Ask AIIT.
4. Switch to বাংলা, start a new conversation and request a monitor. Check that the request still follows the existing equipment approval workflow.
5. In the isolated SOCC, create a confirmed office DNS fault. After recovery, open the notification and continue the request in Ask AIIT. Check the result before choosing whether it works.

## Limitations

Conversation matching is deterministic and uses approved fixtures. It has no live language model or arbitrary troubleshooting dialogue. Some replies and specialized options are intentionally limited, and longer technical guidance remains in the request details. The mobile summary expands to expose request and attachment actions. Same-tab local history is not a synced transcript across devices. Unknown data uses existing IT Support fields and workflow. Native Bangla review, human usability acceptance and independent review remain pending.

[Browser evidence and regression commands](VERIFICATION.md)
