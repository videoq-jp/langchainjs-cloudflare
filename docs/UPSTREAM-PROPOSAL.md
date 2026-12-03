# TypeScript integration proposal: review material

This is preparation for a possible proposal to Cloudflare. No proposal has been
submitted and no Cloudflare ownership, endorsement or support is implied.

## Proposed scope

A separately versioned TypeScript integration for LangChain.js and LangGraph,
using the Python integrations as a behavioral reference. Workers can use native
bindings; other JavaScript runtimes can use the documented REST transports.
The source is maintained in `videoq-jp/langchainjs-cloudflare` and the npm name is
`@videoq-jp/langchainjs-cloudflare`.

Covered integrations include Workers AI chat, embeddings and reranking,
Vectorize with optional D1 document storage, AI Search, Browser Run, Clef/Clairic,
D1 checkpoint persistence and Vectorize memory. See the [API](API.md).

## Evidence available for review

- Exact upstream source commit and Python distribution versions in
  [upstream-compatibility.json](upstream-compatibility.json), checked against the
  pinned submodule in CI.
- [Source and test correspondence](UPSTREAM-MAP.md), including deliberate
  language differences and remaining compatibility limits.
- Differential fixtures generated from the pinned Python implementation,
  LangChain/LangGraph integration tests and real Cloudflare binding type checks.
- Local workerd RPC and actual local D1 tests, plus installed ESM/CJS consumer
  checks. Hosted paid models and live production infrastructure require separate
  validation; local tests do not establish hosted model quality.
- [OIDC release procedure](RELEASING.md): exact-commit CI gate, reviewed package
  artifact, narrowly scoped trust and registry integrity verification. Cite an
  actual successful publish run and npm provenance when submitting the proposal.

## Questions for Cloudflare

These are topics for a future discussion, not requirements imposed on this port:

- Whether Cloudflare wants to own or co-maintain a TypeScript integration and
  which repository/package organization it would prefer.
- Which services and Workers runtime combinations should receive live testing
  and an explicit support commitment.
- How Python and TypeScript maintainers should coordinate upstream API changes,
  regression fixtures and release notes.

npm SemVer remains independent of Python versions so a TypeScript fix can ship
without a Python release. Each release identifies its upstream reference; numeric
version equality is not used as a compatibility guarantee. Package ownership and
any future naming migration would need a separate agreement.
