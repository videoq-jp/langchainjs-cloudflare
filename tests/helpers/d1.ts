import { DatabaseSync } from "node:sqlite";
import type { D1Binding, D1Statement } from "../../src/d1.js";
export function sqliteBinding(): D1Binding {
  const db = new DatabaseSync(":memory:");
  class Statement implements D1Statement {
    values: any[] = [];
    constructor(readonly sql: string) {}
    bind(...values: any[]) {
      this.values = values;
      return this;
    }
    async all<T>() {
      const statement = db.prepare(this.sql);
      const rows = statement.all(...this.values) as T[];
      return { success: true, results: rows };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    batch: async <T>(statements: D1Statement[]) => {
      db.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements)
          result.push(await statement.all<T>());
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
