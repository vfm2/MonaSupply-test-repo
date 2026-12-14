import { createApp, createServices, type AppServices } from "../src/app.js";
import type { AppDatabase } from "../src/db.js";
import { createTestClock, createTestDatabase } from "./support/database.js";

export { createTestClock, createTestDatabase } from "./support/database.js";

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
