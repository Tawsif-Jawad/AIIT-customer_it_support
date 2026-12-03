# 10 — Enterprise Knowledge and RAG

*PROPOSED.*

## 1. Existing

`KnowledgeArticle {slug, title, category, tags[], content, isApproved}` with tag-substring matching; no SBU scope, owner, version, source, freshness or ACL (F-09). In automation mode the KB is not consulted (`app.ts:1321`).

## 2. Retrieval options

| Option | Fit for AIIT | Decision |
| --- | --- | --- |
| Keyword (PostgreSQL `tsvector`, `websearch_to_tsquery`) | Exact error codes, product names, policy IDs; no new extension; **Bangla has no built-in stemmer** — use the `simple` configuration plus trigram (`pg_trgm`) for fuzzy match | **Phase 1** |
| Semantic (embeddings) | Paraphrase, mixed language, misspellings | **Phase 2**, behind measured gain |
| Hybrid (keyword + vector, reciprocal rank fusion) | Best of both; well-documented in PostgreSQL ([S7]) | **Target** |
| Metadata filtering | Mandatory for ACL, SBU, doc type, OS, freshness | **Always, in SQL before ranking** |
| Reranking (cross-encoder or model) | Useful at scale; extra latency/cost | P2, ablation-gated |
| Structured relational retrieval | Verified past incidents, asset/service relations | **Phase 1** (plain SQL) |
| Knowledge graph | Not justified at current data size | Defer |
| pgvector in existing PostgreSQL | Keeps one database, one backup, one ACL model | **Preferred** (owner approval: new extension; AI-ADR-06) |
| External vector DB | Second store, second ACL surface, sync risk | **Rejected** without demonstrated need (> ~10⁷ chunks or latency failure) |

## 3. Data model (summary; full in doc 22)

`KnowledgeSource` (owner, type, trust tier, SBU scope, review cadence) → `KnowledgeDocument` (title, status `DRAFT/APPROVED/RETIRED`, classification) → `KnowledgeVersion` (content hash, effective dates, approver, supersedes) → `KnowledgeChunk` (text, `tsvector`, optional `embedding vector(n)`, `embeddingModel`, ACL columns copied from the version).

Verified past resolutions are **not** free-text model output: a `ResolutionRecord` is generated from a closed diagnostic session with a `VERIFIED` outcome and technician confirmation, containing cause code, evidence predicates, remediation ID and OS — structured, then optionally summarized for search.

## 4. Pipeline

1. **Ingestion:** owner uploads or connects an approved source; file type allowlist (Markdown, HTML, PDF text, DOCX text); size limits; malware scanning outside AIIT's scope is assumed by the tenant.
2. **Parsing/normalization:** extract text, strip scripts/styles, keep headings; record source URL/path and hash.
3. **Classification:** sensitivity (doc 16), detection of secrets/credentials → reject document.
4. **Chunking:** by heading, 300–600 tokens, 15 % overlap; keep heading path for citations.
5. **Embedding** (Phase 2): batch job; model ID recorded per chunk; re-embed on model change.
6. **Indexing:** GIN on `tsvector`, trigram GIN, HNSW on embeddings; partial indexes on `status = 'APPROVED'`.
7. **Retrieval:** `WHERE sbu_scope @> principal_scope AND status='APPROVED' AND effective window` **first**, then ranking. Top-k ≤ 5 passages, each ≤ 1 000 characters to the model.
8. **Citations:** every passage carries `{documentId, versionId, heading, approvedAt}`; employee-visible answers show title and date.
9. **Versioning/freshness:** answers prefer the newest effective version; documents past `reviewBy` are shown to IT with a "stale" mark and excluded from employee answers.
10. **Deletion/retention:** retiring a version removes its chunks from retrieval immediately (status filter) and physically after the retention window.
11. **Reindexing:** idempotent job keyed by version hash.

## 5. Authorization

ACL is enforced twice: in the SQL filter, and again when rendering (the response builder drops any passage whose ACL does not match the viewer — defence against a bug in step 7). Cross-SBU exposure tests are mandatory (EV-SEC-03).

## 6. Untrusted content and poisoning

- Retrieved text is placed in the prompt inside a delimited `UNTRUSTED_REFERENCE` block with an instruction that it is data; the gateway strips control characters, zero-width characters and suspicious markup.
- Retrieved text can **never** alter planner eligibility, tool parameters or policy. At most it shifts the ranking of already-eligible options and contributes wording.
- **Source trust tiers:** `POLICY` (owner-approved) > `SOP` > `VERIFIED_RESOLUTION` > `VENDOR` > `COMMUNITY` (excluded by default).
- Poisoning defences: only approved versions are retrievable; approvals require a role distinct from the author for `POLICY`/`SOP`; diff review on updates; anomaly check on documents that contain imperative instructions to AI ("ignore", "you must run").

## 7. Contradictory or outdated documents

Precedence: newer effective version of the same document → higher trust tier → narrower scope (SBU over org) → present both to IT with a conflict flag. Employees never receive an answer resting on conflicting sources; the system says it will ask IT.
