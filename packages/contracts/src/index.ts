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
