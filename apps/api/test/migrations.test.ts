import Database from "better-sqlite3";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrate, moduleSchemas } from "../src/db.js";
import { validateModuleSchemas, type ModuleSchema } from "../src/shared/migrations.js";

function appliedIds(db: InstanceType<typeof Database>): string[] {
  return (db.prepare("SELECT id FROM applied_migrations ORDER BY rowid").all() as Array<{ id: string }>)
    .map((row) => row.id);
}

function schema(overrides: Partial<ModuleSchema> & Pick<ModuleSchema, "module">): ModuleSchema {
  return { dependsOn: [], ownedTables: [], readsTables: [], migrations: [], ...overrides };
}

describe("module migrations", () => {
  it("applies every module's migrations once, in registration order", ({ onTestFinished }) => {
    const db = new Database(":memory:");
    onTestFinished(() => { db.close(); });
    migrate(db);
    migrate(db);

    expect(appliedIds(db)).toEqual(moduleSchemas.flatMap((entry) => entry.migrations.map((migration) => migration.id)));
  });

  it("upgrades a database created with the old single schema_migrations table without losing data", ({ onTestFinished }) => {
    const db = new Database(":memory:");
    onTestFinished(() => { db.close(); });
    migrate(db);
    db.exec(`
      DROP TABLE applied_migrations;
      CREATE TABLE schema_migrations (id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, '2025-01-01T00:00:00.000Z');
      INSERT INTO products (name, sku, category, price_cents, created_at)
        VALUES ('Legacy', 'LEG-1', 'Desk', 100, '2025-01-01T00:00:00.000Z');
    `);

    migrate(db);

    expect(appliedIds(db)).toEqual([
      "products/001-create-products",
      "orders/001-create-orders",
      "inventory/001-create-inventory",
    ]);
    expect(db.prepare("SELECT sku FROM products").all()).toEqual([{ sku: "LEG-1" }]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").get()).toBeUndefined();
  });

  it.each([
    ["an ID without the module prefix", [schema({ module: "orders", migrations: [{ id: "products/001-x", sql: "" }] })], /must be named "orders\//],
    ["a non-increasing number", [schema({ module: "orders", migrations: [{ id: "orders/002-b", sql: "" }, { id: "orders/001-a", sql: "" }] })], /higher number/],
    ["a dependency registered later", [schema({ module: "orders", dependsOn: ["products"] }), schema({ module: "products" })], /must be registered before/],
    ["a table owned by two modules", [schema({ module: "products", ownedTables: ["items"] }), schema({ module: "orders", ownedTables: ["items"] })], /owned by both/],
    ["a read of an unknown table", [schema({ module: "orders", readsTables: ["ghosts"] })], /unknown table/],
  ])("rejects %s", (_label, schemas, message) => {
    expect(() => validateModuleSchemas(schemas)).toThrow(message);
  });

  it("keeps each module's SQL within its owned tables and declared reads", () => {
    const tableOwners = new Map(moduleSchemas.flatMap((entry) => entry.ownedTables.map((table) => [table, entry.module] as const)));
    const violations: string[] = [];

    for (const entry of moduleSchemas) {
      const directory = new URL(`../src/modules/${entry.module}/`, import.meta.url);
      const source = readdirSync(directory)
        .filter((file) => file.endsWith(".ts") && file !== "migrations.ts")
        .map((file) => readFileSync(new URL(file, directory), "utf8"))
        .join("\n");
      const writes = [...source.matchAll(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(\w+)/gi)].map((match) => match[1]!);
      const reads = [...source.matchAll(/\b(?:FROM|JOIN)\s+(\w+)/gi)].map((match) => match[1]!);

      for (const table of writes) {
        if (tableOwners.has(table) && !entry.ownedTables.includes(table)) violations.push(`${entry.module} writes ${table}`);
      }
      for (const table of reads) {
        if (tableOwners.has(table) && !entry.ownedTables.includes(table) && !entry.readsTables.includes(table)) {
          violations.push(`${entry.module} reads ${table} without listing it in readsTables`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
