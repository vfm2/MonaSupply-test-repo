import type { ApiErrorCode, StockShortage } from "@monasupply/contracts";

export class DomainError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: unknown) {
    super("VALIDATION_ERROR", 400, message, details);
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) {
    super("NOT_FOUND", 404, message);
  }
}

export class SkuConflictError extends DomainError {
  constructor(sku: string) {
    super("SKU_CONFLICT", 409, `A product with SKU ${sku} already exists.`);
  }
}

export class InsufficientStockError extends DomainError {
  constructor(readonly shortages: StockShortage[]) {
    super("INSUFFICIENT_STOCK", 409, "Insufficient stock for one or more products.", shortages);
  }
}

export class InvalidStatusTransitionError extends DomainError {
  constructor(from: string, to: string) {
    super("INVALID_STATUS_TRANSITION", 409, `Cannot change order status from ${from} to ${to}.`);
  }
}
