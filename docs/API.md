# API guide

This is an independent, unofficial TypeScript port of the pinned Cloudflare Python
repository. Imports below come from `@videoq-jp/langchainjs-cloudflare`. Methods
return Promises; Python `a*` duplicates are unnecessary. No OpenAI or
`@langchain/cloudflare` runtime adapter is used.

## Connections and model calls

Workers AI integrations accept `binding: env.AI`, or `accountId` and `apiToken`
for REST. Optional `baseUrl`, `fetch`, `aiGateway`, `sessionId`, and `rejectIfBusy`
configure transport. Credentials are explicit: the library does not read ambient
process environment variables. Chat has the same default temperature (0.7) and
retry count (2) as the reference; use `maxRetries: 0` to disable retries. Only the
initial stream request can retry; an interrupted response is not replayed.

- `ChatCloudflareWorkersAI({ model, ...connection })`: `invoke`, `stream`,
  `streamEvents`, `bindTools`, `withStructuredOutput`. `temperature`, `maxTokens`
  and `modelKwargs` configure model input; per-call `modelKwargs` passes other
  supported sampling parameters. Call cancellation and timeout use LangChain
  runnable config `signal` / `timeout`. Provider reasoning is retained for replay.
- `withStructuredOutput(schema, { method, name, includeRaw })`: JSON Schema, Zod,
  or serializable Standard Schema; methods `functionCalling`, `jsonMode`,
  `jsonSchema`. Schema modes follow the model-family registry. Local validation is
  always applied. `includeRaw` captures parsing errors, not network errors.
  `strict: true` is rejected instead of promising uniform strict decoding.
- `CloudflareWorkersAIEmbeddings`: `embedQuery`, `embedDocuments`; optional
  `model`, `dimensions`, `batchSize` (50), `stripNewLines` (true). EmbeddingGemma 2
  uses `input`/`encoding_format`; older embedding models use `text`. Add the
  model's query/document task prefixes yourself; the library does not infer them.
- `CloudflareWorkersAIReranker`: `rerank(query, documents, { topK,
returnDocuments, signal })`, `compressDocuments(documents, query, { topK,
signal })`. Scores sort descending; documents are returned by default and original input
  documents are not mutated.

Dynamic routes over REST require `endpointFormat: 'openai_compatible'`. Native
bindings use `workers_ai`. Auto Router additionally requires `aiGateway` and
`aigAllowedModels` consisting of Workers AI `@cf/` IDs. `aigSessionId`, `aigTurnId`,
`aigNoSessionAffinity` are Auto Router-only. Gateway timeout/retry headers use
`aigRequestTimeout`, `aigMaxAttempts`, `aigRetryDelay`, `aigBackoff`. A route's name
is `requested_model`, not the serving `model_name`; unknown identity stays null.

## Vectorize and D1

`new CloudflareVectorize(embeddings, options)` accepts `binding: env.VECTORIZE`,
or REST credentials plus `indexName`. Optional `d1` accepts `{ binding: env.DB }`
or D1 REST credentials/databaseId. `tableName` selects full-text storage.

- `addDocuments`, `addTexts`, `addVectors`: optional `ids`, `namespaces`, `upsert`,
  `includeD1`, `wait`. Insert is the default; explicitly choose upsert for updates.
- `similaritySearch`, `similaritySearchWithScore`, `similaritySearchVectorWithScore`:
  filter argument is `{ filter, namespace, returnMetadata, returnValues }`.
  Metadata/value queries cap candidates at 20; other queries cap at 100. Full text
  is read from D1; without D1 the returned `pageContent` is empty.
- `getByIds`, `delete({ ids, includeD1, wait })`, `getIndexInfo`, `waitForMutation`.
  Vectorize mutations are eventually consistent. Waiting is bounded by
  `maxWaitMs` and `pollIntervalMs`. It cannot make Vectorize/D1 a cross-service
  transaction; retries should use stable IDs and explicit upsert.
- D1 helpers: `d1CreateTable`, `d1DropTable`, `d1UpsertTexts`, `d1GetByIds`,
  `d1Delete`, `d1MetadataQuery`. SQL identifiers are validated/quoted and data is
  parameterized; array-valued metadata is queried with SQLite `json_each`.
- REST administration: `createIndex({ dimensions, metric, description, includeD1,
wait })`, `listIndexes`, `getIndex`, `deleteIndex({ includeD1 })`,
  `createMetadataIndex(property, type, { wait })`, `listMetadataIndexes`,
  `deleteMetadataIndex(property, { wait })`. Native bindings cannot administer
  indexes without separate REST credentials and an explicit indexName.

## Retrieval and Browser Run

`CloudflareAISearchRetriever` accepts the dedicated AI Search instance binding
(`env.SEARCH.get(instance)` where appropriate), not `env.AI`. REST uses
`accountId`, `apiToken`, `instanceName`, optional `namespace` (default `default`).
`invoke(query)` follows BaseRetriever; `search(query, { k, signal })` supports
per-call limits. Constructor `k` defaults to 10 and is clamped to 1–50. Typed
retrieval/rewrite/rerank/cache options map to `ai_search_options`; raw
`aiSearchOptions` deep-merges over those fields. Canonical citation metadata takes
precedence over colliding item metadata.

`CloudflareBrowserRunLoader({ urls, mode, ...connection })` provides `load` and
`lazyLoad`. Modes: markdown (default), content, scrape, crawl. Shared navigation
options are `gotoOptions`, `viewport`, `waitForSelector`, `cookies`, `extraHeaders`,
`rejectResourceTypes`. Scrape uses `elements`. Crawl is REST-only and supports
`crawlLimit`, `crawlDepth`, `crawlFormats`, `crawlOptions`, `crawlPollIntervalMs`,
`crawlTimeoutMs`. `browser` selects an alternate runtime over REST. Deadlines and
repeated cursors fail explicitly rather than silently returning partial results.

`CloudflareBrowserRunTool` is a LangChain Tool accepting a URL string. Modes:
markdown, json, links, screenshot, pdf, snapshot, accessibilityTree. Binary outputs
are base64; JSON/HTML error responses are rejected. Mode-specific options include
`jsonPrompt`, `jsonResponseFormat`, `snapshotFormats`, `accessibilityTreeRoot`,
`accessibilityTreeInterestingOnly`. Loader/tool support `requestTimeoutMs`.

## LangGraph persistence

`CloudflareD1Saver({ binding: env.DB })` or D1 REST credentials implements the
LangGraph checkpoint protocol: setup, getTuple, list, put, putWrites, deleteThread,
and inherited graph/delta history operations. `AsyncCloudflareD1Saver` and
`WorkerCloudflareD1Saver` are aliases for the same Promise implementation.

Use a server-authorized `configurable.thread_id`; optional `checkpoint_ns` and
`checkpoint_id` select namespace/history. The saver stores data, not access-control
policy. Tables default to `langgraph_js_checkpoints` and `langgraph_js_writes`;
`tablePrefix` changes the prefix. JS serializer bytes are not interoperable with
Python checkpoint blobs. Tests cover typed messages, retry idempotence, parent
chains, filters and actual graph interruption/resumption.

`new CloudflareVectorizeBaseStore(vectorstore)` implements BaseStore get, put,
delete, search and batch. Semantic search is a bounded Vectorize candidate search,
not exhaustive enumeration. `listNamespaces` returns `[]`, matching upstream.
`index: false` uses a placeholder embedding, also matching upstream. Canonical
JSON namespace/key hashes intentionally fix Python's delimiter collision issue;
existing Python memory IDs are not imported automatically.

`CloudflareVectorizeBaseStore.withCloudflareEmbeddings({ ai, vectorize,
embeddingModel, dimensions, description })` is an explicit REST provisioning helper:
it checks/creates the index and reuses that configured store. `checkIndexExists`
is the pure lookup helper. For an already-provisioned Worker, construct the store
directly to avoid management operations in requests.

## Native decision and extraction models

Clef and Clairic are native typed APIs, not general-purpose chat models:

- `CloudflareWorkersAIDecisionModel({ model, ...connection })` defaults to Clef;
  Clef Flash and Clef Omni are also supported. `evaluate({ state, questions,
images, audio, videos }, signal)` preserves answers, probabilities and usage.
  Audio/video require Omni.
- `CloudflareWorkersAIExtractionModel` uses Clairic.
  `extract({ state, fields, images, reference_date, options }, signal)` preserves
  native spans, confidence, nulls, truncation and usage.
- `withStructuredOutput(schema, { includeRaw, booleanThreshold, extractionModel,
decisionModel })` compiles string/number/date/time/list fields to extraction and
  booleans/enum choices to decisions. Mixed schemas require an explicit companion.
  Nested fixed objects are supported; dynamic dictionaries, recursive schemas,
  object lists and nullable objects are rejected before inference. A boolean is
  true only when its probability is strictly greater than the threshold (0.5).
- Native inputs are text or `{ state, images, audio, videos, reference_date,
options }`. Source text is sent to both stages for mixed schemas: decision does
  not automatically qualify the extracted candidates. For dependent verification,
  call extract first and build decision questions about those candidates yourself.
- Schema-bound agents support provider and declarative output-tool strategies,
  not executable application tools. Use
  `providerStrategy({ schema, strict: false })` for native provider strategy.
  Images in chat input must be embedded base64 data URLs. System instructions are
  kept separate from source facts, and validation feedback reuses original source.

See [the examples](../examples) and [verification record](PORTING.md). Hosted model
quality and deployment-specific credentials/configuration remain application concerns.
