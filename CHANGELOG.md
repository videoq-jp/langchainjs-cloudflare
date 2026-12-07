# Changelog

## [0.1.4](https://github.com/videoq-jp/langchainjs-cloudflare/compare/v0.1.3...v0.1.4) (2026-12-07)


### Build and Packaging

* **deps:** bump the github-actions group with 2 updates ([333b27e](https://github.com/videoq-jp/langchainjs-cloudflare/commit/333b27e51ec6e9a32cbd392c2435894a72607c1f))
* **deps:** bump the github-actions group with 2 updates ([e586d89](https://github.com/videoq-jp/langchainjs-cloudflare/commit/e586d89818e4d09be5ede009a93df91c33106f74))

## [0.1.3](https://github.com/videoq-jp/langchainjs-cloudflare/compare/v0.1.2...v0.1.3) (2026-12-04)


### Bug Fixes

* decode raw native embedding responses ([f70252c](https://github.com/videoq-jp/langchainjs-cloudflare/commit/f70252c33127c01a8473e3f3ae2fbca861752a4e))
* decode raw native embedding responses ([7efab5e](https://github.com/videoq-jp/langchainjs-cloudflare/commit/7efab5eab383dd0e2ab03c8d893f64a94cd369eb))

## [0.1.2](https://github.com/videoq-jp/langchainjs-cloudflare/compare/v0.1.1...v0.1.2) (2026-12-04)


### Bug Fixes

* omit standard tool blocks from native message replay ([04f1000](https://github.com/videoq-jp/langchainjs-cloudflare/commit/04f1000574383bc055ee184ddafeaaae8e9488ac))
* omit standard tool blocks from native message replay ([d95406d](https://github.com/videoq-jp/langchainjs-cloudflare/commit/d95406d92821ffa9911bf946434d06696873823a))

## [0.1.1](https://github.com/videoq-jp/langchainjs-cloudflare/compare/v0.1.0...v0.1.1) (2026-12-04)


### Bug Fixes

* ship public npm installation guidance and validate packaged docs ([a6f2ce7](https://github.com/videoq-jp/langchainjs-cloudflare/commit/a6f2ce7290990a722f283f01b9321d22f5049a4c))
* ship public npm installation guidance and validate packaged docs ([b3fe5f7](https://github.com/videoq-jp/langchainjs-cloudflare/commit/b3fe5f7e8dcb8cbe33fd2cf0d8ca268e4aa5dc0e))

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
