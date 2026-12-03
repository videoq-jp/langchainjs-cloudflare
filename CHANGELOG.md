# Changelog

## 0.1.0

Initial unofficial TypeScript port, referencing Cloudflare's Python integration
through a pinned `upstream/langchain-cloudflare` submodule.

- Native Workers AI chat/embeddings/reranking, tool and schema output, streaming,
  reasoning replay, AI Gateway dynamic routes and Auto Router.
- Vectorize V2 plus optional D1 full-text storage and REST index administration.
- AI Search and Browser Run retrieval/agent tools.
- Clef/Clairic native APIs, mixed structured output and schema-bound agents.
- LangGraph D1 checkpoint savers and Vectorize memory.
- Python differential fixtures, Cloudflare binding type checks, real LangChain/
  LangGraph tests, local workerd RPC/D1 and clean packed ESM/CJS consumer checks.
- Daily upstream diff reporting with manual port-review issues.

See `docs/UPSTREAM-MAP.md` for correspondence and intentional differences.
This changelog entry does not imply an npm registry publication.
