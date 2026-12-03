# Contributing

This is an unofficial TypeScript port. Read `docs/API.md`, `docs/UPSTREAM-MAP.md`
and `docs/PORTING.md` before changing behavior. Keep application authorization,
billing and citation policy outside the package.

Clone with `--recurse-submodules`, install with `npm ci --ignore-scripts`, then run:

```sh
npm run check:upstream
npm run lint
node --test .github/scripts/*.test.cjs
node .github/scripts/runtime-versions.cjs check
npm run typecheck
npm run typecheck:contracts
npm test
npm run test:workers
npm run test:package
npm run format:check
```

Use the exact Node/npm development pins in `.node-version`, `.nvmrc` and
`.github/runtime-versions.json`, matching CI. Runtime targets Node >=20 and Workers.
Tests make no paid hosted service calls. Examples call real services only when
explicitly invoked with configured bindings.

For an upstream update, run `npm run diff:upstream`, review the changed source and
tests, port corresponding behavior and add regression tests. Update the submodule
and regenerate the Python contracts with:

```sh
uv run --python 3.12 --with pydantic==2.13.4 scripts/export-upstream-contracts.py
```

Record intentional differences in the correspondence map. Do not update golden
fixtures just to silence a mismatch. CI regenerates them from the pinned source.
The daily upstream check opens/refreshes a review issue but never advances the pin.

Build with `npm run build`, then `npm pack --pack-destination artifacts` (create the
directory first). CI uploads that tarball after verification. npm publication is a
separate maintainer action; creating a commit or an artifact does not publish npm.

Repository automation follows [.github/OPERATIONS.md](.github/OPERATIONS.md);
release rules are in [.github/releases.md](.github/releases.md).
