import type { ApiErrorBody, InventoryLevel, Product } from "@monasupply/contracts";
import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDatabase } from "../src/db.js";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "../src/modules/inventory/contract.js";
import { createProductsRouter } from "../src/modules/products/routes.js";
import { createProductsService, type ProductsServiceDeps } from "../src/modules/products/service.js";
import { NotFoundError, SkuConflictError, ValidationError } from "../src/shared/errors.js";
import { errorHandler } from "../src/shared/http.js";
import { createTestClock, createTestDatabase } from "./support/database.js";

type FakeInventory = ProductsServiceDeps["inventory"] & { failNextInitialize: boolean };

function createFakeInventory(db: AppDatabase, clock = createTestClock()): FakeInventory {
  const fake: FakeInventory = {
    failNextInitialize: false,
    initialize(productId) {
      db.prepare("INSERT INTO inventory (product_id, quantity, updated_at) VALUES (?, 0, ?)").run(productId, clock());
      if (fake.failNextInitialize) {
        fake.failNextInitialize = false;
        throw new Error("inventory unavailable");
      }
    },
    getLevels(productIds) {
      const levels = new Map<number, InventoryLevel>();
      const rows = db.prepare(`
        SELECT p.id AS productId, p.name AS productName, p.sku, i.quantity,
               i.low_stock_threshold AS lowStockThreshold, i.updated_at AS updatedAt
        FROM inventory i JOIN products p ON p.id = i.product_id
      `).all() as Array<Omit<InventoryLevel, "isLowStock">>;
      for (const row of rows) {
        if (productIds.includes(row.productId)) {
          levels.set(row.productId, { ...row, isLowStock: row.quantity <= row.lowStockThreshold });
        }
      }
      return levels;
    },
  };
  return fake;
}

const validInput = {
  name: "Walnut Pen Holder",
  sku: "desk-100",
  category: "Office",
  priceCents: 1500,
  description: "Hand-finished walnut.",
};

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw.");
}

function fieldsOf(error: unknown): string[] {
  expect(error).toBeInstanceOf(ValidationError);
  return ((error as ValidationError).details as Array<{ field: string }>).map((detail) => detail.field);
}

describe("products service", () => {
  let db: AppDatabase;
  let inventory: FakeInventory;
  let service: ReturnType<typeof createProductsService>;

  beforeEach(() => {
    db = createTestDatabase();
    inventory = createFakeInventory(db);
    service = createProductsService({ db, clock: createTestClock(), inventory });
  });

  afterEach(() => db.close());

  it("creates a normalized product with an inventory record and reads it back", () => {
    const created = service.create({ ...validInput, name: "  Walnut Pen Holder ", sku: " desk-100 ", extra: true });

    expect(created).toEqual<Product>({
      id: created.id,
      name: "Walnut Pen Holder",
      sku: "DESK-100",
      category: "Office",
      priceCents: 1500,
      description: "Hand-finished walnut.",
      quantity: 0,
      lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
    });
    expect(service.get(created.id)).toEqual(created);
    expect(db.prepare("SELECT quantity FROM inventory WHERE product_id = ?").get(created.id)).toEqual({ quantity: 0 });
    expect(service.list({})).toEqual([created]);
  });

  it("defaults description to an empty string", () => {
    const { description, ...withoutDescription } = validInput;
    void description;
    expect(service.create(withoutDescription).description).toBe("");
  });

  it("reports inventory levels and falls back when a level is missing", () => {
    const product = service.create(validInput);
    db.prepare("UPDATE inventory SET quantity = 7, low_stock_threshold = 2 WHERE product_id = ?").run(product.id);
    expect(service.get(product.id)).toMatchObject({ quantity: 7, lowStockThreshold: 2 });

    db.prepare("DELETE FROM inventory WHERE product_id = ?").run(product.id);
    expect(service.get(product.id)).toMatchObject({ quantity: 0, lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD });
  });

  it("rolls back the product insert when inventory initialization fails", () => {
    inventory.failNextInitialize = true;
    expect(() => service.create(validInput)).toThrow("inventory unavailable");
    expect(db.prepare("SELECT COUNT(*) AS count FROM products").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM inventory").get()).toEqual({ count: 0 });
  });

  it("throws NotFoundError for missing products", () => {
    expect(() => service.get(999)).toThrow(NotFoundError);
    expect(() => service.update(999, { name: "x" })).toThrow(NotFoundError);
  });

  it.each([
    ["name", { name: "   " }],
    ["name", { name: "x".repeat(121) }],
    ["name", { name: 42 }],
    ["sku", { sku: "-ABC" }],
    ["sku", { sku: "AB C" }],
    ["sku", { sku: "A".repeat(33) }],
    ["category", { category: "" }],
    ["category", { category: "c".repeat(61) }],
    ["description", { description: "d".repeat(1001) }],
    ["description", { description: null }],
    ["priceCents", { priceCents: 12.5 }],
    ["priceCents", { priceCents: "1200" }],
    ["priceCents", { priceCents: -1 }],
  ])("rejects an invalid %s on create and update", (field, override) => {
    expect(fieldsOf(catchError(() => service.create({ ...validInput, ...override })))).toEqual([field]);
    const product = service.create(validInput);
    expect(fieldsOf(catchError(() => service.update(product.id, override)))).toEqual([field]);
  });

  it("collects every missing required field", () => {
    expect(fieldsOf(catchError(() => service.create({})))).toEqual(["name", "sku", "category", "priceCents"]);
    expect(() => service.create(null)).toThrow(ValidationError);
    expect(() => service.create([])).toThrow(ValidationError);
  });

  it("rejects an update with no known fields", () => {
    const product = service.create(validInput);
    expect(() => service.update(product.id, {})).toThrow(ValidationError);
    expect(() => service.update(product.id, { unknown: "value" })).toThrow(ValidationError);
  });

  it("applies partial updates without touching other fields", () => {
    const product = service.create(validInput);
    const updated = service.update(product.id, { priceCents: 0, description: "  " });
    expect(updated).toEqual({ ...product, priceCents: 0, description: "" });
    expect(service.update(product.id, { sku: "desk-100" }).sku).toBe("DESK-100");
  });

  it("enforces case-insensitive SKU uniqueness on create and update", () => {
    service.create(validInput);
    const other = service.create({ ...validInput, sku: "DESK-200" });

    expect(() => service.create({ ...validInput, sku: "Desk-100" })).toThrow(SkuConflictError);
    expect(() => service.update(other.id, { sku: "desk-100" })).toThrow(SkuConflictError);
    expect(service.get(other.id).sku).toBe("DESK-200");
    expect(db.prepare("SELECT COUNT(*) AS count FROM products").get()).toEqual({ count: 2 });
  });

  it("maps a SQLite UNIQUE violation on sku to SkuConflictError", () => {
    service.create(validInput);
    // Simulate a race: a row with the same SKU appears after the pre-check lookup would have run.
    const racing = createProductsService({
      db,
      clock: createTestClock(),
      inventory: {
        ...inventory,
        initialize: () => {
          db.prepare("UPDATE products SET sku = 'DESK-100' WHERE sku = 'RACE-1'").run();
        },
      },
    });
    expect(() => racing.create({ ...validInput, sku: "race-1" })).toThrow(SkuConflictError);
  });

  describe("list", () => {
    beforeEach(() => {
      service.create({ name: "banana stand", sku: "FRT-1", category: "Food", priceCents: 500, description: "50% off" });
      service.create({ name: "Apple crate", sku: "FRT-2", category: "food", priceCents: 1500 });
      service.create({ name: "Cable_Tidy", sku: "OFC-1", category: "Office", priceCents: 2500, description: "desk cable" });
    });

    const names = (products: Product[]) => products.map((product) => product.name);

    it("orders by name case-insensitively", () => {
      expect(names(service.list({}))).toEqual(["Apple crate", "banana stand", "Cable_Tidy"]);
    });

    it("searches name, sku and description case-insensitively", () => {
      expect(names(service.list({ search: "APPLE" }))).toEqual(["Apple crate"]);
      expect(names(service.list({ search: "frt" }))).toEqual(["Apple crate", "banana stand"]);
      expect(names(service.list({ search: "CABLE" }))).toEqual(["Cable_Tidy"]);
      expect(names(service.list({ search: "   " }))).toHaveLength(3);
    });

    it("escapes LIKE wildcards in search", () => {
      expect(names(service.list({ search: "%" }))).toEqual(["banana stand"]);
      expect(names(service.list({ search: "_" }))).toEqual(["Cable_Tidy"]);
      expect(names(service.list({ search: "e_c" }))).toEqual([]);
    });

    it("filters by exact category, case-insensitively", () => {
      expect(names(service.list({ category: "FOOD" }))).toEqual(["Apple crate", "banana stand"]);
      expect(names(service.list({ category: "Foo" }))).toEqual([]);
    });

    it("filters by inclusive price range and combines filters", () => {
      expect(names(service.list({ minPriceCents: 1500, maxPriceCents: 2500 }))).toEqual(["Apple crate", "Cable_Tidy"]);
      expect(names(service.list({ maxPriceCents: 500 }))).toEqual(["banana stand"]);
      expect(names(service.list({ category: "food", minPriceCents: 1000, search: "crate" }))).toEqual(["Apple crate"]);
      expect(names(service.list({ minPriceCents: 1500, maxPriceCents: 1500 }))).toEqual(["Apple crate"]);
    });

    it("rejects invalid query values", () => {
      expect(fieldsOf(catchError(() => service.list({ minPriceCents: 10, maxPriceCents: 5 })))).toEqual(["minPriceCents"]);
      expect(() => service.list({ minPriceCents: -1 })).toThrow(ValidationError);
      expect(() => service.list({ maxPriceCents: 1.5 })).toThrow(ValidationError);
    });
  });

  it("returns deduplicated snapshots for existing ids only", () => {
    const a = service.create(validInput);
    const b = service.create({ ...validInput, sku: "DESK-200", name: "Other", priceCents: 99 });

    const snapshots = service.findSnapshots([a.id, b.id, a.id, 999]);

    expect([...snapshots.keys()].sort()).toEqual([a.id, b.id].sort());
    expect(snapshots.get(b.id)).toEqual({ id: b.id, name: "Other", sku: "DESK-200", priceCents: 99 });
    expect(service.findSnapshots([]).size).toBe(0);
  });
});

describe("products router", () => {
  let db: AppDatabase;
  let server: ReturnType<express.Express["listen"]>;
  let baseUrl: string;

  beforeEach(async () => {
    db = createTestDatabase();
    const service = createProductsService({ db, clock: createTestClock(), inventory: createFakeInventory(db) });
    const app = express();
    app.use(express.json());
    app.use("/products", createProductsRouter(service));
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/products`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    db.close();
  });

  function send(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function expectError(response: Response, status: number, code: ApiErrorBody["error"]["code"]) {
    expect(response.status).toBe(status);
    const body = (await response.json()) as ApiErrorBody;
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe("string");
    return body;
  }

  it("creates, reads, updates and lists products", async () => {
    const created = await send("POST", "", validInput);
    expect(created.status).toBe(201);
    const product = (await created.json()) as Product;
    expect(product).toMatchObject({ sku: "DESK-100", quantity: 0 });

    const fetched = await send("GET", `/${product.id}`);
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual(product);

    const patched = await send("PATCH", `/${product.id}`, { priceCents: 2000 });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toEqual({ ...product, priceCents: 2000 });

    const listed = await send("GET", "?search=walnut&category=&minPriceCents=2000&maxPriceCents=");
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as Product[]).map((item) => item.id)).toEqual([product.id]);
  });

  it("returns 400 with field details for invalid input and queries", async () => {
    const body = await expectError(await send("POST", "", { ...validInput, priceCents: 12.5 }), 400, "VALIDATION_ERROR");
    expect(body.error.details).toEqual([{ field: "priceCents", message: expect.any(String) as string }]);

    await expectError(await send("GET", "?minPriceCents=abc"), 400, "VALIDATION_ERROR");
    await expectError(await send("GET", "?minPriceCents=10&maxPriceCents=5"), 400, "VALIDATION_ERROR");
    await expectError(await send("GET", "/abc"), 400, "VALIDATION_ERROR");
  });

  it("returns 404 for unknown products and 409 for duplicate SKUs", async () => {
    await expectError(await send("GET", "/42"), 404, "NOT_FOUND");
    await expectError(await send("PATCH", "/42", { name: "x" }), 404, "NOT_FOUND");

    await send("POST", "", validInput);
    await expectError(await send("POST", "", { ...validInput, sku: "DESK-100" }), 409, "SKU_CONFLICT");
  });
});
