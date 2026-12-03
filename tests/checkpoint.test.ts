import { describe, it, expect } from "vitest";
import {
  Annotation,
  StateGraph,
  START,
  END,
  interrupt,
  Command,
} from "@langchain/langgraph";
import { emptyCheckpoint, ERROR } from "@langchain/langgraph-checkpoint";
import { HumanMessage } from "@langchain/core/messages";
import { CloudflareD1Saver } from "../src/index.js";
import { sqliteBinding } from "./helpers/d1.js";
const metadata = { source: "input" as const, step: -1, parents: {} };
describe("D1 LangGraph checkpoints", () => {
  it("roundtrips typed messages and ordered idempotent writes across saver instances", async () => {
    const binding = sqliteBinding();
    const saver = new CloudflareD1Saver({ binding });
    const checkpoint = emptyCheckpoint();
    checkpoint.channel_values = { messages: [new HumanMessage("こんにちは")] };
    const config = await saver.put(
      { configurable: { thread_id: "thread" } },
      checkpoint,
      metadata,
      {},
    );
    await saver.putWrites(config, [["value", "first"]], "task", "z");
    await saver.putWrites(
      config,
      [["value", "should not replace"]],
      "task",
      "z",
    );
    await saver.putWrites(config, [[ERROR, "old"]], "error", "a");
    await saver.putWrites(config, [[ERROR, "new"]], "error", "a");
    const other = new CloudflareD1Saver({ binding });
    const found = await other.getTuple({
      configurable: { thread_id: "thread" },
    });
    expect(
      (found!.checkpoint.channel_values.messages as HumanMessage[])[0],
    ).toBeInstanceOf(HumanMessage);
    expect(found!.pendingWrites).toEqual([
      ["error", ERROR, "new"],
      ["task", "value", "first"],
    ]);
    expect(found!.metadata).toEqual(metadata);
  });
  it("filters history, follows parents and isolates namespaces", async () => {
    const saver = new CloudflareD1Saver({ binding: sqliteBinding() });
    const first = emptyCheckpoint();
    first.id = "0001";
    const one = await saver.put(
      { configurable: { thread_id: "t", checkpoint_ns: "ns" } },
      first,
      metadata,
      {},
    );
    const second = emptyCheckpoint();
    second.id = "0002";
    await saver.put(one, second, { source: "loop", step: 0, parents: {} }, {});
    const root = emptyCheckpoint();
    root.id = "0003";
    await saver.put({ configurable: { thread_id: "t" } }, root, metadata, {});
    const history = [];
    for await (const item of saver.list(
      { configurable: { thread_id: "t", checkpoint_ns: "ns" } },
      { filter: { source: "input" } },
    ))
      history.push(item);
    expect(history.map((item) => item.checkpoint.id)).toEqual(["0001"]);
    const two = await saver.getTuple({
      configurable: { thread_id: "t", checkpoint_ns: "ns" },
    });
    expect(two!.parentConfig).toEqual(one);
    expect(
      (await saver.getTuple({ configurable: { thread_id: "t" } }))!.checkpoint
        .id,
    ).toBe("0003");
    const before = [];
    for await (const item of saver.list(
      { configurable: { thread_id: "t" } },
      { before: { configurable: { checkpoint_id: "0002" } } },
    ))
      before.push(item);
    expect(before.map((item) => item.checkpoint.id)).toEqual(["0001"]);
    await saver.deleteThread("t");
    expect(
      await saver.getTuple({ configurable: { thread_id: "t" } }),
    ).toBeUndefined();
  });
  it("runs a real graph and resumes its interrupt using a new saver", async () => {
    const binding = sqliteBinding();
    const State = Annotation.Root({ value: Annotation<number> });
    function graph(saver: CloudflareD1Saver) {
      return new StateGraph(State)
        .addNode("approve", (state) => ({
          value: state.value + interrupt<number>("increment?"),
        }))
        .addEdge(START, "approve")
        .addEdge("approve", END)
        .compile({ checkpointer: saver });
    }
    const config = { configurable: { thread_id: "approval" } };
    const first = await graph(new CloudflareD1Saver({ binding })).invoke(
      { value: 10 },
      config,
    );
    expect(first.__interrupt__?.[0].value).toBe("increment?");
    const result = await graph(new CloudflareD1Saver({ binding })).invoke(
      new Command({ resume: 5 }),
      config,
    );
    expect(result.value).toBe(15);
    expect(
      (await graph(new CloudflareD1Saver({ binding })).getState(config)).values,
    ).toMatchObject({ value: 15 });
  });
  it("roundtrips custom serializer types through the D1 REST batch protocol", async () => {
    const binding = sqliteBinding();
    const loads: string[] = [];
    const serializer = {
      dumpsTyped: async (value: any): Promise<[string, Uint8Array]> => [
        value?.v ? "checkpoint" : value?.source ? "metadata" : "write",
        new TextEncoder().encode(JSON.stringify(value)),
      ],
      loadsTyped: async (type: string, data: Uint8Array | string) => {
        loads.push(type);
        return JSON.parse(
          typeof data === "string" ? data : new TextDecoder().decode(data),
        );
      },
    };
    const saver = new CloudflareD1Saver({
      accountId: "a",
      apiToken: "t",
      databaseId: "db",
      serializer,
      fetch: async (_input, init) => {
        const body = JSON.parse(init!.body as string);
        const result = await binding.batch(
          body.batch.map((query: any) =>
            binding.prepare(query.sql).bind(...(query.params ?? [])),
          ),
        );
        return Response.json({ success: true, result });
      },
    });
    const checkpoint = emptyCheckpoint();
    const config = await saver.put(
      { configurable: { thread_id: "rest" } },
      checkpoint,
      metadata,
      {},
    );
    await saver.putWrites(config, [["value", 42]], "task");
    expect((await saver.getTuple(config))?.pendingWrites).toEqual([
      ["task", "value", 42],
    ]);
    expect(loads).toEqual(["checkpoint", "metadata", "write"]);
    const listed = [];
    for await (const item of saver.list(
      { configurable: { thread_id: "rest" } },
      { limit: 1 },
    ))
      listed.push(item);
    expect(listed).toHaveLength(1);
    await expect(
      saver.list({ configurable: { thread_id: "" } }).next(),
    ).rejects.toThrow("thread_id");
  });
});
