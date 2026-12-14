import type { ModuleSchema } from "../../shared/migrations.js";

export const ordersSchema: ModuleSchema = {
  module: "orders",
  dependsOn: ["products"],
  ownedTables: ["orders", "order_items"],
  readsTables: [],
  migrations: [
    {
      id: "orders/001-create-orders",
      sql: `
        CREATE TABLE orders (
          id INTEGER PRIMARY KEY,
          status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'fulfilled', 'cancelled')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE order_items (
          id INTEGER PRIMARY KEY,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id),
          product_name TEXT NOT NULL,
          sku TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
          UNIQUE (order_id, product_id)
        );
        CREATE INDEX orders_created_at ON orders(created_at DESC);
      `,
    },
  ],
};
