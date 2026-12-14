import Database from "better-sqlite3";
import { createApp, createServices, type AppServices } from "../src/app.js";
import { migrate, seedDatabase, type AppDatabase } from "../src/db.js";
import type { Clock } from "../src/shared/clock.js";

export function createTestDatabase({ seed = false } = {}): AppDatabase {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  if (seed) seedDatabase(db);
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

export interface ServiceContext {
  db: AppDatabase;
  services: AppServices;
}

export function createServiceContext(): ServiceContext {
  const db = createTestDatabase();
  return { db, services: createServices(db, createTestClock()) };
}

export interface TestServer {
  db: AppDatabase;
  request(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
  close(): Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const db = createTestDatabase();
  const server = createApp(db, { clock: createTestClock() }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test API server did not bind to a TCP port.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    db,
    async request(method, path, body) {
      const init: RequestInit = { method };
      if (body !== undefined) {
        init.headers = { "content-type": "application/json" };
        init.body = typeof body === "string" ? body : JSON.stringify(body);
      }
      const response = await fetch(`${baseUrl}${path}`, init);
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => {
        db.close();
        if (error) reject(error);
        else resolve();
      });
    }),
  };
}
