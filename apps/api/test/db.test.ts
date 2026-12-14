import { describe, expect, it } from "vitest";
import { createServices } from "../src/app.js";
import { seedDatabase } from "../src/db.js";
import { createTestDatabase, startTestServer } from "./helpers.js";

describe("database foundation", () => {
  it("creates the schema and seeds a complete operational snapshot once", ({ onTestFinished }) => {
    const db = createTestDatabase();
    onTestFinished(() => { db.close(); });
    const { inventory, orders } = createServices(db);
    seedDatabase(db, Date.UTC(2026, 0, 4));
    const firstStock = inventory.list({});
    const firstOrders = orders.list({});
    const firstAdjustments = inventory.listAdjustments({});
    seedDatabase(db, Date.UTC(2026, 0, 5));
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
  });

  it("serves a health response against the isolated test database", async ({ onTestFinished }) => {
    const server = await startTestServer();
    onTestFinished(() => server.close());
    expect(await server.request("GET", "/api/health")).toEqual({ status: 200, body: { status: "ok" } });
  });
});
