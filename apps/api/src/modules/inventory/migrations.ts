import type { ModuleSchema } from "../../shared/migrations.js";

export const inventorySchema: ModuleSchema = {
  module: "inventory",
  dependsOn: ["products", "orders"],
  ownedTables: ["inventory", "inventory_adjustments"],
  // Stock levels and adjustment history show the product name and SKU.
  readsTables: ["products"],
  migrations: [
    {
      id: "inventory/001-create-inventory",
      sql: `
        CREATE TABLE inventory (
          product_id INTEGER PRIMARY KEY REFERENCES products(id),
          quantity INTEGER NOT NULL CHECK (quantity >= 0),
          low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
          updated_at TEXT NOT NULL
        );
        CREATE TABLE inventory_adjustments (
          id INTEGER PRIMARY KEY,
          product_id INTEGER NOT NULL REFERENCES products(id),
          delta INTEGER NOT NULL,
          reason TEXT NOT NULL,
          order_id INTEGER REFERENCES orders(id),
          created_at TEXT NOT NULL
        );
        CREATE INDEX inventory_adjustments_created_at ON inventory_adjustments(created_at DESC);
      `,
    },
  ],
};
