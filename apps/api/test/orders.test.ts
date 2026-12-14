import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDatabase } from "../src/db.js";
import type { InventoryService, StockChange, StockRequest } from "../src/modules/inventory/contract.js";
import { createOrdersRouter } from "../src/modules/orders/routes.js";
import { createOrdersService, type OrdersServiceDeps } from "../src/modules/orders/service.js";
import type { OrdersService } from "../src/modules/orders/contract.js";
import type { ProductSnapshot, ProductsService } from "../src/modules/products/contract.js";
import {
  InsufficientStockError,
  InvalidStatusTransitionError,
  NotFoundError,
  ValidationError,
} from "../src/shared/errors.js";
import { errorHandler } from "../src/shared/http.js";
import { createTestClock, createTestDatabase } from "./support/database.js";

const NOW = "2026-01-01T00:00:00.000Z";

function insertProduct(db: AppDatabase, sku: string, priceCents: number, quantity: number | null): number {
  const id = Number(db.prepare(`
    INSERT INTO products (name, sku, category, price_cents, description, created_at)
    VALUES (?, ?, 'Test', ?, '', ?)
  `).run(`Product ${sku}`, sku, priceCents, NOW).lastInsertRowid);
  if (quantity !== null) {
    db.prepare("INSERT INTO inventory (product_id, quantity, updated_at) VALUES (?, ?, ?)").run(id, quantity, NOW);
  }
  return id;
}

function fakeProducts(db: AppDatabase): Pick<ProductsService, "findSnapshots"> {
  return {
    findSnapshots(ids) {
      const rows = db.prepare(
        "SELECT id, name, sku, price_cents AS priceCents FROM products WHERE id IN (SELECT value FROM json_each(?))",
      ).all(JSON.stringify(ids)) as ProductSnapshot[];
      return new Map(rows.map((row) => [row.id, row]));
    },
  };
}

/** Honors the InventoryService contract using raw SQL on the inventory tables. */
function fakeInventory(db: AppDatabase): Pick<InventoryService, "findShortages" | "applyChanges"> {
  const available = (productId: number): number =>
    (db.prepare("SELECT quantity FROM inventory WHERE product_id = ?").get(productId) as { quantity: number } | undefined)
      ?.quantity ?? 0;
  return {
    findShortages(requests: StockRequest[]) {
      const totals = new Map<number, number>();
      for (const r of requests) totals.set(r.productId, (totals.get(r.productId) ?? 0) + r.quantity);
      return [...totals]
        .map(([productId, requested]) => ({ productId, requested, available: available(productId) }))
        .filter((s) => s.requested > s.available);
    },
    applyChanges(changes: StockChange[]) {
      db.transaction(() => {
        const totals = new Map<number, number>();
        for (const c of changes) totals.set(c.productId, (totals.get(c.productId) ?? 0) + c.delta);
        const shortages = [...totals]
          .filter(([productId, delta]) => available(productId) + delta < 0)
          .map(([productId, delta]) => ({ productId, requested: -delta, available: available(productId) }));
        if (shortages.length > 0) throw new InsufficientStockError(shortages);
        for (const c of changes) {
          db.prepare("UPDATE inventory SET quantity = quantity + ?, updated_at = ? WHERE product_id = ?")
            .run(c.delta, NOW, c.productId);
          db.prepare(`
            INSERT INTO inventory_adjustments (product_id, delta, reason, order_id, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(c.productId, c.delta, c.reason, c.orderId, NOW);
        }
      })();
    },
  };
}

function stock(db: AppDatabase, productId: number): number {
  return (db.prepare("SELECT quantity FROM inventory WHERE product_id = ?").get(productId) as { quantity: number }).quantity;
}

function adjustments(db: AppDatabase): Array<{ product_id: number; delta: number; reason: string; order_id: number | null }> {
  return db.prepare("SELECT product_id, delta, reason, order_id FROM inventory_adjustments ORDER BY id").all() as Array<{
    product_id: number; delta: number; reason: string; order_id: number | null;
  }>;
}

function orderStatus(db: AppDatabase, id: number): string {
  return (db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string }).status;
}

describe("orders service", () => {
  let db: AppDatabase;
  let service: OrdersService;
  let deps: OrdersServiceDeps;
  let desk: number;
  let lamp: number;

  beforeEach(() => {
    db = createTestDatabase();
    desk = insertProduct(db, "DESK-1", 2500, 10);
    lamp = insertProduct(db, "LAMP-1", 7000, 3);
    deps = { db, clock: createTestClock(), products: fakeProducts(db), inventory: fakeInventory(db) };
    service = createOrdersService(deps);
  });

  afterEach(() => db.close());

  function expectValidation(input: unknown): ValidationError {
    try {
      service.create(input);
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      return error as ValidationError;
    }
    throw new Error("Expected ValidationError");
  }

  describe("create", () => {
    it("rejects malformed bodies", () => {
      expectValidation(null);
      expectValidation({});
      expectValidation({ items: [] });
      expectValidation({ items: Array.from({ length: 101 }, (_, i) => ({ productId: i + 1, quantity: 1 })) });
      expectValidation({ items: ["nope"] });
    });

    it("collects item field errors", () => {
      const error = expectValidation({
        items: [{ productId: 0, quantity: 1 }, { productId: desk, quantity: 0 }, { productId: lamp, quantity: 1.5 }],
      });
      expect(error.details).toEqual([
        { field: "items[0].productId", message: expect.any(String) },
        { field: "items[1].quantity", message: expect.any(String) },
        { field: "items[2].quantity", message: expect.any(String) },
      ]);
    });

    it("rejects duplicate product ids", () => {
      const error = expectValidation({ items: [{ productId: desk, quantity: 1 }, { productId: desk, quantity: 2 }] });
      expect(error.details).toEqual([{ field: "items[1].productId", message: expect.stringContaining("more than once") }]);
    });

    it("rejects unknown products listing the missing ids", () => {
      const error = expectValidation({ items: [{ productId: desk, quantity: 1 }, { productId: 999, quantity: 1 }] });
      expect(error.message).toContain("999");
      expect(db.prepare("SELECT COUNT(*) AS c FROM orders").get()).toEqual({ c: 0 });
    });

    it("rejects insufficient stock with shortages", () => {
      const noInventory = insertProduct(db, "GHOST-1", 100, null);
      expect(() => service.create({
        items: [{ productId: lamp, quantity: 4 }, { productId: desk, quantity: 1 }, { productId: noInventory, quantity: 1 }],
      })).toThrow(expect.objectContaining({
        shortages: [
          { productId: lamp, requested: 4, available: 3 },
          { productId: noInventory, requested: 1, available: 0 },
        ],
      }));
      expect(db.prepare("SELECT COUNT(*) AS c FROM orders").get()).toEqual({ c: 0 });
    });

    it("creates a pending order capturing prices without touching inventory", () => {
      const order = service.create({ items: [{ productId: lamp, quantity: 2 }, { productId: desk, quantity: 3 }] });
      expect(order).toEqual({
        id: expect.any(Number),
        status: "pending",
        totalCents: 2 * 7000 + 3 * 2500,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        items: [
          { id: expect.any(Number), productId: lamp, productName: "Product LAMP-1", sku: "LAMP-1", quantity: 2, unitPriceCents: 7000, lineTotalCents: 14000 },
          { id: expect.any(Number), productId: desk, productName: "Product DESK-1", sku: "DESK-1", quantity: 3, unitPriceCents: 2500, lineTotalCents: 7500 },
        ],
      });
      expect(stock(db, lamp)).toBe(3);
      expect(stock(db, desk)).toBe(10);
      expect(adjustments(db)).toEqual([]);

      db.prepare("UPDATE products SET price_cents = 1, name = 'Renamed' WHERE id = ?").run(lamp);
      expect(service.get(order.id)).toEqual(order);
    });
  });

  it("get throws NotFoundError for unknown orders", () => {
    expect(() => service.get(42)).toThrow(NotFoundError);
    for (const action of [service.confirm, service.fulfill, service.cancel]) {
      expect(() => action(42)).toThrow(NotFoundError);
    }
  });

  describe("confirm", () => {
    it("deducts inventory and records reason and order id", () => {
      const { id } = service.create({ items: [{ productId: desk, quantity: 4 }, { productId: lamp, quantity: 3 }] });
      const confirmed = service.confirm(id);
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.updatedAt).not.toBe(confirmed.createdAt);
      expect(stock(db, desk)).toBe(6);
      expect(stock(db, lamp)).toBe(0);
      expect(adjustments(db)).toEqual([
        { product_id: desk, delta: -4, reason: `Order #${id} confirmed`, order_id: id },
        { product_id: lamp, delta: -3, reason: `Order #${id} confirmed`, order_id: id },
      ]);

      expect(() => service.confirm(id)).toThrow(InvalidStatusTransitionError);
      expect(adjustments(db)).toHaveLength(2);
      expect(stock(db, desk)).toBe(6);
    });

    it("leaves status and stock unchanged when stock ran out", () => {
      const first = service.create({ items: [{ productId: lamp, quantity: 2 }] });
      const second = service.create({ items: [{ productId: desk, quantity: 1 }, { productId: lamp, quantity: 2 }] });
      service.confirm(first.id);
      expect(() => service.confirm(second.id)).toThrow(InsufficientStockError);
      expect(orderStatus(db, second.id)).toBe("pending");
      expect(stock(db, desk)).toBe(10);
      expect(stock(db, lamp)).toBe(1);
      expect(adjustments(db)).toHaveLength(1);
    });

    it("rolls back inventory changes if the conditional status update fails", () => {
      const inventory = fakeInventory(db);
      const racing = createOrdersService({
        ...deps,
        inventory: {
          findShortages: inventory.findShortages,
          applyChanges(changes) {
            inventory.applyChanges(changes);
            // Simulate a concurrent transition so the guarded update matches no row.
            db.prepare("UPDATE orders SET status = 'cancelled'").run();
          },
        },
      });
      const { id } = racing.create({ items: [{ productId: desk, quantity: 2 }] });
      expect(() => racing.confirm(id)).toThrow(InvalidStatusTransitionError);
      expect(orderStatus(db, id)).toBe("pending");
      expect(stock(db, desk)).toBe(10);
      expect(adjustments(db)).toEqual([]);
    });
  });

  describe("cancel", () => {
    it("cancels a pending order without touching inventory", () => {
      const { id } = service.create({ items: [{ productId: desk, quantity: 2 }] });
      expect(service.cancel(id).status).toBe("cancelled");
      expect(stock(db, desk)).toBe(10);
      expect(adjustments(db)).toEqual([]);
    });

    it("restores inventory exactly once when cancelling a confirmed order", () => {
      const { id } = service.create({ items: [{ productId: desk, quantity: 2 }, { productId: lamp, quantity: 1 }] });
      service.confirm(id);
      expect(service.cancel(id).status).toBe("cancelled");
      expect(stock(db, desk)).toBe(10);
      expect(stock(db, lamp)).toBe(3);
      expect(adjustments(db).slice(2)).toEqual([
        { product_id: desk, delta: 2, reason: `Order #${id} cancelled`, order_id: id },
        { product_id: lamp, delta: 1, reason: `Order #${id} cancelled`, order_id: id },
      ]);

      expect(() => service.cancel(id)).toThrow(InvalidStatusTransitionError);
      expect(adjustments(db)).toHaveLength(4);
      expect(stock(db, desk)).toBe(10);
    });
  });

  it("fulfills confirmed orders without inventory changes", () => {
    const { id } = service.create({ items: [{ productId: desk, quantity: 2 }] });
    service.confirm(id);
    expect(service.fulfill(id).status).toBe("fulfilled");
    expect(stock(db, desk)).toBe(8);
    expect(adjustments(db)).toHaveLength(1);
  });

  it("rejects every invalid transition", () => {
    const pending = service.create({ items: [{ productId: desk, quantity: 1 }] }).id;
    const confirmed = service.create({ items: [{ productId: desk, quantity: 1 }] }).id;
    service.confirm(confirmed);
    const fulfilled = service.create({ items: [{ productId: desk, quantity: 1 }] }).id;
    service.confirm(fulfilled);
    service.fulfill(fulfilled);
    const cancelled = service.create({ items: [{ productId: desk, quantity: 1 }] }).id;
    service.cancel(cancelled);
    const before = { stock: stock(db, desk), adjustments: adjustments(db).length };

    const invalid: Array<[number, keyof Pick<OrdersService, "confirm" | "fulfill" | "cancel">]> = [
      [pending, "fulfill"],
      [confirmed, "confirm"],
      [fulfilled, "confirm"], [fulfilled, "fulfill"], [fulfilled, "cancel"],
      [cancelled, "confirm"], [cancelled, "fulfill"], [cancelled, "cancel"],
    ];
    for (const [id, action] of invalid) {
      const status = orderStatus(db, id);
      expect(() => service[action](id), `${status} -> ${action}`).toThrow(InvalidStatusTransitionError);
      expect(orderStatus(db, id)).toBe(status);
    }
    expect({ stock: stock(db, desk), adjustments: adjustments(db).length }).toEqual(before);
  });

  it("lists newest first with an optional validated status filter", () => {
    const a = service.create({ items: [{ productId: desk, quantity: 1 }] });
    const b = service.create({ items: [{ productId: lamp, quantity: 1 }] });
    const c = service.create({ items: [{ productId: desk, quantity: 2 }, { productId: lamp, quantity: 1 }] });
    service.confirm(b.id);

    const all = service.list({});
    expect(all.map((o) => o.id)).toEqual([c.id, b.id, a.id]);
    expect(all[0]?.items.map((i) => i.productId)).toEqual([desk, lamp]);
    expect(service.list({ status: "confirmed" }).map((o) => o.id)).toEqual([b.id]);
    expect(service.list({ status: "pending" }).map((o) => o.id)).toEqual([c.id, a.id]);
    expect(service.list({ status: "fulfilled" })).toEqual([]);
    expect(() => service.list({ status: "shipped" as never })).toThrow(ValidationError);
  });
});

describe("orders router", () => {
  let db: AppDatabase;
  let server: ReturnType<ReturnType<typeof express>["listen"]>;
  let base: string;
  let desk: number;

  beforeEach(async () => {
    db = createTestDatabase();
    desk = insertProduct(db, "DESK-1", 2500, 5);
    const service = createOrdersService({
      db, clock: createTestClock(), products: fakeProducts(db), inventory: fakeInventory(db),
    });
    const app = express();
    app.use(express.json());
    app.use("/api/orders", createOrdersRouter(service));
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/orders`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.close();
  });

  const post = (path: string, body?: unknown) => fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  it("handles the order lifecycle over HTTP", async () => {
    const created = await post("", { items: [{ productId: desk, quantity: 2 }] });
    expect(created.status).toBe(201);
    const order = await created.json() as { id: number; status: string };
    expect(order.status).toBe("pending");

    expect((await fetch(`${base}/${order.id}`)).status).toBe(200);
    const confirmed = await post(`/${order.id}/confirm`);
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ status: "confirmed" });
    expect((await post(`/${order.id}/fulfill`)).status).toBe(200);

    const conflict = await post(`/${order.id}/cancel`);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: { code: "INVALID_STATUS_TRANSITION" } });

    const list = await fetch(`${base}?status=fulfilled`);
    expect(list.status).toBe(200);
    expect(await list.json()).toHaveLength(1);
  });

  it("maps errors to 400, 404 and 409", async () => {
    const invalid = await post("", { items: [] });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect((await fetch(`${base}?status=bogus`)).status).toBe(400);
    expect((await fetch(`${base}/abc`)).status).toBe(400);

    const missing = await fetch(`${base}/999`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "NOT_FOUND" } });

    const shortage = await post("", { items: [{ productId: desk, quantity: 6 }] });
    expect(shortage.status).toBe(409);
    expect(await shortage.json()).toMatchObject({
      error: { code: "INSUFFICIENT_STOCK", details: [{ productId: desk, requested: 6, available: 5 }] },
    });
  });
});
