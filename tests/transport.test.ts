import { describe, expect, it, vi } from "vitest";
import { WorkersAITransport, CloudflareAPIError } from "../src/index.js";
import { withAbort } from "../src/async.js";
describe("transport boundaries", () => {
  it("merges capacity settings with native model options", async () => {
    const request = vi.fn(async () => Response.json({ result: {} }));
    await new WorkersAITransport({
      accountId: "a",
      apiToken: "t",
      rejectIfBusy: false,
      fetch: request,
    }).run("model", { options: { quantiles: [0.1, 0.9] } });
    expect(JSON.parse((request.mock.calls[0] as any)[1].body).options).toEqual({
      quantiles: [0.1, 0.9],
      rejectIfBusy: false,
    });
  });
  it("fails Cloudflare error envelopes even when HTTP status is 200", async () => {
    const transport = new WorkersAITransport({
      accountId: "a",
      apiToken: "t",
      fetch: async () =>
        Response.json({ success: false, errors: [{ code: 1 }] }),
    });
    await expect(transport.run("model", {})).rejects.toBeInstanceOf(
      CloudflareAPIError,
    );
  });
  it("rejects a request cancelled before calling the binding", async () => {
    const run = vi.fn();
    const controller = new AbortController();
    controller.abort();
    await expect(
      new WorkersAITransport({ binding: { run } }).run(
        "m",
        {},
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
  it("bounds waits on a binding that ignores cancellation", async () => {
    const controller = new AbortController();
    const waiting = withAbort(new Promise(() => {}), controller.signal);
    controller.abort(new Error("cancelled"));
    await expect(waiting).rejects.toThrow("cancelled");
  });
});
