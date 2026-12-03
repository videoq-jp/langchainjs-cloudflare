import { WorkerEntrypoint } from "cloudflare:workers";
const vectors = new Map();
export class AIService extends WorkerEntrypoint {
  async run(model, input) {
    if (model.includes("embeddinggemma"))
      return {
        data: input.input.map((_, index) => ({ index, embedding: [0.1, 0.2] })),
      };
    return {
      response: '{"answer":"native"}',
      usage: { prompt_tokens: 2, completion_tokens: 1 },
    };
  }
}
export class VectorService extends WorkerEntrypoint {
  async insert(records) {
    for (const record of records) vectors.set(record.id, record);
    return { mutationId: "m" };
  }
  async upsert(records) {
    return this.insert(records);
  }
  async query(_vector, options) {
    return {
      matches: [...vectors.values()]
        .slice(0, options.topK)
        .map((row) => ({ ...row, score: 0.9 })),
    };
  }
  async getByIds(ids) {
    return ids.flatMap((id) => (vectors.has(id) ? [vectors.get(id)] : []));
  }
  async deleteByIds(ids) {
    for (const id of ids) vectors.delete(id);
    return { mutationId: "m" };
  }
  async describe() {
    return { dimensions: 2, processedUpToMutation: "m" };
  }
}
export class BrowserService extends WorkerEntrypoint {
  async quickAction() {
    return Response.json({ result: "# Workers" });
  }
}
export default {
  fetch() {
    return new Response("test service");
  },
};
