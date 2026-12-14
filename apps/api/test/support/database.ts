import Database from "better-sqlite3";
import { migrate, seedDatabase, type AppDatabase } from "../../src/db.js";
import type { Clock } from "../../src/shared/clock.js";

export function createTestDatabase({ seed = false } = {}): AppDatabase {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  if (seed) seedDatabase(db, Date.UTC(2026, 0, 4));
  return db;
}

/** Deterministic clock that advances one second per call. */
export function createTestClock(start = "2026-01-01T00:00:00.000Z"): Clock {
  let time = Date.parse(start);
  return () => {
    const value = new Date(time).toISOString();
    time += 1000;
    return value;
  };
}
