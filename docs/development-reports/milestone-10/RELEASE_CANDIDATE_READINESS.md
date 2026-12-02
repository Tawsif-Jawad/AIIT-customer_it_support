# Milestone 10 release candidate readiness

Local tag **`m10-rc.1`** identifies the reviewed source and this evidence. Runtime and test changes are in `7540d4d71299c9afdb4b48ce99f2e7973b6864cb`, based on preserved `m9e-phase5-rc.1` at `66aef9d08f7b4d0a2a774b8ae63d16181e298f2e`. Only the fixture launcher and standalone OIDC browser coverage changed. There are no product migration or Windows ZIP changes.

| Level | Verdict |
| --- | --- |
| Isolated demonstration and review | Ready to rehearse with tagged source, local deterministic advice, isolated identities and independently identified native or fixture output. |
| Functional corporate pilot | Pending authorized users and host, Windows native acceptance or owner-approved limited device scope, named operator and scoped operational qualification. |
| Corporate production | Blocked. The actual production PostgreSQL entrypoint refuses startup. Real identity/mail integrations, owned production profile, operational qualification and independent security review remain open. |

Use the [deployment guide](PRODUCTION_DEPLOYMENT_GUIDE.md) and the prior [release baseline](../9e-phase5/RELEASE_CANDIDATE_READINESS.md). For rollback in the isolated profile, quiesce writers and return to the preserved Phase 5 tag using a verified compatible database snapshot. Preserve audit history and review uncertain jobs before reopening intake. No public deployment or main merge occurred.
