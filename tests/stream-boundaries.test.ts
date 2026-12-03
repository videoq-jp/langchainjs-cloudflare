import { describe, it, expect, vi } from "vitest";
import { ChatCloudflareWorkersAI, cloudflareMessage } from "../src/index.js";
async function chunks(model: ChatCloudflareWorkersAI, signal?: AbortSignal) {
  let result: any;
  for await (const chunk of await model.stream("q", { signal }))
    result = result ? result.concat(chunk) : chunk;
  return result;
}
function bytes(text: string) {
  return new TextEncoder().encode(text);
}
describe("stream boundary behavior", () => {
  it("parses CR-only frames, comments and an unterminated final event", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          bytes(': comment\rdata: {"response":"a"}\r\rdata: {"response":"b"}'),
        );
        controller.close();
      },
    });
    expect(
      (
        await chunks(
          new ChatCloudflareWorkersAI({
            model: "m",
            binding: { run: async () => stream },
          }),
        )
      ).content,
    ).toBe("ab");
  });
  it("normalizes legacy tool chunks and gives missing IDs stable identities", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          bytes(
            'data: {"tool_calls":[{"name":"lookup","arguments":{"q":"x"}}]}\n\ndata: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });
    const result = await chunks(
      new ChatCloudflareWorkersAI({
        model: "m",
        binding: { run: async () => stream },
      }),
    );
    expect(result.tool_calls).toMatchObject([
      { name: "lookup", args: { q: "x" } },
    ]);
    expect(typeof result.tool_calls[0].id).toBe("string");
  });
  it("cancels pending reads without waiting for a transport cleanup promise", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    let started: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const stream = new ReadableStream(
      {
        pull() {
          started();
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const model = new ChatCloudflareWorkersAI({
      model: "m",
      binding: { run: async () => stream },
      maxRetries: 0,
    });
    const controller = new AbortController();
    const result = chunks(model, controller.signal);
    await ready;
    controller.abort(new Error("stop streaming"));
    await expect(result).rejects.toThrow("stop streaming");
    expect(cancel).toHaveBeenCalled();
  });
  it("surfaces malformed frames and provider stream errors", async () => {
    for (const body of [
      "data: {bad}\n\n",
      "data: null\n\n",
      'data: {"error":{"message":"bad"}}\n\n',
    ]) {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(bytes(body));
          controller.close();
        },
      });
      await expect(
        chunks(
          new ChatCloudflareWorkersAI({
            model: "m",
            binding: { run: async () => stream },
            maxRetries: 0,
          }),
        ),
      ).rejects.toThrow();
    }
  });
  it("retains reasoning deltas for subsequent tool replay", async () => {
    const body = [
      { choices: [{ delta: { reasoning_content: "think" } }] },
      {
        choices: [{ delta: { reasoning_content: " more", content: "answer" } }],
      },
    ]
      .map((value) => "data: " + JSON.stringify(value) + "\n\n")
      .join("");
    const model = new ChatCloudflareWorkersAI({
      model: "m",
      binding: { run: async () => new Response(body) },
    });
    const result = await chunks(model);
    expect(cloudflareMessage(result)).toMatchObject({
      content: "answer",
      reasoning_content: "think more",
    });
  });
});

describe("LangChain event stream integration", () => {
  it("emits standard chat stream and end events through Core", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      binding: {
        run: async (_model, input) =>
          input.stream
            ? new Response(
                'data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: {"response":"","usage":{"prompt_tokens":2,"completion_tokens":1}}\n\ndata: [DONE]\n\n',
              )
            : { response: "hello" },
      },
    });
    const events = [];
    for await (const event of model.streamEvents("q", { version: "v2" }))
      events.push(event);
    expect(events.map((event) => event.event)).toContain(
      "on_chat_model_stream",
    );
    expect(events.at(-1)?.event).toBe("on_chat_model_end");
  });
});
