export type OrderStatus = "pending" | "confirmed" | "fulfilled" | "cancelled";

export interface Product {
  id: number;
  name: string;
  sku: string;
  category: string;
  priceCents: number;
  description: string;
  quantity: number;
  lowStockThreshold: number;
}

export interface InventoryAdjustment {
  id: number;
  productId: number;
  productName: string;
  delta: number;
  reason: string;
  orderId: number | null;
  createdAt: string;
}

export interface OrderItem {
  id: number;
  productId: number;
  productName: string;
  sku: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface Order {
  id: number;
  status: OrderStatus;
  totalCents: number;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
}

export interface DashboardSummary {
  totalProducts: number;
  lowStockProducts: number;
  pendingOrders: number;
  fulfilledOrders: number;
  lowStockItems: Product[];
  recentOrders: Order[];
}

export interface ProductInput {
  name: string;
  sku: string;
  category: string;
  priceCents: number;
  description: string;
}

export interface InventoryAdjustmentInput {
  delta: number;
  reason: string;
}

export interface OrderInput {
  items: Array<{ productId: number; quantity: number }>;
}

export interface ProductUpdateInput {
  name?: string;
  sku?: string;
  category?: string;
  priceCents?: number;
  description?: string;
}

export interface ProductQuery {
  search?: string;
  category?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
}

export interface InventoryLevel {
  productId: number;
  productName: string;
  sku: string;
  quantity: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  updatedAt: string;
}

export interface LowStockThresholdInput {
  lowStockThreshold: number;
}

export interface StockShortage {
  productId: number;
  requested: number;
  available: number;
}

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "SKU_CONFLICT"
  | "INSUFFICIENT_STOCK"
  | "INVALID_STATUS_TRANSITION"
  | "INTERNAL_ERROR";

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
}
