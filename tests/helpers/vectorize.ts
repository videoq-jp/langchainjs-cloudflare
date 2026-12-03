import { vi } from "vitest";
import type {
  VectorizeBinding,
  VectorizeVector,
} from "../../src/vectorstores.js";
export function vectors(): VectorizeBinding {
  const rows = new Map<string, VectorizeVector>();
  return {
    insert: vi.fn(async (records) => {
      for (const row of records) rows.set(row.id, row);
      return { mutationId: "m1" };
    }),
    upsert: vi.fn(async (records) => {
      for (const row of records) rows.set(row.id, row);
      return { mutationId: "m1" };
    }),
    query: vi.fn(async (_vector, options) => ({
      matches: [...rows.values()]
        .filter(
          (row) => !options.namespace || row.namespace === options.namespace,
        )
        .slice(0, options.topK)
        .map((row) => ({ ...row, score: 0.9 })),
    })),
    getByIds: async (ids) =>
      ids.flatMap((id) => (rows.has(id) ? [rows.get(id)!] : [])),
    deleteByIds: async (ids) => {
      for (const id of ids) rows.delete(id);
      return { mutationId: "m1" };
    },
    describe: async () => ({ dimensions: 2, processedUpToMutation: "m1" }),
  };
}
