# langchainjs-cloudflare

An **unofficial, in-development TypeScript port** of
[cloudflare/langchain-cloudflare](https://github.com/cloudflare/langchain-cloudflare)
for LangChain.js and LangGraph. Not affiliated with or endorsed by Cloudflare or
LangChain. This repository follows
[langchainjs-postgres](https://github.com/videoq-jp/langchainjs-postgres)'s approach:
a pinned upstream submodule, hand-maintained TypeScript, and upstream diff tracking.

The implementation is not feature-complete or release-ready yet. See the full
[port matrix and completion criteria](docs/PORTING.md).

## Development

```sh
git clone --recurse-submodules https://github.com/videoq-jp/langchainjs-cloudflare.git
cd langchainjs-cloudflare
npm ci
npm run check:upstream
npm run typecheck
npm test
npm run build
npm run diff:upstream
```

## Embeddings (initial implementation)

```ts
import { CloudflareWorkersAIEmbeddings } from '@videoq-jp/langchainjs-cloudflare';

const embeddings = new CloudflareWorkersAIEmbeddings({
  binding: env.AI,
  model: '@cf/google/embeddinggemma-2',
  dimensions: 768,
  maxRetries: 0,
});
const vector = await embeddings.embedQuery('task: search result | query: How does this work?');
```

Outside Workers, provide `accountId` and `apiToken` instead of `binding`. Both
transports accept `rejectIfBusy` and `aiGateway`. Task prefixes are caller-owned,
matching upstream; this example explicitly uses the model's query prefix.

## License

MIT. Upstream notices are preserved in LICENSE and NOTICE. Source correspondence
is recorded in docs/PORTING.md; the upstream code is a reference, not bundled into
the npm artifact. Both ESM and CommonJS builds include TypeScript declarations.
