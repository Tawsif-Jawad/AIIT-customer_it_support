# 06 — Diagnostic Reasoning Design

*PROPOSED.* Replaces regex → fixed set (F-05) with an evidence-driven loop that still runs when the model is off.

## 1. Pipeline

| Step | Owner | Deterministic part | Optional model part |
| --- | --- | --- | --- |
| 1 Problem interpretation | Language interpreter | Keyword classifier (existing) produces a baseline symptom set | Multi-label `SymptomSet` from redacted text |
| 2 Context retrieval | Orchestrator | Device, OS, assignment, open incidents, recent observations (<15 min), SBU outage status | Knowledge passages (cited, untrusted) |
| 3 Hypothesis generation | Planner | Catalog lookup: every cause linked to any observed symptom, with prior weight | Re-rank; may flag `OUT_OF_CATALOG` (forces human review, never invents a cause ID) |
| 4 Evidence requirements | Catalog | Each cause lists confirming/refuting predicates and the tools that produce them | — |
| 5 Tool selection | Planner | Eligibility via policy; scoring (doc 07 §6) | Re-rank among offered aliases |
| 6 Evidence collection | Terminal service | Signed, bounded execution (existing) | — |
| 7 Evidence interpretation | Normalizer | Parsers → typed `Observation`s with provenance | — (raw output never sent) |
| 8 Hypothesis refinement | Assessor | Predicate evaluation: `SUPPORTED`, `REFUTED`, `UNTESTED` | Proposals that must cite observation IDs |
| 9 Root cause determination | Assessor | Rules in doc 14 §3 | — |
| 10 Uncertainty evaluation | Assessor | Evidence-state label | — |
| 11 Remediation planning | Remediation planner | Cause → registered repair with preconditions | Explanation text |
| 12 Verify or escalate | Orchestrator + verifier | Termination rules (§4) | Employee-facing summary |

## 2. Diagnostic state (*PROPOSED* type)

```ts
type EvidenceId = `obs_${string}`;
interface DiagnosticState {
  sessionId: string; sbuId: string; ticketId: string | null; incidentId: string | null;
  deviceId: string | null; requesterId: string | null;
  catalogVersion: string; registryDigest: string; policyVersion: string;
  status: 'OPEN' | 'COLLECTING' | 'ASSESSING' | 'AWAITING_EMPLOYEE' | 'AWAITING_APPROVAL'
        | 'REMEDIATING' | 'VERIFYING' | 'RESOLVED' | 'ESCALATED' | 'ABANDONED' | 'NEEDS_REVIEW';
  symptoms: Array<{ code: SymptomCode; source: 'EMPLOYEE' | 'TELEMETRY' | 'TECHNICIAN' | 'MODEL_INTERPRETATION'; text?: never }>;
  facts: Array<{ id: EvidenceId; predicate: string; value: unknown; jobId: string | null;
                 sampleId: string | null; deviceId: string; observedAt: string; provenance: 'SEALED' | 'AUTHENTICATED' | 'EMPLOYEE_REPORTED' }>;
  hypotheses: Array<{ causeCode: CauseCode; status: 'CANDIDATE' | 'SUPPORTED' | 'REFUTED' | 'CONFIRMED';
                      supporting: EvidenceId[]; contradicting: EvidenceId[]; missing: PredicateId[];
                      origin: 'CATALOG' | 'MODEL_RERANK' }>;
  executed: Array<{ toolId: string; version: string; paramsDigest: string; jobId: string; at: string }>;
  pendingAuthorization: { approvalId: string; action: string } | null;
  budgets: { steps: { used: number; max: 8 }; toolRuns: { used: number; max: 6 };
             modelCalls: { used: number; max: 4 }; tokens: { used: number; max: 12000 }; wallClockMs: { deadline: string } };
  decisions: Array<{ at: string; kind: 'ASK' | 'RETRIEVE' | 'RUN' | 'REQUEST_APPROVAL' | 'PROPOSE_REPAIR' | 'ESCALATE' | 'STOP';
                     reasonCode: string; actor: 'PLANNER' | 'MODEL_ADVISED' | 'HUMAN'; inferenceId?: string }>;
  termination: null | { reason: TerminationReason; at: string };
}
```

Rules that make the state trustworthy:

- `facts` are written **only** by the normalizer (from a job or sample with matching `deviceId` and provenance) or by an authenticated human. A model cannot write a fact.
- `hypotheses[].supporting` must reference existing `facts` whose predicates the catalog associates with that cause; otherwise the update is rejected.
- `symptoms[].source = 'MODEL_INTERPRETATION'` symptoms are hypotheses about the text, not facts about the device.
- The `decisions` log is the audit trail. It stores reason codes and evidence references — never the model's private chain of thought.

## 3. Hypothesis catalog (*PROPOSED* format, excerpt)

```yaml
catalog: aiit-diagnostic-catalog
version: 1.0.0
causes:
  DNS_RESOLUTION_FAILURE:
    symptoms: [NETWORK_PARTIAL, WEBSITES_UNREACHABLE, EMAIL_DISCONNECTED]
    prior: 0.25           # replaced by measured frequency once data exists
    confirm: [dns.resolve_approved_name == FAIL, gateway.reachable == OK]
    refute:  [dns.resolve_approved_name == OK]
    tools:   [diag.network.dns_resolution, diag.windows.dns_resolution]
    remediation: [repair.network.flush_dns@1.0.0]
  LINK_OR_GATEWAY_DOWN:
    symptoms: [NETWORK_DOWN, NETWORK_PARTIAL]
    confirm: [adapter.link == DOWN] ; [gateway.reachable == FAIL]
    refute:  [gateway.reachable == OK]
    tools:   [diag.network.adapter_status, diag.network.gateway_connectivity]
    remediation: []       # physical/infra → escalate
  LOW_STORAGE: { ... existing storage logic expressed as predicates ... }
```

The catalog is reviewed like code, carries a digest recorded in every session, and is the main way the system "learns" (doc 29 §3).

## 4. Termination and loop safety

| Condition | Result |
| --- | --- |
| One hypothesis `CONFIRMED` and all higher-prior competitors `REFUTED` | Stop → remediation planning |
| Step, tool or model budget exhausted | Stop → escalate with evidence summary |
| No eligible action can change any `UNTESTED` predicate | Stop → `INSUFFICIENT_EVIDENCE` → escalate |
| Same tool + same parameter digest within its freshness window | **Blocked** (redundant) |
| Model proposes an action already rejected twice in this session | Ignore model; planner fallback |
| Hypothesis set unchanged after two consecutive tool runs | Stop (no information gain) |
| Device offline, emergency stop, policy denial | Stop → escalate / wait state with timer |
| Contradictory confirmed facts (e.g. DNS OK and DNS FAIL within 2 min) | Mark `CONTRADICTORY`, re-run once, then escalate |

**Circular reasoning detection:** a hypothesis may not cite as support a fact that was produced *because of* that hypothesis's own prediction unless the fact is a fresh, independent observation (different tool or later sample). **Unsupported conclusion detection:** the assessor rejects any model update whose cited IDs do not exist, are stale, belong to another device, or are irrelevant predicates for that cause.

## 5. Multiple simultaneous problems

- Symptoms are a **set**. The planner keeps independent hypothesis groups when their evidence predicates do not overlap (e.g. `PRINTER_QUEUE_STUCK` and `LOW_STORAGE`).
- Shared-dependency check first: if several symptoms are explained by one cause (DNS failure explains web + email), prefer the single-cause explanation only when its predicates are confirmed (parsimony is a ranking prior, not proof).
- Each confirmed cause yields its own remediation proposal and verification; the session resolves only when all reported symptoms are verified or explicitly handed to IT.
- If an SBU-level incident is open for a shared dependency (doc 09), the session links to it and suppresses device-level repair.

## 6. Unfamiliar combinations

Generalization comes from **composing** catalog causes rather than matching whole scenarios. When the text describes something that maps to no catalog symptom, the interpreter emits `UNMAPPED` with the closest symptom codes; the planner runs the generic health bundle (OS info, uptime, CPU/memory, storage, connectivity) once, and if no cause becomes `SUPPORTED`, escalates with collected evidence. The model may flag `OUT_OF_CATALOG`; technicians resolving such cases feed the catalog review queue.
