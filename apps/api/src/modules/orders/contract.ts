import type { Order, OrderStatus } from "@monasupply/contracts";

export const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["fulfilled", "cancelled"],
  fulfilled: [],
  cancelled: [],
};

export interface OrdersService {
  list(filter: { status?: OrderStatus }): Order[];
  /** Throws NotFoundError when the order does not exist. */
  get(id: number): Order;
  /** Validates untrusted OrderInput, checks availability without reserving stock, captures prices. */
  create(input: unknown): Order;
  /** Revalidates and deducts inventory atomically with the status change. */
  confirm(id: number): Order;
  fulfill(id: number): Order;
  /** Restores inventory atomically when cancelling a confirmed order. */
  cancel(id: number): Order;
}
