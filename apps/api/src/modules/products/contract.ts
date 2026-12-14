import type { Product, ProductQuery } from "@monasupply/contracts";

/** Immutable product facts that other modules (Orders) capture at a point in time. */
export interface ProductSnapshot {
  id: number;
  name: string;
  sku: string;
  priceCents: number;
}

export interface ProductsService {
  list(query: ProductQuery): Product[];
  /** Throws NotFoundError when the product does not exist. */
  get(id: number): Product;
  /** Validates untrusted input, creates the product and its inventory record atomically. */
  create(input: unknown): Product;
  /** Validates a partial update. Throws NotFoundError or SkuConflictError. */
  update(id: number, input: unknown): Product;
  /** Returns snapshots for the existing ids only; missing ids are absent from the map. */
  findSnapshots(ids: number[]): Map<number, ProductSnapshot>;
}
