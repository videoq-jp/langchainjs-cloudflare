# Upstream port tracking

Reference: `upstream/langchain-cloudflare` (git submodule). The gitlink pins the
reviewed source, not a claim that every upstream feature has already been ported.
This is a hand-maintained TypeScript port, following the langchainjs-postgres model.

## Completion criteria

All public integrations in the pinned upstream must have a documented TypeScript
counterpart, meaningful behavior tests, runnable examples, and an explicit record
of intentional language/runtime differences. CI must typecheck, test, build, check
the submodule, and exercise the packed ESM/CJS package. Workers-native paths need
workerd verification; REST paths need request/response contract tests. Mock tests
do not prove live service compatibility. Release readiness requires auditing the
upstream tests against the port, not only passing our own tests.

| Python integration                                | TypeScript module                  | Status                                                                                                                                                      |
| ------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatCloudflareWorkersAI / model behavior registry | chat_models.ts                     | Initial native chat/tool/stream implementation and model registry; structured-output modes and parsing validation implemented; full upstream parity pending |
| CloudflareWorkersAIEmbeddings                     | embeddings.ts                      | Initial implementation; contract tests passing; workerd/live validation pending                                                                             |
| CloudflareVectorize                               | vectorstores.ts                    | Core CRUD/search, D1 text storage and REST administration implemented; full parity pending                                                                  |
| CloudflareWorkersAIReranker                       | rerankers.ts                       | Implemented with binding/REST transport; basic contract tests passing                                                                                       |
| CloudflareAISearchRetriever                       | retrievers.ts                      | Implemented with binding/REST transport and option mapping; basic contract tests passing                                                                    |
| CloudflareBrowserRunLoader / Tool                 | loaders.ts                         | Pending                                                                                                                                                     |
| CloudflareWorkersAIDecisionModel                  | decision_models.ts                 | Pending                                                                                                                                                     |
| CloudflareWorkersAIExtractionModel                | extraction_models.ts               | Pending                                                                                                                                                     |
| D1 checkpoint savers (REST and Workers)           | checkpoint.ts                      | Pending                                                                                                                                                     |
| CloudflareVectorizeBaseStore                      | store.ts                           | Pending                                                                                                                                                     |
| Binding response/payload conversions              | transport.ts and binding utilities | Initial AI transport only                                                                                                                                   |

## Process

1. Initialize with `git submodule update --init --recursive`.
2. `npm run check:upstream` validates the pinned checkout.
3. `npm run diff:upstream` fetches upstream and reports changes across all three
   upstream packages, including tests (which can reveal behavioral changes).
4. Review changes, port behavior and tests, update this matrix and examples.
5. Advance the gitlink only after recording what changed and verifying the port.

## Design boundaries

Use LangChain.js BaseChatModel, Embeddings, VectorStore, BaseRetriever and
LangGraph saver/store interfaces. Do not subclass ChatOpenAI to override its
internal request methods. Support both native Cloudflare bindings and REST where
upstream does. Keep VideoQ business rules, billing, authorization leases and
citation policy outside this package. Do not promise strict schema enforcement
where upstream uses JSON-only generation plus application-side validation.

## Current evidence and differences

- `tests/structured-output.test.ts`: JSON mode, native schema mode, named tool,
  validation failures, raw parsing errors, provider error propagation. Zod and
  Standard Schema transforms still need dedicated contract coverage.
- `tests/vectorstores.test.ts`: SQLite-backed D1 test adapter (real SQL), Vectorize
  test binding, D1 text CRUD, namespace propagation, array metadata queries, V2
  REST NDJSON, invalid IDs and bounded polling. This is not workerd/live evidence.
- `tests/retrieval.test.ts`: AI Search deep merge and canonical citation metadata,
  namespace REST paths, reranker sorting and document immutability, D1 REST batch.
- `npm run test:package`: clean installed tarball, ESM/CJS execution and NodeNext
  declaration resolution for `.mts`/`.cts`. Dependency declaration checking uses
  `skipLibCheck`; strict checking of dependency declarations remains unverified.
- Development tests use Node's SQLite module and require Node >=22.13. Package
  runtime targets Node >=20 and Workers; Workers compatibility is not proven yet.
- Python sync/async pairs map to a single Promise API using camelCase TS names.
- Vectorize metadata/value queries cap `topK` at 20 while respecting smaller `k`.
  Upstream currently requests 20 unconditionally for that mode; this is an
  intentional TS correction. Queries otherwise accept `k` from 1 through 100.
- Vectorize without D1 returns empty `pageContent`, matching the upstream split
  between vectors/metadata and D1 full text. No hidden metadata text duplication.
- JSON output is always validated locally; this is stricter than upstream's
  plain-dictionary JSON parser. `strict: true` is rejected because server-side
  strict enforcement cannot be guaranteed uniformly across models.
- Vectorize administration is REST-only; native bindings expose data operations.
  Mutation polling currently fails on provider errors rather than retrying. Each
  polling request has an abortable deadline bounded by the overall wait budget.
