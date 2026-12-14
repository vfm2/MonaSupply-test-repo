import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type AppDatabase = InstanceType<typeof Database>;

const migrations = [
  {
    id: 1,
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
      CREATE TABLE inventory (
        product_id INTEGER PRIMARY KEY REFERENCES products(id),
        quantity INTEGER NOT NULL CHECK (quantity >= 0),
        low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
        updated_at TEXT NOT NULL
      );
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
      CREATE TABLE inventory_adjustments (
        id INTEGER PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id),
        delta INTEGER NOT NULL,
        reason TEXT NOT NULL,
        order_id INTEGER REFERENCES orders(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX inventory_adjustments_created_at ON inventory_adjustments(created_at DESC);
      CREATE INDEX orders_created_at ON orders(created_at DESC);
    `,
  },
];

const seedProducts = [
  { name: "Cedar Desk Organizer", sku: "DESK-001", category: "Office", priceCents: 2499, description: "Solid cedar organizer.", quantity: 18, threshold: 5 },
  { name: "Recycled Notebook Set", sku: "PAPR-014", category: "Stationery", priceCents: 1299, description: "Three notebooks made with recycled paper.", quantity: 12, threshold: 5 },
  { name: "Arc LED Task Lamp", sku: "LITE-022", category: "Electronics", priceCents: 6890, description: "Adjustable warm LED desk lamp.", quantity: 8, threshold: 4 },
];

export function migrate(db: AppDatabase): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    (db.prepare("SELECT id FROM schema_migrations").all() as Array<{ id: number }>).map(
      (row) => row.id,
    ),
  );

  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)")
        .run(migration.id, "2025-01-01T00:00:00.000Z");
    })();
  }
}

export function seedDatabase(db: AppDatabase): void {
  const productCount = (db.prepare("SELECT COUNT(*) AS count FROM products").get() as { count: number }).count;
  if (productCount > 0) return;

  const insertProduct = db.prepare(`
    INSERT INTO products (name, sku, category, price_cents, description, created_at)
    VALUES (@name, @sku, @category, @priceCents, @description, @createdAt)
  `);
  const insertInventory = db.prepare(`
    INSERT INTO inventory (product_id, quantity, low_stock_threshold, updated_at)
    VALUES (?, ?, ?, ?)
  `);

  db.transaction(() => {
    for (const product of seedProducts) {
      const createdAt = "2025-01-01T00:00:00.000Z";
      const result = insertProduct.run({ ...product, createdAt });
      insertInventory.run(Number(result.lastInsertRowid), product.quantity, product.threshold, createdAt);
    }
  })();
}

export function openDatabase(path = process.env.DATABASE_PATH ?? "data/monasupply.sqlite"): AppDatabase {
  const resolvedPath = path === ":memory:" ? path : resolve(path);
  if (resolvedPath !== ":memory:") mkdirSync(dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  migrate(db);
  seedDatabase(db);
  return db;
}
