# AIIT project roadmap update for 9D Phase 2B

This is the milestone roadmap update. The existing shared roadmap has concurrent workspace edits and was preserved.

| Priority | Work | Exit evidence |
|---|---|---|
| Current status | 9D Phase 2B reached a signed Linux diagnostic and the repair authorization boundary | Native `ENOSPC` and signed capacity result agree. Automated root-cause and repair recommendation are open. |
| Next development task | Subject to owner approval, build a Windows 10/11 read-only disk diagnostic vertical slice alongside a platform-neutral evidence record. Let IT attach verified findings to high-severity tickets while preserving the autonomous execution guard. | On supported corporate Windows validation hosts, prove managed-agent install, enrollment, signed capacity evidence, mapping to the correct volume, evidence-linked IT escalation, and explicit audit coverage. Run with SOCC integrations disabled. |
| Following | Qualify managed endpoint operations and enterprise transport | Verify certificate and credential rotation, revocation, reconnect, proxy, remote access, and compatibility with managed endpoint security. |
| Following | Qualify Entra ID, AD and network integrations with enterprise owners | Tenant onboarding and delegated scopes proven. Verify DNS, DHCP, VPN, SMB and mail on approved infrastructure. |
| Following | Validate approved recovery in a separately authorized trial | Evidence-linked runbook proposal, independent policy checks, post-action write and capacity evidence, employee confirmation and IT escalation on failure. |
| Parallel tooling maintenance | Correct short-write handling in SOCC lab staging and add regression coverage | Helper returns success only after exact readback. A failed native capacity probe remains observable and repeatable. |
