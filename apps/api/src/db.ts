import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { inventorySchema } from "./modules/inventory/index.js";
import { ordersSchema } from "./modules/orders/index.js";
import { productsSchema } from "./modules/products/index.js";
import { seedDatabase } from "./seed.js";
import { applyMigrations, type ModuleSchema } from "./shared/migrations.js";

export { seedDatabase };

export type AppDatabase = InstanceType<typeof Database>;

/**
 * Every module's schema, in migration order. A module must appear after the modules listed in its
 * `dependsOn`. To change a module's schema, append a migration to that module's `migrations.ts`.
 */
export const moduleSchemas: ModuleSchema[] = [productsSchema, ordersSchema, inventorySchema];

/** IDs equivalent to the single migration recorded in `schema_migrations` before schemas were split per module. */
const LEGACY_INITIAL_MIGRATION_IDS = [
  "products/001-create-products",
  "orders/001-create-orders",
  "inventory/001-create-inventory",
];

function upgradeLegacyMigrationTable(db: AppDatabase): void {
  const legacy = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
  ).get();
  if (!legacy) return;
  db.transaction(() => {
    const appliedInitial = db.prepare("SELECT 1 FROM schema_migrations WHERE id = 1").get();
    db.exec(`CREATE TABLE IF NOT EXISTS applied_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`);
    if (appliedInitial) {
      const record = db.prepare("INSERT OR IGNORE INTO applied_migrations (id, applied_at) VALUES (?, ?)");
      for (const id of LEGACY_INITIAL_MIGRATION_IDS) record.run(id, "2025-01-01T00:00:00.000Z");
    }
    db.exec("DROP TABLE schema_migrations");
  })();
}

export function migrate(db: AppDatabase): void {
  upgradeLegacyMigrationTable(db);
  applyMigrations(db, moduleSchemas);
}

function openSqlite(path: string): AppDatabase {
  try {
    return new Database(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ERR_DLOPEN_FAILED" || message.includes("bindings file")) {
      throw new Error(
        "The better-sqlite3 native binary is missing or was built for a different Node.js version. "
          + "Run `npm rebuild better-sqlite3` from the repository root, then try again.",
        { cause: error },
      );
    }
    throw error;
  }
}

export function openDatabase(path = process.env.DATABASE_PATH ?? "data/monasupply.sqlite"): AppDatabase {
  const resolvedPath = path === ":memory:" ? path : resolve(path);
  if (resolvedPath !== ":memory:") mkdirSync(dirname(resolvedPath), { recursive: true });
  const db = openSqlite(resolvedPath);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  migrate(db);
  seedDatabase(db);
  return db;
}
