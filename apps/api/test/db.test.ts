import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp, createServices } from "../src/app.js";
import { migrate, seedDatabase, type AppDatabase } from "../src/db.js";

function createTestDatabase(): AppDatabase {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

describe("database foundation", () => {
  it("creates the schema and seeds a complete operational snapshot once", () => {
    const db = createTestDatabase();
    const { inventory, orders } = createServices(db);
    seedDatabase(db);
    const firstStock = inventory.list({});
    const firstOrders = orders.list({});
    const firstAdjustments = inventory.listAdjustments({});
    seedDatabase(db);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;

    expect(tables.map((table) => table.name)).toEqual(expect.arrayContaining([
      "products", "inventory", "orders", "order_items", "inventory_adjustments",
    ]));
    expect(inventory.list({})).toEqual(firstStock);
    expect(orders.list({})).toEqual(firstOrders);
    expect(inventory.listAdjustments({})).toEqual(firstAdjustments);
    expect(firstStock.some((level) => level.quantity === 0)).toBe(true);
    expect(firstStock.some((level) => level.quantity > 0 && level.isLowStock)).toBe(true);
    expect(new Set(firstOrders.map((order) => order.status))).toEqual(new Set(["pending", "confirmed", "fulfilled", "cancelled"]));
    const fulfilled = firstOrders.find((order) => order.items.some((item) => item.sku === "TECH-042"));
    expect(fulfilled).toMatchObject({ status: "fulfilled" });
    expect(firstAdjustments).toContainEqual(expect.objectContaining({ orderId: fulfilled?.id, delta: -2 }));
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
