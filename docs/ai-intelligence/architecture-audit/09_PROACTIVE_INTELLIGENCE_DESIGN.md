# 09 — Proactive Intelligence and Incident Correlation

*PROPOSED.*

## 1. Classes

| Class | Definition | Default action |
| --- | --- | --- |
| Transient | Single window breach, recovered next window | Record only |
| Sustained degradation | Detector window satisfied (doc 08 §3) | Open device incident; employee notification per policy |
| Recurring | Same fingerprint ≥ 3 × in 7 days on one device | Open/flag recurring incident for IT, no repeated employee alerts |
| Multi-symptom | ≥ 2 anomaly types on one device within 15 min | Single incident with multiple symptoms → one investigation |
| Possible shared incident | Same fingerprint on ≥ N devices (N = max(3, 5 % of active devices in scope)) sharing a dependency within 10 min | Open SBU-level incident for IT; suppress per-device employee alerts; link device incidents |
| Immediate attention | Critical service down on many devices, disk health failure, agent silent on a whole site | IT notification with severity HIGH; never auto-repair |
| Human investigation | Contradictory signals, out-of-catalog | IT queue |

## 2. Fingerprint

`fingerprint = hash(sbuId, signal, detectorVersion, dependencyKey)` where `dependencyKey` is the most specific shared dependency known for the signal: approved DNS server, gateway/site, approved destination, service name, application name. Dependencies come from the **asset and configuration data AIIT already holds** (device SBU, site, configured probe targets) — not from discovery.

## 3. Correlation rules

1. **Never merge on doubt.** Two events merge only if fingerprints match exactly, or if they share a recorded dependency and fall within the time window. Similar-looking but unrelated events stay separate.
2. Device-level incident links to at most one shared incident.
3. Shared incident opens only when the device count threshold is met with fresh samples; it closes when ≥ 80 % of linked devices have recovered for two windows.
4. Recovery detection reuses the hysteresis rule; a recovered incident that recurs within the cooldown reopens instead of creating a new one.

## 4. Alert storm and notification control

| Control | Rule |
| --- | --- |
| Deduplication | One open incident per (device, fingerprint) |
| Employee cooldown | ≤ 1 proactive notification per device per signal per 4 h; ≤ 3 per employee per day |
| Shared-incident suppression | When a shared incident exists, linked employees get one "known issue, IT is working on it" message |
| IT digest | Low-severity device incidents aggregated hourly |
| Rate limit | Global cap per SBU per 10 min; excess queued and summarized |
| Quiet recovery | Recovery messages only if the employee was notified of the opening |

## 5. Anomaly ≠ diagnosis

An `AnomalyEvent` states a measurement crossed a rule. It may trigger a **read-only** investigation session (as storage does today via `MODE_A_AI_AUTOMATIC` diagnostics with `allowAiAutoSelection` and policy checks). Only the assessor's evidence-state labels (doc 14) may be described as a cause, and only `CONFIRMED`/`PROBABLE` states appear in employee messages.

## 6. Prediction

No predictive maintenance claim is made. Disk-health prediction or capacity forecasting is P3 and requires months of per-device history plus a held-out validation showing lead time and precision; until then the UI may say "running low" but never "will fail".
