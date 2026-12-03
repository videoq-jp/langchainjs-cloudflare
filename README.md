# 🦜️🔗 LangChain Cloudflare (TypeScript)

This repository contains an **unofficial TypeScript port** of
[cloudflare/langchain-cloudflare](https://github.com/cloudflare/langchain-cloudflare)
for LangChain.js and LangGraph. It is not affiliated with or endorsed by Cloudflare
or LangChain.
It includes integrations between WorkersAI, AI Search, Vectorize, D1, LangChain, and LangGraph.

It contains TypeScript ports of the following Python packages, provided together
by `@videoq-jp/langchainjs-cloudflare`:

- `langchain-cloudflare` ([PyPI](https://pypi.org/project/langchain-cloudflare/))
- `langgraph-checkpoint-cloudflare-d1` ([PyPI](https://pypi.org/project/langgraph-checkpoint-cloudflare-d1/))
- `langmem-cloudflare-vectorize` ([PyPI](https://pypi.org/project/langmem-cloudflare-vectorize/))

## Features

### LangChain

#### Components

- [ChatCloudflareWorkersAI](docs/API.md#connections-and-model-calls)
- [CloudflareWorkersAIEmbeddings](docs/API.md#connections-and-model-calls)
- [CloudflareWorkersAIReranker](docs/API.md#connections-and-model-calls) — document reranking on Workers AI
- [CloudflareVectorize](docs/API.md#vectorize-and-d1)
- [CloudflareAISearchRetriever](docs/API.md#retrieval-and-browser-run) — Cloudflare [AI Search](https://developers.cloudflare.com/ai-search/) (fka AutoRAG)
- [CloudflareBrowserRunLoader](docs/API.md#retrieval-and-browser-run) — document loader via [Browser Run](https://developers.cloudflare.com/browser-run/)
- [CloudflareBrowserRunTool](docs/API.md#retrieval-and-browser-run) — agent tool via [Browser Run](https://developers.cloudflare.com/browser-run/)
- [CloudflareWorkersAIDecisionModel (Clef) and CloudflareWorkersAIExtractionModel (Clairic)](docs/API.md#native-decision-and-extraction-models)

### LangGraph

- Checkpointing (BaseCheckpointSaver)
  - CloudflareD1Saver
  - AsyncCloudflareD1Saver
- MemoryStore (BaseStore)
  - CloudflareVectorizeBaseStore

## Installation

The TypeScript implementation is packaged as `@videoq-jp/langchainjs-cloudflare`.
**npm publication is pending**; use a verified `npm-package` tarball from a
successful [CI run](https://github.com/videoq-jp/langchainjs-cloudflare/actions/workflows/ci.yml)
until the [initial publication recovery](docs/PUBLISH-RECOVERY.md) is complete:

```bash
npm install ./videoq-jp-langchainjs-cloudflare-0.1.0.tgz @langchain/core @langchain/langgraph-checkpoint
```

The package supports Workers bindings and REST, Node.js >=20, ESM and CommonJS,
with TypeScript declarations. Strict NodeNext consumers must include
`ESNext.Disposable` in their TypeScript libs. See the
[TypeScript guide](docs/TYPESCRIPT.md) for runtime and development requirements.

## Usage

See [langchain-cloudflare usage](docs/API.md#connections-and-model-calls),
[langgraph-checkpoint-cloudflare-d1 usage](docs/API.md#langgraph-persistence)
and [langmem-cloudflare-vectorize usage](docs/API.md#langgraph-persistence).
All imports use `@videoq-jp/langchainjs-cloudflare`; methods return Promises.
`AsyncCloudflareD1Saver` is an alias of the same asynchronous `CloudflareD1Saver`.

The [TypeScript guide](docs/TYPESCRIPT.md) contains chat, structured-output,
embedding and Vectorize/D1 examples, including transport and consistency caveats.
See [typed examples](examples) for Workers, retrieval and native model usage.
[Upstream correspondence](docs/UPSTREAM-MAP.md) and the
[verification record](docs/PORTING.md) document compatibility and intentional
language/runtime differences.

## Example notebooks

The upstream **Python** example notebooks use a dedicated, locked environment
with its checkout of `langchain-cloudflare` installed. The following commands
apply in the [Python repository](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/README.md), not this TypeScript checkout:

```bash
make notebook_sync
make notebook_check
make notebook_lab
```

`notebook_lab` loads credentials from the repo-root `.env` before starting
JupyterLab. Open a notebook under [`docs/`](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/docs/), such as
[`ai_search.ipynb`](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/docs/ai_search.ipynb) or
[`browser_run.ipynb`](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/docs/browser_run.ipynb), and run it manually. Stop the
JupyterLab process with `Ctrl-C`.

For native Workers AI models, see the [decision-model notebook](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/docs/decision_models.ipynb)
and [Clairic extraction notebook](https://github.com/cloudflare/langchain-cloudflare/blob/e52f39b35154d7a4f69506911ba0882be146c7b5/docs/extraction_models.ipynb), including text,
vision, and a combined Clairic/Clef example.

For this TypeScript checkout, see [typed examples](examples) and the
[development and upstream-sync commands](docs/TYPESCRIPT.md#development).
Local workerd/D1 tests do not call paid hosted models. Release and OIDC details
are documented in [RELEASING.md](docs/RELEASING.md).

## License

This project is licensed under the [MIT License](LICENSE).

Upstream attribution is preserved in [NOTICE](NOTICE). The pinned Python source
is a reference and is not bundled into the npm artifact.
