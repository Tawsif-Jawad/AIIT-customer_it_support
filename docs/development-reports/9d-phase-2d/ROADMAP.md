# Milestone 9D roadmap after Phase 2D

Phase 2D is **BLOCKED** with zero repair dispatches. Do these in order before reauthorizing the trial:

1. **Owner policy decision.** Define who may authorize a repair on a HIGH-severity incident, for example a CTO or a named reviewer. Decide whether the approver must differ from the requester. Only after that, enforce separation of duties for terminal approvals and seed second approvers in the tests.
2. **Bounded cleanup runbook.** A new reviewed version must bind the mount ID, device number and directory inode, and a signed manifest of disposable files with owner, age, count and byte limits. It must also unlink by file descriptor and report per-file partial failures. The disabled `1.1.0` pilot schema is the starting point. The owner must authorize this version explicitly, because the Phase 2D authorization names `1.0.0` only.
3. **Repair lifecycle states** on the proactive incident: recommended, awaiting authorization, authorized, queued, executing, awaiting verification, recovered, failed, inconclusive and IT required. A command that succeeds without recovering must not count as successful.
4. **Read-only integrity diagnostic** that hashes protected sentinel paths outside the scope.
5. **Then one dispatch** on the isolated lab endpoint. Collect fresh sealed evidence before and after, and verify with the employee and IT portals.
6. **Native interruption tests** on the lab VM, using read-only diagnostics only.
7. The Gemini (one request) and Windows gates are unchanged and need separate authorization.

[Phase 2D report](PHASE_2D_VALIDATION_REPORT.md) · [Master roadmap](../../ROADMAP.md)
