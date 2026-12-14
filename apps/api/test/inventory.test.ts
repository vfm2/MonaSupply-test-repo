import type { ApiErrorBody, InventoryLevel } from "@monasupply/contracts";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDatabase } from "../src/db.js";
import { createInventoryRouter } from "../src/modules/inventory/routes.js";
import { createInventoryService } from "../src/modules/inventory/service.js";
import type { InventoryService } from "../src/modules/inventory/contract.js";
import { InsufficientStockError, NotFoundError, ValidationError } from "../src/shared/errors.js";
import { errorHandler } from "../src/shared/http.js";
import { createTestClock, createTestDatabase } from "./support/database.js";

let db: AppDatabase;
let service: InventoryService;

function insertProduct(name: string, sku: string): number {
  const result = db.prepare(`
    INSERT INTO products (name, sku, category, price_cents, created_at)
    VALUES (?, ?, 'Test', 100, '2025-01-01T00:00:00.000Z')
  `).run(name, sku);
  return Number(result.lastInsertRowid);
}

function createStockedProduct(name: string, sku: string, quantity: number): number {
  const id = insertProduct(name, sku);
  service.initialize(id);
  if (quantity > 0) service.adjust(id, { delta: quantity, reason: "Initial stock" });
  return id;
}

function adjustmentCount(): number {
  return (db.prepare("SELECT COUNT(*) AS count FROM inventory_adjustments").get() as { count: number }).count;
}

beforeEach(() => {
  db = createTestDatabase();
  service = createInventoryService({ db, clock: createTestClock() });
});

afterEach(() => {
  db.close();
});

describe("inventory service", () => {
  it("initializes a zero-quantity record with the default threshold", () => {
    const id = insertProduct("Widget", "W-1");
    service.initialize(id);

    expect(service.get(id)).toEqual({
      productId: id,
      productName: "Widget",
      sku: "W-1",
      quantity: 0,
      lowStockThreshold: 5,
      isLowStock: true,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(() => service.get(999)).toThrow(NotFoundError);
  });

  it("applies manual adjustments up and down and records history", () => {
    const id = createStockedProduct("Widget", "W-1", 10);
    const level = service.adjust(id, { delta: -3, reason: "  Damaged  " });

    expect(level.quantity).toBe(7);
    expect(level.updatedAt).toBe("2026-01-01T00:00:02.000Z");
    expect(service.listAdjustments({})).toEqual([
      { id: 2, productId: id, productName: "Widget", delta: -3, reason: "Damaged", orderId: null, createdAt: "2026-01-01T00:00:02.000Z" },
      { id: 1, productId: id, productName: "Widget", delta: 10, reason: "Initial stock", orderId: null, createdAt: "2026-01-01T00:00:01.000Z" },
    ]);
  });

  it("rejects adjustments that would make stock negative without writing", () => {
    const id = createStockedProduct("Widget", "W-1", 2);
    const before = service.get(id);

    let caught: unknown;
    try {
      service.adjust(id, { delta: -5, reason: "Sale" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(InsufficientStockError);
    expect((caught as InsufficientStockError).shortages).toEqual([{ productId: id, requested: 5, available: 2 }]);
    expect(service.get(id)).toEqual(before);
    expect(adjustmentCount()).toBe(1);
  });

  it("validates adjustment input", () => {
    const id = createStockedProduct("Widget", "W-1", 0);
    const invalid: unknown[] = [
      null,
      [],
      { delta: 0, reason: "x" },
      { delta: 1.5, reason: "x" },
      { delta: "1", reason: "x" },
      { delta: 1, reason: "   " },
      { delta: 1 },
      { delta: 1, reason: "x".repeat(201) },
    ];
    for (const input of invalid) expect(() => service.adjust(id, input)).toThrow(ValidationError);
    expect(() => service.adjust(999, { delta: 1, reason: "x" })).toThrow(NotFoundError);
    expect(adjustmentCount()).toBe(0);
  });

  it("configures the low-stock threshold and filters low-stock items", () => {
    const low = createStockedProduct("Bolt", "B-1", 3);
    const healthy = createStockedProduct("Anchor", "A-1", 20);

    expect(service.list({}).map((level) => level.productId)).toEqual([healthy, low]);
    expect(service.list({ lowStockOnly: true }).map((level) => level.productId)).toEqual([low]);

    const updated = service.setLowStockThreshold(low, { lowStockThreshold: 2 });
    expect(updated).toMatchObject({ lowStockThreshold: 2, isLowStock: false });
    expect(service.setLowStockThreshold(healthy, { lowStockThreshold: 20 }).isLowStock).toBe(true);

    for (const input of [{ lowStockThreshold: -1 }, { lowStockThreshold: 1.2 }, {}, "5"]) {
      expect(() => service.setLowStockThreshold(low, input)).toThrow(ValidationError);
    }
    expect(() => service.setLowStockThreshold(999, { lowStockThreshold: 1 })).toThrow(NotFoundError);
  });

  it("filters adjustment history by product", () => {
    const a = createStockedProduct("A", "A-1", 5);
    const b = createStockedProduct("B", "B-1", 5);
    service.adjust(a, { delta: 1, reason: "Recount" });

    expect(service.listAdjustments({ productId: a }).map((adj) => adj.delta)).toEqual([1, 5]);
    expect(service.listAdjustments({ productId: b })).toHaveLength(1);
  });

  it("returns levels only for existing ids", () => {
    const a = createStockedProduct("A", "A-1", 5);
    const levels = service.getLevels([a, 999]);
    expect([...levels.keys()]).toEqual([a]);
  });

  it("aggregates requests when finding shortages", () => {
    const a = createStockedProduct("A", "A-1", 5);
    const b = createStockedProduct("B", "B-1", 5);

    expect(service.findShortages([
      { productId: b, quantity: 3 },
      { productId: a, quantity: 3 },
      { productId: b, quantity: 3 },
      { productId: 999, quantity: 1 },
      { productId: a, quantity: 2 },
    ])).toEqual([
      { productId: b, requested: 6, available: 5 },
      { productId: 999, requested: 1, available: 0 },
    ]);
  });

  it("applies changes across products all-or-nothing", () => {
    const a = createStockedProduct("A", "A-1", 5);
    const b = createStockedProduct("B", "B-1", 1);
    const historyBefore = adjustmentCount();

    expect(() => service.applyChanges([
      { productId: a, delta: -2, reason: "Order", orderId: null },
      { productId: b, delta: -1, reason: "Order", orderId: null },
      { productId: b, delta: -1, reason: "Order", orderId: null },
    ])).toThrow(expect.objectContaining({ shortages: [{ productId: b, requested: 2, available: 1 }] }));
    expect(service.get(a).quantity).toBe(5);
    expect(service.get(b).quantity).toBe(1);
    expect(adjustmentCount()).toBe(historyBefore);

    service.applyChanges([
      { productId: a, delta: -2, reason: "Order", orderId: null },
      { productId: b, delta: -1, reason: "Order", orderId: null },
    ]);
    expect(service.get(a).quantity).toBe(3);
    expect(service.get(b).quantity).toBe(0);
    expect(adjustmentCount()).toBe(historyBefore + 2);

    service.applyChanges([]);
    expect(() => service.applyChanges([{ productId: a, delta: 0, reason: "x", orderId: null }])).toThrow(ValidationError);
  });

  it("rolls back applied changes when an outer transaction fails", () => {
    const a = createStockedProduct("A", "A-1", 5);
    const historyBefore = adjustmentCount();

    expect(() => db.transaction(() => {
      service.applyChanges([{ productId: a, delta: -2, reason: "Order", orderId: null }]);
      throw new Error("outer failure");
    })()).toThrow("outer failure");
    expect(service.get(a).quantity).toBe(5);
    expect(adjustmentCount()).toBe(historyBefore);
  });
});

describe("inventory routes", () => {
  async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
    const app = express();
    app.use(express.json());
    app.use("/api/inventory", createInventoryRouter(service));
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port.");
      await run(`http://127.0.0.1:${address.port}/api/inventory`);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  }

  function send(url: string, method: string, body: unknown): Promise<Response> {
    return fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  it("serves inventory endpoints and maps errors", async () => {
    const id = createStockedProduct("Widget", "W-1", 3);

    await withServer(async (base) => {
      const adjusted = await send(`${base}/${id}/adjustments`, "POST", { delta: 4, reason: "Restock" });
      expect(adjusted.status).toBe(201);
      expect((await adjusted.json() as InventoryLevel).quantity).toBe(7);

      const threshold = await send(`${base}/${id}/threshold`, "PUT", { lowStockThreshold: 10 });
      expect(threshold.status).toBe(200);
      expect((await threshold.json() as InventoryLevel).isLowStock).toBe(true);

      expect(await (await fetch(`${base}?lowStock=true`)).json()).toHaveLength(1);
      expect(await (await fetch(`${base}/${id}`)).json()).toMatchObject({ productId: id, quantity: 7 });
      expect(await (await fetch(`${base}/adjustments?productId=${id}`)).json()).toHaveLength(2);

      const badQuery = await fetch(`${base}?lowStock=yes`);
      expect(badQuery.status).toBe(400);
      expect((await badQuery.json() as ApiErrorBody).error.code).toBe("VALIDATION_ERROR");

      const badId = await fetch(`${base}/abc`);
      expect(badId.status).toBe(400);

      const missing = await fetch(`${base}/999`);
      expect(missing.status).toBe(404);
      expect((await missing.json() as ApiErrorBody).error.code).toBe("NOT_FOUND");

      const shortage = await send(`${base}/${id}/adjustments`, "POST", { delta: -100, reason: "Sale" });
      expect(shortage.status).toBe(409);
      expect(await shortage.json()).toEqual({
        error: {
          code: "INSUFFICIENT_STOCK",
          message: "Insufficient stock for one or more products.",
          details: [{ productId: id, requested: 100, available: 7 }],
        },
      });
    });
  });
});
