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
| CloudflareBrowserRunLoader / Tool                 | loaders.ts                         | Implemented markdown/content/scrape/crawl loader and tools; binding/REST tests and workerd RPC verified                                                     |
| CloudflareWorkersAIDecisionModel                  | native_models.ts                   | Native API and mixed schema output implemented; agent-history parity audit pending                                                                          |
| CloudflareWorkersAIExtractionModel                | native_models.ts                   | Native API and mixed schema output implemented; full upstream parity audit pending                                                                          |
| D1 checkpoint savers (REST and Workers)           | checkpoint.ts                      | Implemented JS serializer schema, write ordering and real LangGraph interrupt/resume; SQLite and workerd D1 verified                                        |
| CloudflareVectorizeBaseStore                      | store.ts                           | Implemented batch/get/put/delete/search; bounded candidate search and namespace enumeration limitations documented                                          |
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
  runtime targets Node >=20 and Workers; the workerd integration test is recorded below.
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

## Additional implementation evidence

- `tests/loaders.test.ts`: native Browser Run options/envelopes, scrape groups,
  binary error rejection, accessibility options, REST crawl polling/pagination.
- `tests/checkpoint.test.ts`: JS message serializer, special versus regular write
  retries, ordering, namespaces, history, parents, deletion and a real LangGraph
  interrupt resumed with a fresh D1 saver. Tests use SQLite via the D1 adapter.
- `tests/native_models.test.ts`: Clef/Clairic raw transport and model selectors,
  mixed nested schemas, nullable choices, missing values, local schema validation,
  schema-bound chat usage and pre-inference rejection of unsupported schemas.
- `tests/store.test.ts`: memory values, updates, timestamps, namespaces, filtering,
  nested indexed field paths and batch ordering.
- `npm run test:workers`: bundled code runs in workerd through Miniflare. AI,
  Vectorize and Browser Run are RPC test services, not hosted Cloudflare services.
  D1 is the actual Miniflare D1 implementation. Text storage, memory and LangGraph
  interrupt/resume are exercised in Worker requests, including a second request
  with a fresh Saver. This proves local runtime compatibility, not live service
  or model quality. Miniflare's development dependencies are patched with explicit
  overrides; the full dependency audit was clean when added.

## Further intentional differences and remaining audit

- Browser Run crawl deadline expiry throws rather than returning partial results;
  repeated pagination cursors throw instead of looping indefinitely.
- Browser mode names use camelCase (`accessibilityTree`). Python FFI conversions
  are unnecessary in TS; native JS binding objects are consumed directly.
- JS checkpoints use `langgraph_js_checkpoints` / `langgraph_js_writes` and base64
  encoded serializer bytes. This is not Python checkpoint binary interoperability.
  Three Python saver classes correspond to one Promise-based implementation,
  exported under `CloudflareD1Saver` and compatibility aliases. No application
  authorization leases are included; callers own access control.
- Memory namespace enumeration returns `[]`, matching upstream's limitation. Search
  has at most 20 candidates (Vectorize metadata cap), so it is not an exhaustive
  namespace scan. Failures propagate rather than upstream batch's silent `None`.
  `index: false` uses an embedded placeholder, matching upstream. IDs use the same
  slash-joined namespace/key SHA-256 derivation; avoid slashes in namespace labels.
- Native structured output supports JSON Schema/Zod/Standard Schema in place of
  Pydantic, validates locally, preserves missing/null values, and requires explicit
  companions for mixed extraction/decision schemas. Current native chat adapter
  rejects all tool histories; upstream accepts output-schema validation histories.
  That adapter, native media validation, routing metadata, stream error/cancellation
  edges, Vectorize administration and full upstream test correspondence still need
  a comprehensive audit before calling the port complete.

## Workers graph initialization

When the bundler selects LangGraph's browser entry, initialize its public async
context provider in the Worker entry (and enable `nodejs_compat`):

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
  new AsyncLocalStorage(),
);
```

`tests/workers/entry.ts` demonstrates this. No LangChain internals are patched.
