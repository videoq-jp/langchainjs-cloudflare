# Examples

`worker.ts` shows an AI/Vectorize/D1 Worker; enable `nodejs_compat` and configure
AI, VECTORIZE and DB bindings. `native-and-retrieval.ts` provides explicit functions
for mixed Clef/Clairic extraction, AI Search/reranking, and Browser Run. These files
are typechecked with the actual Cloudflare binding types; importing them does not
deploy or invoke services. Calling their functions requires configured services.
Use the package root import when consuming a packed artifact. Development typechecks
map that import to this checkout's source. TypeScript examples use
`@cloudflare/workers-types` as a development dependency.

For a fully local executable environment, `npm run test:workers` bundles
`tests/workers/entry.ts` and RPC test services into workerd, configures actual local
D1, and checks both an initial request and a graph-resume request. It makes no paid
hosted inference calls. See `docs/API.md` for all supported options.
