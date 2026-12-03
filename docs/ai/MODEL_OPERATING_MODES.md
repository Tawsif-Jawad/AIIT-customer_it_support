# Model operating modes

| Mode | Stage 6B.1 behavior |
| --- | --- |
| DETERMINISTIC | Default and sole runtime provider. Existing ticket triage and authorized Automation Engine execution apply. |
| EVALUATION_ONLY | Offline replay or injected test transport, on approved synthetic fixtures only. Outputs are scored and any planner objects are transient. |
| SHADOW | Local fixture-only test of the comparison path. An eventual authorized shadow transport may observe eligible sanitized synthetic tickets. Runtime decisions remain deterministic. |
| CONTROLLED_RECOMMENDATION | Disabled. Configuration for this mode falls back without invoking transport. Operational use requires separate design review and authorization. |

The preparation adapter requires an explicit caller-supplied authorization object, matching test identity and exact fixture digest. Neither a mode string nor an environment variable enables candidates. The trusted caller must load the approved fixtures and control transport registration. New input content under an approved ID is rejected. The candidate path cannot create operational state, and has no API route or worker hook.
