import type { InventoryAdjustment, InventoryLevel, StockShortage } from "@monasupply/contracts";
import type { AppDatabase } from "../../db.js";
import type { Clock } from "../../shared/clock.js";
import { InsufficientStockError, NotFoundError, ValidationError } from "../../shared/errors.js";
import { requireRecord } from "../../shared/validation.js";
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  type InventoryService,
  type StockChange,
  type StockRequest,
} from "./contract.js";

export interface InventoryServiceDeps {
  db: AppDatabase;
  clock: Clock;
}

const MAX_REASON_LENGTH = 200;

interface LevelRow {
  product_id: number;
  product_name: string;
  sku: string;
  quantity: number;
  low_stock_threshold: number;
  updated_at: string;
}

interface AdjustmentRow {
  id: number;
  product_id: number;
  product_name: string;
  delta: number;
  reason: string;
  order_id: number | null;
  created_at: string;
}

const LEVEL_SELECT = `
  SELECT inventory.product_id, products.name AS product_name, products.sku,
         inventory.quantity, inventory.low_stock_threshold, inventory.updated_at
  FROM inventory
  JOIN products ON products.id = inventory.product_id
`;

function toLevel(row: LevelRow): InventoryLevel {
  return {
    productId: row.product_id,
    productName: row.product_name,
    sku: row.sku,
    quantity: row.quantity,
    lowStockThreshold: row.low_stock_threshold,
    isLowStock: row.quantity <= row.low_stock_threshold,
    updatedAt: row.updated_at,
  };
}

function toAdjustment(row: AdjustmentRow): InventoryAdjustment {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    delta: row.delta,
    reason: row.reason,
    orderId: row.order_id,
    createdAt: row.created_at,
  };
}

function parseDelta(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    throw new ValidationError("delta must be a non-zero integer.");
  }
  return value;
}

function parseReason(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError("reason must be a non-empty string.");
  }
  const reason = value.trim();
  if (reason.length > MAX_REASON_LENGTH) {
    throw new ValidationError(`reason must be at most ${MAX_REASON_LENGTH} characters.`);
  }
  return reason;
}

export function createInventoryService({ db, clock }: InventoryServiceDeps): InventoryService {
  const selectLevel = db.prepare(`${LEVEL_SELECT} WHERE inventory.product_id = ?`);
  const selectQuantity = db.prepare(
    "SELECT quantity FROM inventory WHERE product_id = ?",
  );
  const insertInventory = db.prepare(
    "INSERT INTO inventory (product_id, quantity, low_stock_threshold, updated_at) VALUES (?, 0, ?, ?)",
  );
  const updateQuantity = db.prepare(
    "UPDATE inventory SET quantity = quantity + ?, updated_at = ? WHERE product_id = ?",
  );
  const updateThreshold = db.prepare(
    "UPDATE inventory SET low_stock_threshold = ?, updated_at = ? WHERE product_id = ?",
  );
  const insertAdjustment = db.prepare(
    "INSERT INTO inventory_adjustments (product_id, delta, reason, order_id, created_at) VALUES (?, ?, ?, ?, ?)",
  );

  function requireLevel(productId: number): InventoryLevel {
    const row = selectLevel.get(productId) as LevelRow | undefined;
    if (!row) throw new NotFoundError(`Inventory for product ${productId} was not found.`);
    return toLevel(row);
  }

  function currentQuantity(productId: number): number {
    return (selectQuantity.get(productId) as { quantity: number } | undefined)?.quantity ?? 0;
  }

  function applyChangesAtomically(changes: StockChange[]): void {
    db.transaction(() => {
      const totals = new Map<number, { net: number; removed: number }>();
      for (const change of changes) {
        parseDelta(change.delta);
        parseReason(change.reason);
        const total = totals.get(change.productId) ?? { net: 0, removed: 0 };
        total.net += change.delta;
        if (change.delta < 0) total.removed -= change.delta;
        totals.set(change.productId, total);
      }

      const shortages: StockShortage[] = [];
      for (const [productId, total] of totals) {
        const available = currentQuantity(productId);
        if (available + total.net < 0) shortages.push({ productId, requested: total.removed, available });
      }
      if (shortages.length > 0) throw new InsufficientStockError(shortages);

      for (const change of changes) {
        const now = clock();
        const result = updateQuantity.run(change.delta, now, change.productId);
        // Positive deltas for products without a record would otherwise be silently dropped.
        if (result.changes === 0) throw new NotFoundError(`Inventory for product ${change.productId} was not found.`);
        insertAdjustment.run(change.productId, change.delta, parseReason(change.reason), change.orderId, now);
      }
    })();
  }

  const service: InventoryService = {
    initialize(productId) {
      insertInventory.run(productId, DEFAULT_LOW_STOCK_THRESHOLD, clock());
    },

    list({ lowStockOnly }) {
      const where = lowStockOnly ? " WHERE inventory.quantity <= inventory.low_stock_threshold" : "";
      const rows = db.prepare(`${LEVEL_SELECT}${where} ORDER BY products.name, products.id`).all() as LevelRow[];
      return rows.map(toLevel);
    },

    get(productId) {
      return requireLevel(productId);
    },

    getLevels(productIds) {
      const levels = new Map<number, InventoryLevel>();
      for (const productId of productIds) {
        const row = selectLevel.get(productId) as LevelRow | undefined;
        if (row) levels.set(productId, toLevel(row));
      }
      return levels;
    },

    adjust(productId, input) {
      const body = requireRecord(input);
      const delta = parseDelta(body.delta);
      const reason = parseReason(body.reason);
      requireLevel(productId);
      applyChangesAtomically([{ productId, delta, reason, orderId: null }]);
      return requireLevel(productId);
    },

    setLowStockThreshold(productId, input) {
      const body = requireRecord(input);
      const threshold = body.lowStockThreshold;
      if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 0) {
        throw new ValidationError("lowStockThreshold must be a non-negative integer.");
      }
      const result = updateThreshold.run(threshold, clock(), productId);
      if (result.changes === 0) throw new NotFoundError(`Inventory for product ${productId} was not found.`);
      return requireLevel(productId);
    },

    listAdjustments({ productId }) {
      const where = productId === undefined ? "" : " WHERE inventory_adjustments.product_id = ?";
      const params = productId === undefined ? [] : [productId];
      const rows = db.prepare(`
        SELECT inventory_adjustments.id, inventory_adjustments.product_id, products.name AS product_name,
               inventory_adjustments.delta, inventory_adjustments.reason, inventory_adjustments.order_id,
               inventory_adjustments.created_at
        FROM inventory_adjustments
        JOIN products ON products.id = inventory_adjustments.product_id${where}
        ORDER BY inventory_adjustments.created_at DESC, inventory_adjustments.id DESC
      `).all(...params) as AdjustmentRow[];
      return rows.map(toAdjustment);
    },

    findShortages(requests: StockRequest[]) {
      const requested = new Map<number, number>();
      for (const request of requests) {
        requested.set(request.productId, (requested.get(request.productId) ?? 0) + request.quantity);
      }
      const shortages: StockShortage[] = [];
      for (const [productId, quantity] of requested) {
        const available = currentQuantity(productId);
        if (quantity > available) shortages.push({ productId, requested: quantity, available });
      }
      return shortages;
    },

    applyChanges(changes) {
      if (changes.length === 0) return;
      applyChangesAtomically(changes);
    },
  };
  return service;
}
