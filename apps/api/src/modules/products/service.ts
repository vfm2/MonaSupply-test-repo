import type { InventoryLevel, Product, ProductInput, ProductQuery, ProductUpdateInput } from "@monasupply/contracts";
import type { AppDatabase } from "../../db.js";
import type { Clock } from "../../shared/clock.js";
import { NotFoundError, SkuConflictError, ValidationError } from "../../shared/errors.js";
import { requireRecord } from "../../shared/validation.js";
import { DEFAULT_LOW_STOCK_THRESHOLD, type InventoryService } from "../inventory/contract.js";
import type { ProductSnapshot, ProductsService } from "./contract.js";

export interface ProductsServiceDeps {
  db: AppDatabase;
  clock: Clock;
  inventory: Pick<InventoryService, "initialize" | "getLevels">;
}

interface ProductRow {
  id: number;
  name: string;
  sku: string;
  category: string;
  priceCents: number;
  description: string;
}

interface FieldError {
  field: string;
  message: string;
}

type ProductField = keyof ProductInput;

const SKU_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,31}$/;
const PRODUCT_FIELDS: readonly ProductField[] = ["name", "sku", "category", "priceCents", "description"];
const SELECT_COLUMNS = `id, name, sku, category, price_cents AS priceCents, description`;

type FieldValidator = (value: unknown, errors: FieldError[]) => string | number | undefined;

function textField(field: string, maxLength: number, { allowEmpty = false, transform = (v: string) => v } = {}): FieldValidator {
  return (value, errors) => {
    if (typeof value !== "string") {
      errors.push({ field, message: `${field} must be a string.` });
      return undefined;
    }
    const normalized = transform(value.trim());
    if (!allowEmpty && normalized.length === 0) {
      errors.push({ field, message: `${field} is required.` });
      return undefined;
    }
    if (normalized.length > maxLength) {
      errors.push({ field, message: `${field} must be at most ${maxLength} characters.` });
      return undefined;
    }
    return normalized;
  };
}

const validators: Record<ProductField, FieldValidator> = {
  name: textField("name", 120),
  category: textField("category", 60),
  description: textField("description", 1000, { allowEmpty: true }),
  sku: (value, errors) => {
    if (typeof value !== "string") {
      errors.push({ field: "sku", message: "sku must be a string." });
      return undefined;
    }
    const sku = value.trim().toUpperCase();
    if (!SKU_PATTERN.test(sku)) {
      errors.push({
        field: "sku",
        message: "sku must be 1-32 characters of letters, digits, or hyphens and start with a letter or digit.",
      });
      return undefined;
    }
    return sku;
  },
  priceCents: (value, errors) => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      errors.push({ field: "priceCents", message: "priceCents must be a non-negative integer number of cents." });
      return undefined;
    }
    return value;
  },
};

function validateFields(body: Record<string, unknown>, required: boolean): ProductUpdateInput {
  const errors: FieldError[] = [];
  const result: Record<string, string | number> = {};
  for (const field of PRODUCT_FIELDS) {
    const value = body[field];
    if (value === undefined) {
      if (required && field !== "description") errors.push({ field, message: `${field} is required.` });
      continue;
    }
    const parsed = validators[field](value, errors);
    if (parsed !== undefined) result[field] = parsed;
  }
  if (errors.length > 0) throw new ValidationError("Product input is invalid.", errors);
  return result as ProductUpdateInput;
}

function validateCreate(input: unknown): ProductInput {
  const parsed = validateFields(requireRecord(input), true);
  return {
    name: parsed.name ?? "",
    sku: parsed.sku ?? "",
    category: parsed.category ?? "",
    priceCents: parsed.priceCents ?? 0,
    description: parsed.description ?? "",
  };
}

function validateUpdate(input: unknown): ProductUpdateInput {
  const body = requireRecord(input);
  if (!PRODUCT_FIELDS.some((field) => body[field] !== undefined)) {
    throw new ValidationError("Product update must include at least one field.", [
      { field: "body", message: `Provide at least one of: ${PRODUCT_FIELDS.join(", ")}.` },
    ]);
  }
  return validateFields(body, false);
}

interface NormalizedQuery {
  search?: string;
  category?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
}

function validateQuery(query: ProductQuery): NormalizedQuery {
  const errors: FieldError[] = [];
  const result: NormalizedQuery = {};
  for (const field of ["search", "category"] as const) {
    const value: unknown = query[field];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      errors.push({ field, message: `${field} must be a string.` });
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > 0) result[field] = trimmed;
  }
  for (const field of ["minPriceCents", "maxPriceCents"] as const) {
    const value: unknown = query[field];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      errors.push({ field, message: `${field} must be a non-negative integer.` });
      continue;
    }
    result[field] = value;
  }
  if (
    result.minPriceCents !== undefined &&
    result.maxPriceCents !== undefined &&
    result.minPriceCents > result.maxPriceCents
  ) {
    errors.push({ field: "minPriceCents", message: "minPriceCents must be less than or equal to maxPriceCents." });
  }
  if (errors.length > 0) throw new ValidationError("Product query is invalid.", errors);
  return result;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function isSkuUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "SQLITE_CONSTRAINT_UNIQUE" &&
    error.message.includes("products.sku")
  );
}

export function createProductsService({ db, clock, inventory }: ProductsServiceDeps): ProductsService {
  const findRow = db.prepare(`SELECT ${SELECT_COLUMNS} FROM products WHERE id = ?`);
  const findBySku = db.prepare(
    "SELECT id FROM products WHERE sku = ? AND id <> ?",
  );
  const insertRow = db.prepare(`
    INSERT INTO products (name, sku, category, price_cents, description, created_at)
    VALUES (@name, @sku, @category, @priceCents, @description, @createdAt)
  `);
  const updateRow = db.prepare(`
    UPDATE products
    SET name = @name, sku = @sku, category = @category, price_cents = @priceCents, description = @description
    WHERE id = @id
  `);

  function compose(rows: ProductRow[]): Product[] {
    const levels: Map<number, InventoryLevel> =
      rows.length > 0 ? inventory.getLevels(rows.map((row) => row.id)) : new Map<number, InventoryLevel>();
    return rows.map((row) => {
      const level = levels.get(row.id);
      return {
        ...row,
        quantity: level?.quantity ?? 0,
        lowStockThreshold: level?.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD,
      };
    });
  }

  function requireRow(id: number): ProductRow {
    const row = findRow.get(id) as ProductRow | undefined;
    if (!row) throw new NotFoundError(`Product ${id} was not found.`);
    return row;
  }

  function assertSkuAvailable(sku: string, exceptId: number): void {
    if (findBySku.get(sku, exceptId)) throw new SkuConflictError(sku);
  }

  function withSkuConflictMapping<T>(sku: string, work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (isSkuUniqueViolation(error)) throw new SkuConflictError(sku);
      throw error;
    }
  }

  function getProduct(id: number): Product {
    const [product] = compose([requireRow(id)]);
    if (!product) throw new NotFoundError(`Product ${id} was not found.`);
    return product;
  }

  return {
    list(query) {
      const filters = validateQuery(query);
      const where: string[] = [];
      const params: Record<string, string | number> = {};
      if (filters.search !== undefined) {
        where.push(`(name LIKE @search ESCAPE '\\' OR sku LIKE @search ESCAPE '\\' OR description LIKE @search ESCAPE '\\')`);
        params.search = `%${escapeLike(filters.search)}%`;
      }
      if (filters.category !== undefined) {
        where.push("category = @category COLLATE NOCASE");
        params.category = filters.category;
      }
      if (filters.minPriceCents !== undefined) {
        where.push("price_cents >= @minPriceCents");
        params.minPriceCents = filters.minPriceCents;
      }
      if (filters.maxPriceCents !== undefined) {
        where.push("price_cents <= @maxPriceCents");
        params.maxPriceCents = filters.maxPriceCents;
      }
      const sql = `SELECT ${SELECT_COLUMNS} FROM products
        ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY name COLLATE NOCASE, id`;
      return compose(db.prepare(sql).all(params) as ProductRow[]);
    },

    get: getProduct,

    create(input) {
      const product = validateCreate(input);
      const id = withSkuConflictMapping(product.sku, () =>
        db.transaction(() => {
          assertSkuAvailable(product.sku, 0);
          const result = insertRow.run({ ...product, createdAt: clock() });
          const productId = Number(result.lastInsertRowid);
          inventory.initialize(productId);
          return productId;
        })(),
      );
      return getProduct(id);
    },

    update(id, input) {
      const changes = validateUpdate(input);
      const sku = changes.sku;
      withSkuConflictMapping(sku ?? "", () =>
        db.transaction(() => {
          const current = requireRow(id);
          if (sku !== undefined) assertSkuAvailable(sku, id);
          updateRow.run({ ...current, ...changes, id });
        })(),
      );
      return getProduct(id);
    },

    findSnapshots(ids) {
      const unique = [...new Set(ids)];
      const snapshots = new Map<number, ProductSnapshot>();
      if (unique.length === 0) return snapshots;
      const rows = db
        .prepare(
          `SELECT id, name, sku, price_cents AS priceCents FROM products WHERE id IN (${unique.map(() => "?").join(", ")})`,
        )
        .all(...unique) as ProductSnapshot[];
      for (const row of rows) snapshots.set(row.id, row);
      return snapshots;
    },
  };
}
