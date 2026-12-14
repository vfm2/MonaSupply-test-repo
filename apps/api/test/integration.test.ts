import type { ApiErrorBody, InventoryAdjustment, InventoryLevel, Order, Product } from "@monasupply/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InsufficientStockError, InvalidStatusTransitionError } from "../src/shared/errors.js";
import { createServiceContext, startTestServer, type ServiceContext, type TestServer } from "./helpers.js";

function stockOf(ctx: ServiceContext, productId: number): number {
  return ctx.services.inventory.get(productId).quantity;
}

function adjustmentCount(ctx: ServiceContext): number {
  return (ctx.db.prepare("SELECT COUNT(*) AS count FROM inventory_adjustments").get() as { count: number }).count;
}

describe("cross-module order workflows", () => {
  let ctx: ServiceContext;
  let lamp: Product;
  let desk: Product;

  beforeEach(() => {
    ctx = createServiceContext();
    lamp = ctx.services.products.create({ name: "Lamp", sku: "lamp-1", category: "Lighting", priceCents: 5000 });
    desk = ctx.services.products.create({ name: "Desk", sku: "DESK-1", category: "Office", priceCents: 20000 });
    ctx.services.inventory.adjust(lamp.id, { delta: 5, reason: "Initial stock" });
    ctx.services.inventory.adjust(desk.id, { delta: 2, reason: "Initial stock" });
  });

  afterEach(() => ctx.db.close());

  it("creates products with an empty inventory record", () => {
    const created = ctx.services.products.create({ name: "Chair", sku: "CHR-1", category: "Office", priceCents: 0 });
    expect(created).toMatchObject({ quantity: 0, lowStockThreshold: 5 });
    expect(stockOf(ctx, created.id)).toBe(0);
  });

  it("keeps pending orders from touching inventory and preserves captured prices", () => {
    const order = ctx.services.orders.create({ items: [{ productId: lamp.id, quantity: 2 }, { productId: desk.id, quantity: 1 }] });
    expect(order).toMatchObject({ status: "pending", totalCents: 30000 });
    expect(stockOf(ctx, lamp.id)).toBe(5);
    expect(stockOf(ctx, desk.id)).toBe(2);

    ctx.services.products.update(lamp.id, { priceCents: 9999 });
    const reloaded = ctx.services.orders.get(order.id);
    expect(reloaded.totalCents).toBe(30000);
    expect(reloaded.items.find((item) => item.productId === lamp.id)?.unitPriceCents).toBe(5000);
  });

  it("deducts on confirmation and restores on cancellation exactly once", () => {
    const order = ctx.services.orders.create({ items: [{ productId: lamp.id, quantity: 3 }, { productId: desk.id, quantity: 2 }] });
    ctx.services.orders.confirm(order.id);
    expect(stockOf(ctx, lamp.id)).toBe(2);
    expect(stockOf(ctx, desk.id)).toBe(0);
    const afterConfirm = adjustmentCount(ctx);

    expect(() => ctx.services.orders.confirm(order.id)).toThrow(InvalidStatusTransitionError);
    expect(stockOf(ctx, lamp.id)).toBe(2);
    expect(stockOf(ctx, desk.id)).toBe(0);
    expect(adjustmentCount(ctx)).toBe(afterConfirm);

    expect(ctx.services.orders.cancel(order.id).status).toBe("cancelled");
    expect(stockOf(ctx, lamp.id)).toBe(5);
    expect(stockOf(ctx, desk.id)).toBe(2);
    expect(() => ctx.services.orders.cancel(order.id)).toThrow(InvalidStatusTransitionError);
    expect(stockOf(ctx, lamp.id)).toBe(5);
    expect(stockOf(ctx, desk.id)).toBe(2);

    const history = ctx.services.inventory.listAdjustments({}).filter((entry) => entry.orderId === order.id);
    expect(history).toHaveLength(4);
    expect(history).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: lamp.id, delta: -3 }),
      expect.objectContaining({ productId: desk.id, delta: -2 }),
      expect.objectContaining({ productId: lamp.id, delta: 3 }),
      expect.objectContaining({ productId: desk.id, delta: 2 }),
    ]));
  });

  it("cancels a pending order without changing stock or adjustment history", () => {
    const order = ctx.services.orders.create({ items: [{ productId: lamp.id, quantity: 3 }, { productId: desk.id, quantity: 2 }] });
    const before = ctx.services.inventory.listAdjustments({});

    expect(ctx.services.orders.cancel(order.id).status).toBe("cancelled");
    expect(stockOf(ctx, lamp.id)).toBe(5);
    expect(stockOf(ctx, desk.id)).toBe(2);
    expect(ctx.services.inventory.listAdjustments({})).toEqual(before);
  });

  it("fails confirmation without side effects when any item is short", () => {
    const first = ctx.services.orders.create({ items: [{ productId: lamp.id, quantity: 1 }, { productId: desk.id, quantity: 2 }] });
    const second = ctx.services.orders.create({ items: [{ productId: desk.id, quantity: 1 }] });
    ctx.services.orders.confirm(second.id);
    const before = adjustmentCount(ctx);

    expect(() => ctx.services.orders.confirm(first.id)).toThrow(InsufficientStockError);
    expect(ctx.services.orders.get(first.id).status).toBe("pending");
    expect(stockOf(ctx, lamp.id)).toBe(5);
    expect(stockOf(ctx, desk.id)).toBe(1);
    expect(adjustmentCount(ctx)).toBe(before);
  });

  it("does not restore inventory when a fulfilled order cannot be cancelled", () => {
    const order = ctx.services.orders.create({ items: [{ productId: desk.id, quantity: 2 }] });
    ctx.services.orders.confirm(order.id);
    ctx.services.orders.fulfill(order.id);
    expect(() => ctx.services.orders.cancel(order.id)).toThrow(InvalidStatusTransitionError);
    expect(stockOf(ctx, desk.id)).toBe(0);
  });

  it("rejects order creation when requested quantities exceed stock", () => {
    expect(() => ctx.services.orders.create({ items: [{ productId: desk.id, quantity: 3 }] })).toThrow(InsufficientStockError);
    expect(ctx.services.orders.list({})).toHaveLength(0);
  });
});

describe("HTTP API", () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await startTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it("runs the order lifecycle through the API", async () => {
    const created = await server.request("POST", "/api/products", {
      name: "Notebook", sku: "NB-1", category: "Stationery", priceCents: 1299, description: "Lined",
    });
    expect(created.status).toBe(201);
    const product = created.body as Product;
    expect(await server.request("GET", `/api/products/${product.id}`)).toEqual({ status: 200, body: product });

    expect((await server.request("POST", `/api/inventory/${product.id}/adjustments`, { delta: 4, reason: "Restock" })).status).toBe(201);
    expect((await server.request("PUT", `/api/inventory/${product.id}/threshold`, { lowStockThreshold: 2 })).status).toBe(200);

    const placed = await server.request("POST", "/api/orders", { items: [{ productId: product.id, quantity: 3 }] });
    expect(placed.status).toBe(201);
    const order = placed.body as Order;
    expect(order).toMatchObject({ status: "pending", totalCents: 3897 });

    const confirmed = await server.request("POST", `/api/orders/${order.id}/confirm`);
    expect(confirmed.status).toBe(200);
    expect((confirmed.body as Order).status).toBe("confirmed");
    const level = (await server.request("GET", `/api/inventory/${product.id}`)).body as InventoryLevel;
    expect(level).toMatchObject({ quantity: 1, isLowStock: true });

    const repeat = await server.request("POST", `/api/orders/${order.id}/confirm`);
    expect(repeat.status).toBe(409);
    expect((repeat.body as ApiErrorBody).error.code).toBe("INVALID_STATUS_TRANSITION");

    const fulfilled = await server.request("POST", `/api/orders/${order.id}/fulfill`);
    expect(fulfilled.status).toBe(200);
    expect((fulfilled.body as Order).status).toBe("fulfilled");

    const listed = (await server.request("GET", "/api/products?search=note")).body as Product[];
    expect(listed.map((item) => item.sku)).toEqual(["NB-1"]);
  });

  it("allows only one of two competing confirmations and restores the winner's stock on cancellation", async () => {
    const created = await server.request("POST", "/api/products", {
      name: "Shelf", sku: "SH-1", category: "Office", priceCents: 2500,
    });
    expect(created.status).toBe(201);
    const { id: productId } = created.body as Product;
    const inventoryPath = `/api/inventory/${productId}`;
    expect((await server.request("POST", `${inventoryPath}/adjustments`, { delta: 3, reason: "Opening stock" })).status).toBe(201);
    const items = [{ productId, quantity: 2 }];
    const first = await server.request("POST", "/api/orders", { items });
    const second = await server.request("POST", "/api/orders", { items });
    expect([first.status, second.status]).toEqual([201, 201]);
    const firstId = (first.body as Order).id;
    const secondId = (second.body as Order).id;

    const [firstResult, secondResult] = await Promise.all([
      server.request("POST", `/api/orders/${firstId}/confirm`),
      server.request("POST", `/api/orders/${secondId}/confirm`),
    ]);
    const firstWon = firstResult.status === 200;
    const [winner, loser, confirmed, rejected] = firstWon
      ? [firstId, secondId, firstResult, secondResult] as const
      : [secondId, firstId, secondResult, firstResult] as const;
    expect(confirmed).toMatchObject({ status: 200, body: { id: winner, status: "confirmed" } });
    expect(rejected).toMatchObject({ status: 409, body: {
      error: { code: "INSUFFICIENT_STOCK", details: [{ productId, requested: 2, available: 1 }] },
    } });
    expect(await server.request("GET", `/api/orders/${loser}`)).toMatchObject({ status: 200, body: { status: "pending" } });
    expect(await server.request("GET", inventoryPath)).toMatchObject({ status: 200, body: { quantity: 1 } });

    const history = async () => {
      const response = await server.request("GET", `/api/inventory/adjustments?productId=${productId}`);
      expect(response.status).toBe(200);
      return (response.body as InventoryAdjustment[]).map(({ orderId, delta }) => ({ orderId, delta }));
    };
    expect(await history()).toEqual([{ orderId: winner, delta: -2 }, { orderId: null, delta: 3 }]);

    const cancelled = await server.request("POST", `/api/orders/${winner}/cancel`);
    expect(cancelled).toMatchObject({ status: 200, body: { status: "cancelled" } });
    expect(await server.request("GET", inventoryPath)).toMatchObject({ status: 200, body: { quantity: 3 } });
    expect(await history()).toEqual([
      { orderId: winner, delta: 2 }, { orderId: winner, delta: -2 }, { orderId: null, delta: 3 },
    ]);
  });

  it("returns structured errors", async () => {
    const malformed = await server.request("POST", "/api/products", "{not json");
    expect(malformed.status).toBe(400);
    expect((malformed.body as ApiErrorBody).error.code).toBe("VALIDATION_ERROR");

    const missing = await server.request("GET", "/api/orders/999");
    expect(missing.status).toBe(404);
    expect((missing.body as ApiErrorBody).error.code).toBe("NOT_FOUND");
  });
});
