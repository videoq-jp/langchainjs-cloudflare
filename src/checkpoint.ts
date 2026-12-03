import {
  BaseCheckpointSaver,
  WRITES_IDX_MAP,
  getCheckpointId,
  compareWritesSortKeys,
  writesSortKey,
  TASKS,
  maxChannelVersion,
  type Checkpoint,
  type CheckpointMetadata,
  type CheckpointTuple,
  type CheckpointListOptions,
  type ChannelVersions,
  type PendingWrite,
  type CheckpointPendingWrite,
  type SerializerProtocol,
} from "@langchain/langgraph-checkpoint";
import type { RunnableConfig } from "@langchain/core/runnables";
import { deepCompareStrict } from "@langchain/core/utils/json_schema";
import { CloudflareD1Client, type D1Options, type D1Value } from "./d1.js";
import { identifier } from "./api.js";
import { encodeBytes, decodeBytes } from "./encoding.js";
export interface CloudflareD1SaverOptions extends D1Options {
  tablePrefix?: string;
  serializer?: SerializerProtocol;
}
type Row = {
  thread_id: string;
  checkpoint_ns: string;
  checkpoint_id: string;
  parent_id: string | null;
  checkpoint_type: string;
  checkpoint: string;
  metadata_type: string;
  metadata: string;
};
type WriteRow = {
  task_id: string;
  idx: number;
  task_path: string;
  channel: string;
  value_type: string;
  value: string;
};
/** Promise API covers upstream REST/async/Worker savers. JS serializer tables are separate from Python. */
export class CloudflareD1Saver extends BaseCheckpointSaver {
  readonly client: CloudflareD1Client;
  private readonly checkpoints: string;
  private readonly writes: string;
  private setupPromise?: Promise<void>;
  constructor(options: CloudflareD1SaverOptions) {
    super(options.serializer);
    this.client = new CloudflareD1Client(options);
    const prefix = options.tablePrefix ?? "langgraph_js";
    this.checkpoints = identifier(prefix + "_checkpoints");
    this.writes = identifier(prefix + "_writes");
  }
  async setup(): Promise<void> {
    if (!this.setupPromise)
      this.setupPromise = this.client
        .batch([
          {
            sql: `CREATE TABLE IF NOT EXISTS ${this.checkpoints} (thread_id TEXT NOT NULL,checkpoint_ns TEXT NOT NULL,checkpoint_id TEXT NOT NULL,parent_id TEXT,checkpoint_type TEXT NOT NULL,checkpoint TEXT NOT NULL,metadata_type TEXT NOT NULL,metadata TEXT NOT NULL,PRIMARY KEY(thread_id,checkpoint_ns,checkpoint_id))`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS ${this.writes} (thread_id TEXT NOT NULL,checkpoint_ns TEXT NOT NULL,checkpoint_id TEXT NOT NULL,task_id TEXT NOT NULL,idx INTEGER NOT NULL,task_path TEXT NOT NULL DEFAULT '',channel TEXT NOT NULL,value_type TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(thread_id,checkpoint_ns,checkpoint_id,task_id,idx))`,
          },
        ])
        .then(() => {})
        .catch((error) => {
          this.setupPromise = undefined;
          throw error;
        });
    return this.setupPromise;
  }
  private scope(config: RunnableConfig): {
    thread: string;
    namespace: string;
    id?: string;
  } {
    const thread: unknown = config.configurable?.thread_id;
    const namespace: unknown = config.configurable?.checkpoint_ns ?? "";
    const id: unknown = getCheckpointId(config);
    if (
      typeof thread !== "string" ||
      !thread ||
      typeof namespace !== "string" ||
      (id !== undefined && typeof id !== "string")
    )
      throw new Error("Invalid checkpoint identity");
    return { thread, namespace, id: id || undefined };
  }
  private config(row: {
    thread_id: string;
    checkpoint_ns: string;
    checkpoint_id: string;
  }): RunnableConfig {
    return {
      configurable: {
        thread_id: row.thread_id,
        checkpoint_ns: row.checkpoint_ns,
        checkpoint_id: row.checkpoint_id,
      },
    };
  }
  private async readWrites(
    thread: string,
    namespace: string,
    id: string,
  ): Promise<CheckpointPendingWrite[]> {
    const rows = await this.client.query<WriteRow>(
      `SELECT task_id,idx,task_path,channel,value_type,value FROM ${this.writes} WHERE thread_id=? AND checkpoint_ns=? AND checkpoint_id=?`,
      [thread, namespace, id],
    );
    rows.sort((a, b) =>
      compareWritesSortKeys(
        writesSortKey(a.task_path, a.task_id, a.idx),
        writesSortKey(b.task_path, b.task_id, b.idx),
      ),
    );
    return Promise.all(
      rows.map(
        async (row) =>
          [
            row.task_id,
            row.channel,
            await this.serde.loadsTyped(row.value_type, decodeBytes(row.value)),
          ] as CheckpointPendingWrite,
      ),
    );
  }
  private async tuple(row: Row): Promise<CheckpointTuple> {
    const checkpoint = (await this.serde.loadsTyped(
      row.checkpoint_type,
      decodeBytes(row.checkpoint),
    )) as Checkpoint;
    const metadata = (await this.serde.loadsTyped(
      row.metadata_type,
      decodeBytes(row.metadata),
    )) as CheckpointMetadata;
    const pendingWrites = await this.readWrites(
      row.thread_id,
      row.checkpoint_ns,
      row.checkpoint_id,
    );
    if (checkpoint.v < 4 && row.parent_id) {
      const parent = await this.readWrites(
        row.thread_id,
        row.checkpoint_ns,
        row.parent_id,
      );
      checkpoint.channel_values[TASKS] = parent
        .filter(([, channel]) => channel === TASKS)
        .map(([, , value]) => value);
      checkpoint.channel_versions[TASKS] ??= Object.keys(
        checkpoint.channel_versions,
      ).length
        ? maxChannelVersion(...Object.values(checkpoint.channel_versions))
        : this.getNextVersion(undefined);
    }
    return {
      config: this.config(row),
      checkpoint,
      metadata,
      pendingWrites,
      ...(row.parent_id
        ? {
            parentConfig: this.config({ ...row, checkpoint_id: row.parent_id }),
          }
        : {}),
    };
  }
  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    await this.setup();
    const { thread, namespace, id } = this.scope(config);
    const rows = await this.client.query<Row>(
      `SELECT * FROM ${this.checkpoints} WHERE thread_id=? AND checkpoint_ns=?${id ? " AND checkpoint_id=?" : ""} ORDER BY checkpoint_id DESC LIMIT 1`,
      id ? [thread, namespace, id] : [thread, namespace],
    );
    return rows[0] ? this.tuple(rows[0]) : undefined;
  }
  async *list(
    config: RunnableConfig,
    options: CheckpointListOptions = {},
  ): AsyncGenerator<CheckpointTuple> {
    await this.setup();
    if (
      config.configurable?.thread_id !== undefined &&
      (typeof config.configurable.thread_id !== "string" ||
        !config.configurable.thread_id)
    )
      throw new Error("Invalid checkpoint list thread_id");
    const clauses: string[] = [];
    const params: D1Value[] = [];
    for (const [key, value] of Object.entries({
      thread_id: config.configurable?.thread_id,
      checkpoint_ns: config.configurable?.checkpoint_ns,
      checkpoint_id: getCheckpointId(config),
    }))
      if (value !== undefined && value !== "") {
        if (typeof value !== "string")
          throw new Error("Invalid checkpoint list identity");
        clauses.push(`${key}=?`);
        params.push(value);
      }
    // Empty namespace explicitly selects the root namespace; omission lists all.
    if (config.configurable?.checkpoint_ns === "") {
      clauses.push("checkpoint_ns=?");
      params.push("");
    }
    const before = options.before ? getCheckpointId(options.before) : undefined;
    if (before) {
      clauses.push("checkpoint_id<?");
      params.push(before);
    }
    if (
      options.limit !== undefined &&
      (!Number.isSafeInteger(options.limit) || options.limit < 0)
    )
      throw new Error("Invalid checkpoint limit");
    if (options.limit === 0) return;
    const rows = await this.client.query<Row>(
      `SELECT * FROM ${this.checkpoints}${clauses.length ? " WHERE " + clauses.join(" AND ") : ""} ORDER BY checkpoint_id DESC${options.limit !== undefined && !options.filter ? " LIMIT ?" : ""}`,
      options.limit !== undefined && !options.filter
        ? [...params, options.limit]
        : params,
    );
    let count = 0;
    for (const row of rows) {
      const tuple = await this.tuple(row);
      if (
        options.filter &&
        !Object.entries(options.filter).every(([key, value]) =>
          deepCompareStrict(
            (tuple.metadata as Record<string, unknown>)?.[key],
            value,
          ),
        )
      )
        continue;
      yield tuple;
      if (options.limit !== undefined && ++count >= options.limit) return;
    }
  }
  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    _newVersions: ChannelVersions,
  ): Promise<RunnableConfig> {
    await this.setup();
    const { thread, namespace, id } = this.scope(config);
    if (typeof checkpoint.id !== "string" || !checkpoint.id)
      throw new Error("Missing checkpoint ID");
    const [typedCheckpoint, typedMetadata] = await Promise.all([
      this.serde.dumpsTyped(checkpoint),
      this.serde.dumpsTyped(metadata),
    ]);
    await this.client.query(
      `INSERT INTO ${this.checkpoints} (thread_id,checkpoint_ns,checkpoint_id,parent_id,checkpoint_type,checkpoint,metadata_type,metadata) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(thread_id,checkpoint_ns,checkpoint_id) DO UPDATE SET parent_id=excluded.parent_id,checkpoint_type=excluded.checkpoint_type,checkpoint=excluded.checkpoint,metadata_type=excluded.metadata_type,metadata=excluded.metadata`,
      [
        thread,
        namespace,
        checkpoint.id,
        id ?? null,
        typedCheckpoint[0],
        encodeBytes(typedCheckpoint[1]),
        typedMetadata[0],
        encodeBytes(typedMetadata[1]),
      ],
    );
    return this.config({
      thread_id: thread,
      checkpoint_ns: namespace,
      checkpoint_id: checkpoint.id,
    });
  }
  async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath = "",
  ): Promise<void> {
    await this.setup();
    const { thread, namespace, id } = this.scope(config);
    if (!id) throw new Error("putWrites requires checkpoint_id");
    const queries = await Promise.all(
      writes.map(async ([channel, value], index) => {
        const idx = WRITES_IDX_MAP[channel] ?? index;
        const [type, serialized] = await this.serde.dumpsTyped(value);
        return {
          sql: `INSERT INTO ${this.writes} (thread_id,checkpoint_ns,checkpoint_id,task_id,idx,task_path,channel,value_type,value) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(thread_id,checkpoint_ns,checkpoint_id,task_id,idx) ${idx < 0 ? "DO UPDATE SET task_path=excluded.task_path,channel=excluded.channel,value_type=excluded.value_type,value=excluded.value" : "DO NOTHING"}`,
          params: [
            thread,
            namespace,
            id,
            taskId,
            idx,
            taskPath,
            channel,
            type,
            encodeBytes(serialized),
          ],
        };
      }),
    );
    // Bound statements per batch, retaining retry idempotence across chunks.
    for (let offset = 0; offset < queries.length; offset += 50)
      await this.client.batch(queries.slice(offset, offset + 50));
  }
  async deleteThread(threadId: string): Promise<void> {
    await this.setup();
    await this.client.batch([
      {
        sql: `DELETE FROM ${this.writes} WHERE thread_id=?`,
        params: [threadId],
      },
      {
        sql: `DELETE FROM ${this.checkpoints} WHERE thread_id=?`,
        params: [threadId],
      },
    ]);
  }
}
export {
  CloudflareD1Saver as AsyncCloudflareD1Saver,
  CloudflareD1Saver as WorkerCloudflareD1Saver,
};
