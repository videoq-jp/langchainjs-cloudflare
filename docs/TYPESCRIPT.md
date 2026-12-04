# TypeScript usage and development

An **unofficial TypeScript port** of
[cloudflare/langchain-cloudflare](https://github.com/cloudflare/langchain-cloudflare)
for LangChain.js and LangGraph. Not affiliated with or endorsed by Cloudflare or
LangChain. This repository follows
[langchainjs-postgres](https://github.com/videoq-jp/langchainjs-postgres)'s approach:
a pinned upstream submodule, hand-maintained TypeScript, and upstream diff tracking.

The 0.1.0 implementation covers the upstream public integrations. Read the
[API guide](../docs/API.md), [upstream correspondence audit](../docs/UPSTREAM-MAP.md) and
[verification record](../docs/PORTING.md) for supported behavior and intentional
language/runtime differences. The package is published on npm with GitHub OIDC;
CI also provides a verified tarball. Install with:

```sh
npm install @videoq-jp/langchainjs-cloudflare @langchain/core @langchain/langgraph-checkpoint
```

## Development

```sh
git clone --recurse-submodules https://github.com/videoq-jp/langchainjs-cloudflare.git
cd langchainjs-cloudflare
npm ci
npm run check:upstream
npm run typecheck
npm run typecheck:contracts
npm test
npm run test:workers
npm run test:package
npm run diff:upstream
```

## Embeddings

```ts
import { CloudflareWorkersAIEmbeddings } from "@videoq-jp/langchainjs-cloudflare";

const embeddings = new CloudflareWorkersAIEmbeddings({
  binding: env.AI,
  model: "@cf/google/embeddinggemma-2",
  dimensions: 768,
  maxRetries: 0,
});
const vector = await embeddings.embedQuery(
  "task: search result | query: How does this work?",
);
```

Outside Workers, provide `accountId` and `apiToken` instead of `binding`. Both
transports accept `rejectIfBusy` and `aiGateway`. Task prefixes are caller-owned,
matching upstream; this example explicitly uses the model's query prefix.

## License

MIT. Upstream notices are preserved in LICENSE and NOTICE. Source correspondence
is recorded in docs/PORTING.md; the upstream code is a reference, not bundled into
the npm artifact. Both ESM and CommonJS builds include TypeScript declarations.

## Native chat and structured output

```ts
import { ChatCloudflareWorkersAI } from "@videoq-jp/langchainjs-cloudflare";
const model = new ChatCloudflareWorkersAI({
  binding: env.AI,
  model: "@cf/google/gemma-4-26b-a4b-it",
  maxRetries: 0,
});
const answer = await model
  .withStructuredOutput({
    type: "object",
    properties: { answer: { type: "string" } },
    required: ["answer"],
    additionalProperties: false,
  })
  .invoke("Explain vector search briefly.");
```

`bindTools`, `invoke` and `stream` use native Workers AI requests without an
OpenAI SDK compatibility layer. Structured output follows upstream model-family
routing; JSON-only modes include the schema in a system message and validate the
result locally. This does not imply provider-side strict schema enforcement.

## Vectorize and D1

```ts
import { CloudflareVectorize } from "@videoq-jp/langchainjs-cloudflare";
const store = new CloudflareVectorize(embeddings, {
  binding: env.VECTORIZE,
  d1: { binding: env.DB },
  tableName: "documents",
});
await store.addTexts(
  ["Cloudflare Vectorize stores embeddings."],
  [{ category: "docs" }],
);
const matches = await store.similaritySearch("What stores embeddings?", 4, {
  returnMetadata: "all",
});
```

D1 stores full text separately from Vectorize metadata. Without D1 configuration,
retrieved documents contain IDs/metadata with empty text. Vectorize mutations are
eventually consistent; use `wait: true` when insertion visibility is required.
Tests require Node >=22.13 for the SQLite-backed D1 adapter.

## Additional integrations

The package also exports `CloudflareWorkersAIReranker`,
`CloudflareAISearchRetriever`, `CloudflareBrowserRunLoader`,
`CloudflareBrowserRunTool`, `CloudflareD1Saver`,
`CloudflareVectorizeBaseStore`, `CloudflareWorkersAIDecisionModel` (Clef) and
`CloudflareWorkersAIExtractionModel` (Clairic). See
[implementation evidence and limitations](../docs/PORTING.md) and runnable
[typed examples](../examples) for the current API. Source responsibilities and
upstream test groups are mapped in the [correspondence audit](../docs/UPSTREAM-MAP.md).

Run `npm run test:workers` for local workerd verification. It uses native RPC test
services and real local D1; it does not call paid hosted models. Workers graph
initialization is explained in [PORTING.md](../docs/PORTING.md#workers-graph-initialization).

Cloudflare's actual binding types are checked with `npm run typecheck:contracts`.
For strict NodeNext consumers, include `ESNext.Disposable` alongside your ES/DOM
TypeScript libs (required by LangChain Core declarations). Upstream model behavior
and native schema compilation are checked against fixtures generated from the
pinned Python code; see [the differential checks](../docs/PORTING.md#differential-and-interoperability-checks).

AI Gateway dynamic routes over REST require `endpointFormat: 'openai_compatible'`.
For `model: 'cloudflare/auto'`, also provide `aiGateway` and `aigAllowedModels`
containing Workers AI model IDs. Responses record `requested_model` separately
from the resolved `model_name`; unknown routed identities remain `null`.

## Releases

See [OIDC publishing and release verification](../docs/RELEASING.md) for the exact
GitHub/npm trust settings, dry runs and publication checks.
