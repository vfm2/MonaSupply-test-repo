import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { migrate, seedDatabase, type AppDatabase } from "../src/db.js";

function createTestDatabase(): AppDatabase {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

describe("database foundation", () => {
  it("creates the application schema and deterministic seed once", () => {
    const db = createTestDatabase();
    seedDatabase(db);
    const firstSeed = db.prepare(`
      SELECT sku, quantity FROM products
      JOIN inventory ON inventory.product_id = products.id
      ORDER BY sku
    `).all();
    seedDatabase(db);
    const secondSeed = db.prepare(`
      SELECT sku, quantity FROM products
      JOIN inventory ON inventory.product_id = products.id
      ORDER BY sku
    `).all();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;

    expect(tables.map((table) => table.name)).toEqual(expect.arrayContaining([
      "products", "inventory", "orders", "order_items", "inventory_adjustments",
    ]));
    expect(firstSeed).toEqual(secondSeed);
    expect(firstSeed).toHaveLength(3);
    db.close();
  });

  it("serves a health response against the isolated test database", async () => {
    const db = createTestDatabase();
    seedDatabase(db);
    const server = createApp(db).listen(0, "127.0.0.1");

    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Test API server did not bind to a TCP port.");
      }
      const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      db.close();
    }
  });
});
