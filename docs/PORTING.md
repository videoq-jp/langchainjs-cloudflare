# Upstream port tracking

Reference: `upstream/langchain-cloudflare` (git submodule). The gitlink pins the
reviewed source. Public integration correspondence and runtime differences are
recorded in [UPSTREAM-MAP.md](UPSTREAM-MAP.md).
This is a hand-maintained TypeScript port, following the langchainjs-postgres model.

## Completion criteria

All public integrations in the pinned upstream must have a documented TypeScript
counterpart, meaningful behavior tests, runnable examples, and an explicit record
of intentional language/runtime differences. CI must typecheck, test, build, check
the submodule, and exercise the packed ESM/CJS package. Workers-native paths need
workerd verification; REST paths need request/response contract tests. Mock tests
do not prove live service compatibility. Release readiness requires auditing the
upstream tests against the port, not only passing our own tests.

| Python integration                                | TypeScript module                  | Status                                                                                                                                  |
| ------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| ChatCloudflareWorkersAI / model behavior registry | chat_models.ts                     | Native tools/stream/schema, Gateway routes and Auto Router implemented; Python registry differential tests and real agent tests passing |
| CloudflareWorkersAIEmbeddings                     | embeddings.ts                      | Binding/REST implementation and contract tests passing; local workerd RPC verified; no hosted-service claim                             |
| CloudflareVectorize                               | vectorstores.ts                    | CRUD/search, D1 storage/lifecycle, metadata/admin operations and bounded waits implemented and tested                                   |
| CloudflareWorkersAIReranker                       | rerankers.ts                       | Implemented with binding/REST transport; basic contract tests passing                                                                   |
| CloudflareAISearchRetriever                       | retrievers.ts                      | Implemented with binding/REST transport and option mapping; basic contract tests passing                                                |
| CloudflareBrowserRunLoader / Tool                 | loaders.ts                         | Implemented markdown/content/scrape/crawl loader and tools; binding/REST tests and workerd RPC verified                                 |
| CloudflareWorkersAIDecisionModel                  | native_models.ts                   | Native API, mixed schemas and output-validation histories implemented; real provider/tool strategy agents passing                       |
| CloudflareWorkersAIExtractionModel                | native_models.ts                   | Native API and mixed schemas implemented; Python compiler differential tests and companion validation passing                           |
| D1 checkpoint savers (REST and Workers)           | checkpoint.ts                      | Implemented JS serializer schema, write ordering and real LangGraph interrupt/resume; SQLite and workerd D1 verified                    |
| CloudflareVectorizeBaseStore                      | store.ts                           | Implemented batch/get/put/delete/search; bounded candidate search and namespace enumeration limitations documented                      |
| Binding response/payload conversions              | transport.ts and binding utilities | Native JS bindings need no Python FFI conversions; transport/gateway and response normalization covered                                 |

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
  validation failures, raw parsing errors, provider error propagation. Zod string transformations and asynchronous Standard
  Schema validation are exercised in dedicated tests.
- `tests/vectorstores.test.ts`: SQLite-backed D1 test adapter (real SQL), Vectorize
  test binding, D1 text CRUD, namespace propagation, array metadata queries, V2
  REST NDJSON, invalid IDs and bounded polling. This is not workerd/live evidence.
- `tests/retrieval.test.ts`: AI Search deep merge and canonical citation metadata,
  namespace REST paths, reranker sorting and document immutability, D1 REST batch.
- `npm run test:package`: clean installed tarball, ESM/CJS execution and NodeNext
  declaration resolution for `.mts`/`.cts`, including dependency declarations without
  `skipLibCheck`. The consumer needs `ESNext.Disposable` in its TypeScript libs
  because LangChain Core declarations use `Symbol.asyncDispose`.
- Development tests use Node's SQLite module and require Node >=22.13. Package
  runtime targets Node >=20 and Workers; the workerd integration test is recorded below.
- Python sync/async pairs map to a single Promise API using camelCase TS names.
- Vectorize V2 metadata/value queries cap `topK` at 50 while respecting smaller `k`.
  This follows the [current service limits](https://developers.cloudflare.com/vectorize/platform/limits/)
  (checked 2026-12-05 JST), including both indexed and all metadata modes.
  The pinned Python source requests 20 unconditionally for all-metadata/value mode;
  the TS integration intentionally follows the V2 service limit instead.
  Queries without metadata/values accept `k` from 1 through 100.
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

## Further intentional differences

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
  retains its conservative 20-candidate application budget, so it is not an exhaustive
  namespace scan. Failures propagate rather than upstream batch's silent `None`.
  `index: false` uses an embedded placeholder, matching upstream. IDs hash a canonical JSON namespace/key tuple and persist namespace labels
  separately to prevent slash/colon delimiter collisions. This intentionally
  differs from Python ID derivation and does not read existing Python memory IDs.
- Native structured output supports JSON Schema/Zod/Standard Schema in place of
  Pydantic, validates locally, preserves missing/null values, and requires explicit
  companions for mixed extraction/decision schemas. The native chat adapter
  accepts output-schema validation histories and rejects application-tool history.
  Embedded image validation, gateway routing, stream boundary errors/cancellation
  and REST administrative operations have regression coverage. Full source/test
  responsibility correspondence is recorded in UPSTREAM-MAP.md.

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

## Differential and interoperability checks

`tests/fixtures/upstream-contracts.json` is generated by executing selected AST
nodes from the **pinned Python source**, with their real Pydantic dependency. The
exporter does not import the full upstream package or access Cloudflare services.
It captures 14 model-family/route cases and 8 native schema success/error cases.
`tests/upstream-contracts.test.ts` checks those outputs against the TS implementation
and checks the fixture's upstream commit. CI regenerates the fixtures and rejects
changes to the committed result. These contracts cover those definitions, not the
whole upstream test suite.

Regenerate with:

```sh
uv run --python 3.12 --with pydantic==2.13.4 scripts/export-upstream-contracts.py
```

Additional checks:

- `tests/chat-parity.test.ts`: dynamic/Auto Router validation, endpoint formats,
  session/gateway headers, resolved/unknown model identities, raw binding responses,
  reasoning replay, inline/forced tool formats and streaming usage aggregation.
- `tests/native-agents.test.ts`: output-validation history, application-history
  rejection, per-wrapper threshold/companion and embedded user images.
- `tests/agents.test.ts`: real LangChain agent tool loop, native provider/tool
  strategies, Zod validation/transforms, system-message merging and credential
  omission from JSON serialization and Node inspection. Native provider strategy
  requires `providerStrategy({ schema, strict: false })`, since native decoding is
  locally validated rather than provider-strict.
- `npm run typecheck:contracts`: actual `@cloudflare/workers-types` AI, Vectorize,
  D1, Browser Run and AI Search bindings assign without consumer casts. Vectorize
  input vectors require values; result vectors may omit values or use typed arrays.

## Upstream update reporting

The daily workflow fetches upstream and reports changes across all three packages,
including source, tests and documentation. Relevant changes create or refresh one
`upstream` review issue in a separate job with scoped issue-writing permission.
The checked-out gitlink is never automatically advanced: review, fixture regeneration
and all compatibility checks must precede an update. `check:upstream` rejects a
missing, mismatched or dirty reference checkout.

## Completion verification checklist

- All public integrations have TypeScript implementations, behavior tests, an API
  guide and typed examples; `tests/public-api.test.ts` checks the export surface.
- Source/test-group correspondence is reviewed in `UPSTREAM-MAP.md`; applicable
  differences are explicit rather than hidden compatibility hacks.
- Unit/contract tests, source/binding/example types, workerd RPC/D1/graph execution,
  packed ESM/CJS runtime and strict consumer declarations are verification gates.
- The actual GitHub CI passed at `1ee5f1c`; subsequent runtime/administrative
  additions must pass those same gates before the implementation is finalized.
- The actual Upstream Sync workflow run `47164314353` succeeded on `1ee5f1c`:
  pinned/latest were equal, so the issue-reporting job was correctly skipped.
- npm publication and hosted inference are not performed by these verification
  commands. No paid service call is needed to reproduce the local checks.
