# Milestone 9D roadmap after Phase 2D.1

1. **Phase 2D.2: one authorized native repair.** The owner must:
   - review and activate `cleanup_approved_temp@1.2.0`;
   - redeploy the lab API and agent image from the reviewed commit;
   - set the HIGH-severity allowlist on the lab instance only;
   - choose a same-unit CTO or explicitly authorize a cross-unit approver;
   - provide a genuine second person as approver.

   Run the [readiness procedure](NATIVE_REPAIR_TRIAL_READINESS.md) no earlier than about 07:35 UTC on 3 December 2026. Exactly one dispatch.
2. **Native interruption tests.** Run API, agent and network interruption on the lab VM using read-only diagnostics.
3. **Integration.** Reconcile with `claude/m9c-integration` (its `1.1.0` pilot and autonomous authorizations) before any merge.
4. **Hardening.** Make atomic `unlinkat` an option through a small native helper. Run the root-only fixture tests (foreign owner, mount crossing) in the lab image.
5. **Unchanged gates.** Windows endpoint acceptance, one authorized Gemini request, native desktop notifications, incident-to-ticket correlation, SLA and audit retention.

[Phase 2D.1 report](PHASE_2D1_SECURITY_HARDENING_REPORT.md) · [Master roadmap](../../ROADMAP.md)
