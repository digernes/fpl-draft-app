// A SQLite-backed Durable Object's database, as Node's own SQLite runs it, for the Worker's tests.

import { DatabaseSync } from 'node:sqlite';

export function sqlStorage(): SqlStorage {
  const db = new DatabaseSync(':memory:');
  return {
    exec<T>(query: string, ...bindings: unknown[]) {
      const rows = db.prepare(query).all(...(bindings as (string | number | null)[])) as T[];
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}`);
          return rows[0];
        },
      };
    },
  };
}
