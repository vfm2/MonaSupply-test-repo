export type { InventoryAdjustment, InventoryAdjustmentInput, InventoryLevel, LowStockThresholdInput, StockShortage } from "@monasupply/contracts";
export { DEFAULT_LOW_STOCK_THRESHOLD, type InventoryService, type StockChange, type StockRequest } from "./contract.js";
export { createInventoryService, type InventoryServiceDeps } from "./service.js";
export { createInventoryRouter } from "./routes.js";
export { inventorySchema } from "./migrations.js";
