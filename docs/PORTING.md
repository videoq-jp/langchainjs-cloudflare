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

| Python integration | TypeScript module | Status |
| --- | --- | --- |
| ChatCloudflareWorkersAI / model behavior registry | chat_models.ts | Initial native chat/tool/stream implementation and model registry; structured-output API and full parity pending |
| CloudflareWorkersAIEmbeddings | embeddings.ts | Initial implementation; contract tests passing; workerd/live validation pending |
| CloudflareVectorize | vectorstores.ts | Pending |
| CloudflareWorkersAIReranker | rerankers.ts | Pending |
| CloudflareAISearchRetriever | retrievers.ts | Pending |
| CloudflareBrowserRunLoader / Tool | loaders.ts | Pending |
| CloudflareWorkersAIDecisionModel | decision_models.ts | Pending |
| CloudflareWorkersAIExtractionModel | extraction_models.ts | Pending |
| D1 checkpoint savers (REST and Workers) | checkpoint.ts | Pending |
| CloudflareVectorizeBaseStore | store.ts | Pending |
| Binding response/payload conversions | transport.ts and binding utilities | Initial AI transport only |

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
