# Milestone 9D roadmap after Phase 2D.2A

1. **Review the candidate** `claude/m9d-2d2a-integration@69524b5`, especially the quarantine design and the decision to ship 9C's pilot 1.1.0 disabled.
2. **Owner decisions:**
   - activate `1.3.0` for the disposable lab only;
   - provision a genuine same-unit CTO (a second person);
   - set the lab-only HIGH-severity allowlist.
3. **Phase 2D.2, one authorized dispatch:**
   - rebuild the image at the activation commit;
   - stage the fault again;
   - wait 24 hours;
   - manifest, request, independent approval, dispatch;
   - automatic verification, plus the SOCC observer.
4. **9C autonomous pilot.** If still wanted, move it onto the 1.3.0 quarantine adapter as a new version under the same autonomous-authorization terms.
5. **Native interruption on a disposable lab.** Agent kill, network cut and PostgreSQL restart during read-only diagnostics.
6. **Unchanged gates:** Windows, one authorized Gemini request, native desktop notifications.

[Phase 2D.2A report](PHASE_2D2A_VALIDATION_REPORT.md) · [Master roadmap](../../ROADMAP.md)
