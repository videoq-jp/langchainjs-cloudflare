# Upstream correspondence audit

Reference: `cloudflare/langchain-cloudflare` at
`e52f39b35154d7a4f69506911ba0882be146c7b5`, recorded by the git submodule. This
matrix records the review of source responsibilities and upstream unit-test groups.
It does not assert that Python test counts translate one-for-one to TypeScript,
or that mocked model responses prove hosted-model quality.

## Release baseline

npm releases use independent SemVer so TypeScript fixes can be released without
waiting for a Python release. The initial npm `0.1.0` port references:

| Python distribution                  | Version at the pinned commit |
| ------------------------------------ | ---------------------------- |
| `langchain-cloudflare`               | `0.4.4`                      |
| `langgraph-checkpoint-cloudflare-d1` | `0.1.6`                      |
| `langmem-cloudflare-vectorize`       | `0.1.2`                      |

For each upstream sync, update this table and the submodule together, rerun the
Python differential, binding, workerd and packaged consumer checks, and record
the changes and any remaining gaps in the changelog. This table identifies the
reference baseline; the matrix below describes tested behavior and differences.
The project is an unofficial port and is not endorsed by Cloudflare.

## Integration and test correspondence

| Upstream responsibility / test group                                                                     | TS implementation and evidence                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `chat_models.py`; `test_chat_models`, `test_chat_model_metadata`                                         | `chat_models.ts`, `model-behavior.ts`, `transport.ts`; chat, parity, message, stream and structured-output tests. Native/compatible endpoints, model routing/session options, family registry, messages, reasoning, tool formats, schemas, usage and errors reviewed. Registry outputs are differential-tested against Python. |
| `embeddings.py`; `test_embeddings`, `test_embeddinggemma2`                                               | `embeddings.ts`; batching, newline policy, Gemma/legacy inputs, output order/count/dimensions, native/REST and empty/malformed cases. Actual AI binding type and workerd RPC checked.                                                                                                                                          |
| `vectorstores.py`; `test_vectorstores`                                                                   | `vectorstores.ts`, `d1.ts`; vector/D1 CRUD, namespaces, result metadata, SQL parameterization and array filters, NDJSON REST, admin endpoints, D1 index lifecycle, metadata indexes and bounded waits. Real SQLite and workerd D1 checked.                                                                                     |
| `rerankers.py`; `test_rerankers`                                                                         | `rerankers.ts`; raw/document inputs, contexts/top-k, indexed scores, descending ranking and immutable compression; shared native/REST envelope transport.                                                                                                                                                                      |
| `retrievers.py`; `test_retrievers`                                                                       | `retrievers.ts`; namespace endpoints, typed options/raw deep merge, defaults/per-call result limits, chunk mapping and canonical citation metadata. Official instance binding type checked.                                                                                                                                    |
| `loaders.py`; `test_browser_run`                                                                         | `loaders.ts`; shared navigation parameters, markdown/content/scrape/crawl ingestion, tool modes, JSON/binary envelope distinctions, polling/page cursors, REST-only options and deadlines; Browser Run binding type and RPC checked.                                                                                           |
| `decision_models.py`, `extraction_models.py`, `_native_models.py`; decision/extraction tests             | `native_models.ts`; native model selectors, payload fields/media boundaries, unmodified result probabilities/spans/confidence/truncation/usage, companion routing and timeout/error behavior. Quality thresholds in upstream test helpers remain application policy.                                                           |
| `_structured_output.py`; `test_native_structured_output`                                                 | `compileNativeSchema`/`withStructuredOutput`; fixed nested objects, refs/recursive rejection, nullable choices, booleans, numeric/date/time/string-list fields, explicit companions, exact answer IDs/type checks and local schema validation. Python compiler success/error fixtures are differential-tested.                 |
| `_native_chat.py`; `test_native_agents`                                                                  | Native schema-bound BaseChatModel; provider/declarative-tool strategy agents, instructions/source separation, embedded images, validation feedback, threshold and credential omission tested. Executable application tools remain unsupported, matching upstream.                                                              |
| `bindings.py`, `_options.py`, `_types.py`; `test_bindings`                                               | JS bindings already use native objects/arrays, so Pyodide FFI conversions are intentionally not exported as redundant no-ops. `transport.ts`, structural binding interfaces and result mappings cover the equivalent behavior; real Cloudflare types and workerd RPC checked.                                                  |
| D1 `__init__.py`, `aio.py`, `worker.py`, `utils.py`; checkpoint-type, list-filtering, utils/worker tests | `checkpoint.ts`/`d1.ts`; one Promise-based saver plus aliases. Typed serializer bytes for each record, pending-write types/order/idempotence, namespace/history/before/filter/limit/delete semantics, REST SQL and actual graph interrupt/resume tested. No Python sync bridging or SQLAlchemy dependency is needed.           |
| `langmem_vectorize_basestore.py`; langmem, worker-binding, namespace-prefix and empty-namespace tests    | `store.ts`; stable identity, get/put/delete/search/batch, namespace label comparison, empty prefix search, indexing paths, creation timestamps, management convenience constructor and failure propagation tested. Upstream's namespace-enumeration and placeholder-index behavior are explicitly retained.                    |
| `test_system_one` and hosted example/test quality helpers                                                | These exercise a specific upstream announcement-extraction application, not a package-exported integration. Its raw evidence fields are preserved; application grouping/qualification and model-quality acceptance criteria are not silently embedded into this generic library.                                               |

## Language/runtime differences

- Python sync/async/Worker methods map to Promise methods and documented camelCase
  names. Pydantic schema validation maps to JSON Schema/Zod/Standard Schema.
- Credentials are explicitly configured rather than read from ambient environment.
  HTTP-client injection maps to `fetch`; Python requests/httpx/SQLAlchemy knobs are
  not copied into a JavaScript API.
- JS checkpoint serializer tables/bytes are separate from Python. This is a
  behavioral port, not a cross-language checkpoint migration tool.
- Memory IDs intentionally use a collision-free JSON tuple, not Python's ambiguous
  delimiters. Existing Python memory IDs need migration before reuse.
- Vectorize metadata candidate caps are enforced, no exhaustive scan is promised,
  and namespace enumeration remains unsupported as it is upstream.
- Local schema validation is stricter for plain JSON Schema objects. Provider-side
  strict enforcement is not promised uniformly across native models. Native
  provider strategy must explicitly set `strict: false`.
- Poll/read deadlines and malformed responses fail explicitly. Batch failures are
  propagated instead of silently replaced with `None`/empty results. D1 transport
  retries are caller-owned; writes are idempotent for safe retry.
- Chat defaults follow upstream (temperature 0.7, maxRetries 2). Other compatible
  sampling parameters pass through `modelKwargs`. Core runnable cancellation,
  callbacks and tracing use LangChain.js's interfaces.

## Verification boundary

Public exports are checked by `tests/public-api.test.ts`. TypeScript examples and
actual Cloudflare binding types compile in `typecheck:contracts`. Real LangChain
agents and LangGraph run locally; workerd executes native RPC test services and
actual D1. REST requests are checked against explicit protocol fixtures; their SQL
is exercised with SQLite where applicable. Packed ESM/CJS artifacts are installed
into a fresh consumer and compiled without `skipLibCheck`.

Hosted Cloudflare provisioning, paid inference, model quality and deployment-specific
credentials are not claimed by these local tests. The complete Python unit suite
is not executed as the TS suite; selected Python definitions generate independently
reviewable differential fixtures. The fixed pin, this correspondence audit and
compatibility tests are the maintenance baseline for upstream updates.
