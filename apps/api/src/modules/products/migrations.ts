import type { ModuleSchema } from "../../shared/migrations.js";

export const productsSchema: ModuleSchema = {
  module: "products",
  dependsOn: [],
  ownedTables: ["products"],
  readsTables: [],
  migrations: [
    {
      id: "products/001-create-products",
      sql: `
        CREATE TABLE products (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
          category TEXT NOT NULL,
          price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );
      `,
    },
  ],
};
