const test = require("node:test");
const assert = require("node:assert/strict");
const { latestVersion, requireForwardVersion } = require("./npm-release.cjs");
test("initial stable OIDC release may follow a real alpha without a latest tag", async () => {
  const responses = [
    new Response(null, { status: 404 }),
    new Response(JSON.stringify({ versions: { "0.1.0-alpha.0": {} } })),
  ];
  assert.equal(await latestVersion(async () => responses.shift()), null);
});
test("an unpublish tombstone or placeholder cannot authorize the first OIDC release", async () => {
  for (const data of [
    {
      time: { unpublished: { time: "2026-12-03T18:01:28.983Z" } },
      versions: {},
    },
    { versions: { "0.0.0-stage": {} } },
  ]) {
    const responses = [
      new Response(null, { status: 404 }),
      new Response(JSON.stringify(data)),
    ];
    await assert.rejects(
      latestVersion(async () => responses.shift()),
      /bootstrap release/,
    );
  }
});
test("registry errors cannot be mistaken for an initial release", async () => {
  await assert.rejects(
    latestVersion(async () => new Response(null, { status: 503 })),
    /503/,
  );
});

test("latest pointing at bootstrap alpha retains its stable baseline", async () => {
  assert.equal(
    await latestVersion(
      async () =>
        new Response(
          JSON.stringify({
            name: "@videoq-jp/langchainjs-cloudflare",
            version: "0.1.0-alpha.0",
          }),
        ),
    ),
    "0.1.0-alpha.0",
  );
});

test("stable promotion allows same-base alpha/rc but rejects downgrades and malformed versions", () => {
  for (const previous of [null, "0.1.0-alpha.0", "0.1.0-rc.1", "0.0.9"])
    requireForwardVersion(previous, "0.1.0");
  for (const previous of [
    "0.1.0",
    "0.1.1",
    "0.1.1-alpha.0",
    "garbage",
    "0.1.0-alpha.01",
  ])
    assert.throws(() => requireForwardVersion(previous, "0.1.0"));
});
