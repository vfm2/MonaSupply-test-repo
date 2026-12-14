import type { Order, OrderItem, OrderStatus } from "@monasupply/contracts";
import type { AppDatabase } from "../../db.js";
import type { Clock } from "../../shared/clock.js";
import {
  InsufficientStockError,
  InvalidStatusTransitionError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors.js";
import { isRecord, requireRecord } from "../../shared/validation.js";
import type { InventoryService, StockChange } from "../inventory/contract.js";
import type { ProductsService } from "../products/contract.js";
import { ORDER_STATUS_TRANSITIONS, type OrdersService } from "./contract.js";

export interface OrdersServiceDeps {
  db: AppDatabase;
  clock: Clock;
  products: Pick<ProductsService, "findSnapshots">;
  inventory: Pick<InventoryService, "findShortages" | "applyChanges">;
}

const MAX_ITEMS = 100;

interface OrderRow {
  id: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  id: number;
  order_id: number;
  product_id: number;
  product_name: string;
  sku: string;
  quantity: number;
  unit_price_cents: number;
}

interface FieldError {
  field: string;
  message: string;
}

interface ParsedItem {
  productId: number;
  quantity: number;
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && Object.hasOwn(ORDER_STATUS_TRANSITIONS, value);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseOrderInput(input: unknown): ParsedItem[] {
  const body = requireRecord(input);
  const { items } = body;
  if (!Array.isArray(items)) {
    throw new ValidationError("Invalid order.", [{ field: "items", message: "items must be an array." }]);
  }
  if (items.length === 0 || items.length > MAX_ITEMS) {
    throw new ValidationError("Invalid order.", [
      { field: "items", message: `items must contain between 1 and ${MAX_ITEMS} entries.` },
    ]);
  }

  const errors: FieldError[] = [];
  const parsed: ParsedItem[] = [];
  const seen = new Set<number>();
  items.forEach((item: unknown, index) => {
    const prefix = `items[${index}]`;
    if (!isRecord(item)) {
      errors.push({ field: prefix, message: "Each item must be an object." });
      return;
    }
    const { productId, quantity } = item;
    let valid = true;
    if (!isPositiveSafeInteger(productId)) {
      errors.push({ field: `${prefix}.productId`, message: "productId must be a positive integer." });
      valid = false;
    } else if (seen.has(productId)) {
      errors.push({ field: `${prefix}.productId`, message: `Product ${productId} appears more than once.` });
      valid = false;
    } else {
      seen.add(productId);
    }
    if (!isPositiveSafeInteger(quantity)) {
      errors.push({ field: `${prefix}.quantity`, message: "quantity must be a positive integer." });
      valid = false;
    }
    if (valid) parsed.push({ productId: productId as number, quantity: quantity as number });
  });

  if (errors.length > 0) throw new ValidationError("Invalid order.", errors);
  return parsed;
}

export function createOrdersService({ db, clock, products, inventory }: OrdersServiceDeps): OrdersService {
  const selectOrder = db.prepare("SELECT id, status, created_at, updated_at FROM orders WHERE id = ?");
  const selectItemsForOrders = db.prepare(`
    SELECT id, order_id, product_id, product_name, sku, quantity, unit_price_cents
    FROM order_items
    WHERE order_id IN (SELECT value FROM json_each(?))
    ORDER BY id
  `);
  const insertOrder = db.prepare(
    "INSERT INTO orders (status, created_at, updated_at) VALUES ('pending', ?, ?)",
  );
  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, sku, quantity, unit_price_cents)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const updateStatus = db.prepare(
    "UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
  );

  function toOrders(rows: OrderRow[]): Order[] {
    if (rows.length === 0) return [];
    const itemRows = selectItemsForOrders.all(JSON.stringify(rows.map((row) => row.id))) as OrderItemRow[];
    const itemsByOrder = new Map<number, OrderItem[]>();
    for (const row of itemRows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push({
        id: row.id,
        productId: row.product_id,
        productName: row.product_name,
        sku: row.sku,
        quantity: row.quantity,
        unitPriceCents: row.unit_price_cents,
        lineTotalCents: row.quantity * row.unit_price_cents,
      });
      itemsByOrder.set(row.order_id, list);
    }
    return rows.map((row) => {
      const items = itemsByOrder.get(row.id) ?? [];
      return {
        id: row.id,
        status: row.status,
        totalCents: items.reduce((sum, item) => sum + item.lineTotalCents, 0),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        items,
      };
    });
  }

  function get(id: number): Order {
    const row = selectOrder.get(id) as OrderRow | undefined;
    if (!row) throw new NotFoundError(`Order ${id} was not found.`);
    const [order] = toOrders([row]);
    if (!order) throw new NotFoundError(`Order ${id} was not found.`);
    return order;
  }

  function transition(id: number, to: OrderStatus): Order {
    db.transaction(() => {
      const row = selectOrder.get(id) as OrderRow | undefined;
      if (!row) throw new NotFoundError(`Order ${id} was not found.`);
      const from = row.status;
      if (!ORDER_STATUS_TRANSITIONS[from].includes(to)) throw new InvalidStatusTransitionError(from, to);

      const sign = to === "confirmed" ? -1 : to === "cancelled" && from === "confirmed" ? 1 : 0;
      if (sign !== 0) {
        const items = selectItemsForOrders.all(JSON.stringify([id])) as OrderItemRow[];
        const reason = `Order #${id} ${to}`;
        const changes: StockChange[] = items.map((item) => ({
          productId: item.product_id,
          delta: sign * item.quantity,
          reason,
          orderId: id,
        }));
        inventory.applyChanges(changes);
      }

      // Conditional update guards against a concurrent transition; throwing rolls back any inventory change.
      const result = updateStatus.run(to, clock(), id, from);
      if (result.changes !== 1) throw new InvalidStatusTransitionError(from, to);
    })();
    return get(id);
  }

  return {
    list(filter) {
      const { status } = filter;
      if (status !== undefined && !isOrderStatus(status)) {
        throw new ValidationError("Invalid order status filter.", [
          { field: "status", message: `status must be one of ${Object.keys(ORDER_STATUS_TRANSITIONS).join(", ")}.` },
        ]);
      }
      const rows = (status === undefined
        ? db.prepare("SELECT id, status, created_at, updated_at FROM orders ORDER BY created_at DESC, id DESC").all()
        : db.prepare("SELECT id, status, created_at, updated_at FROM orders WHERE status = ? ORDER BY created_at DESC, id DESC").all(status)
      ) as OrderRow[];
      return toOrders(rows);
    },

    get,

    create(input) {
      const items = parseOrderInput(input);
      const orderId = db.transaction(() => {
        const snapshots = products.findSnapshots(items.map((item) => item.productId));
        const missing = items.filter((item) => !snapshots.has(item.productId)).map((item) => item.productId);
        if (missing.length > 0) {
          throw new ValidationError(
            `Unknown product ids: ${missing.join(", ")}.`,
            missing.map((productId) => ({
              field: `items[${items.findIndex((item) => item.productId === productId)}].productId`,
              message: `Product ${productId} does not exist.`,
            })),
          );
        }

        const shortages = inventory.findShortages(items);
        if (shortages.length > 0) throw new InsufficientStockError(shortages);

        const now = clock();
        const id = Number(insertOrder.run(now, now).lastInsertRowid);
        for (const item of items) {
          const snapshot = snapshots.get(item.productId);
          if (!snapshot) throw new ValidationError(`Unknown product id: ${item.productId}.`);
          insertItem.run(id, snapshot.id, snapshot.name, snapshot.sku, item.quantity, snapshot.priceCents);
        }
        return id;
      })();
      return get(orderId);
    },

    confirm: (id) => transition(id, "confirmed"),
    fulfill: (id) => transition(id, "fulfilled"),
    cancel: (id) => transition(id, "cancelled"),
  };
}
