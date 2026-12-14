import type {
  ApiErrorBody, InventoryAdjustment, InventoryAdjustmentInput, InventoryLevel,
  Order, OrderInput, OrderStatus, Product, ProductInput, ProductQuery, StockShortage,
} from "@monasupply/contracts";

export class RequestError extends Error {
  constructor(readonly problem: ApiErrorBody["error"]) {
    super(problem.message);
  }
}

function isShortage(value: unknown): value is StockShortage {
  return typeof value === "object" && value !== null
    && "productId" in value && typeof value.productId === "number"
    && "requested" in value && typeof value.requested === "number"
    && "available" in value && typeof value.available === "number";
}

export function errorDetails(error: Error, names?: ReadonlyMap<number, string>): string[] {
  if (!(error instanceof RequestError) || !Array.isArray(error.problem.details)) return [];
  return error.problem.details.flatMap((detail: unknown) => {
    if (error.problem.code === "INSUFFICIENT_STOCK" && isShortage(detail)) {
      return [`${names?.get(detail.productId) ?? `Product #${detail.productId}`}: ${detail.requested} requested, ${detail.available} available.`];
    }
    if (typeof detail === "object" && detail !== null && "message" in detail && typeof detail.message === "string") {
      return [detail.message];
    }
    return [];
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init);
  const json = response.headers.get("content-type")?.includes("application/json");
  if (!json) throw new Error(`Unexpected API response (${response.status}). Check that the backend is running.`);
  if (!response.ok) {
    const body = await response.json() as ApiErrorBody;
    throw new RequestError(body.error);
  }
  return await response.json() as T;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `?${search}` : "";
}

function write(method: "POST" | "PATCH", body?: object): RequestInit {
  return body === undefined ? { method } : {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
}

export type OrderAction = "confirm" | "fulfill" | "cancel";

export const api = {
  products: (signal: AbortSignal, filters: ProductQuery = {}) => request<Product[]>(`/products${query({ ...filters })}`, { signal }),
  product: (signal: AbortSignal, id: number) => request<Product>(`/products/${id}`, { signal }),
  createProduct: (input: ProductInput) => request<Product>("/products", write("POST", input)),
  updateProduct: (id: number, input: ProductInput) => request<Product>(`/products/${id}`, write("PATCH", input)),
  inventory: (signal: AbortSignal) => request<InventoryLevel[]>("/inventory", { signal }),
  adjustments: (signal: AbortSignal, productId?: number) => request<InventoryAdjustment[]>(`/inventory/adjustments${query({ productId })}`, { signal }),
  adjustStock: (id: number, input: InventoryAdjustmentInput) => request<InventoryLevel>(`/inventory/${id}/adjustments`, write("POST", input)),
  orders: (signal: AbortSignal, status?: OrderStatus) => request<Order[]>(`/orders${query({ status })}`, { signal }),
  order: (signal: AbortSignal, id: number) => request<Order>(`/orders/${id}`, { signal }),
  createOrder: (input: OrderInput) => request<Order>("/orders", write("POST", input)),
  changeOrder: (id: number, action: OrderAction) => request<Order>(`/orders/${id}/${action}`, write("POST")),
};
