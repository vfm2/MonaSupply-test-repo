import type { InventoryAdjustment, InventoryLevel, StockShortage } from "@monasupply/contracts";

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export interface StockRequest {
  productId: number;
  quantity: number;
}

export interface StockChange {
  productId: number;
  /** Positive to add stock, negative to remove stock. Never zero. */
  delta: number;
  reason: string;
  orderId: number | null;
}

export interface InventoryService {
  /** Creates a zero-quantity inventory record. Called by Products inside its create transaction. */
  initialize(productId: number): void;
  list(options: { lowStockOnly?: boolean }): InventoryLevel[];
  /** Throws NotFoundError when the product has no inventory record. */
  get(productId: number): InventoryLevel;
  /** Returns levels for the existing ids only. Used by Products to compose Product responses. */
  getLevels(productIds: number[]): Map<number, InventoryLevel>;
  /** Validates an untrusted InventoryAdjustmentInput and applies a manual adjustment. */
  adjust(productId: number, input: unknown): InventoryLevel;
  /** Validates an untrusted LowStockThresholdInput. */
  setLowStockThreshold(productId: number, input: unknown): InventoryLevel;
  /** Newest first. */
  listAdjustments(filter: { productId?: number }): InventoryAdjustment[];
  /**
   * Read-only availability check. Requests for the same product are summed.
   * Products without an inventory record report available 0.
   */
  findShortages(requests: StockRequest[]): StockShortage[];
  /**
   * Applies all changes and records one adjustment per change, or none at all.
   * Throws InsufficientStockError (listing every shortage) if any quantity would go negative.
   * Runs in its own transaction, which nests as a savepoint inside a caller's transaction.
   */
  applyChanges(changes: StockChange[]): void;
}
