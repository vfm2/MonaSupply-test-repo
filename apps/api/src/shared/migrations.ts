import type { AppDatabase } from "../db.js";

/**
 * Schema changes owned by one business module.
 *
 * - `id` must be `<module>/<NNN>-<slug>` (for example `inventory/002-add-location`).
 *   Prefixing with the module name keeps IDs unique when agents work on different modules in parallel.
 * - Append new migrations; never edit or reorder one that has shipped.
 */
export interface Migration {
  id: string;
  sql: string;
}

export interface ModuleSchema {
  module: string;
  /** Modules whose tables this module's schema references, so they must migrate first. */
  dependsOn: string[];
  /** Tables this module creates and is the only module allowed to write. */
  ownedTables: string[];
  /** Tables owned by other modules that this module may read (for example in a JOIN). */
  readsTables: string[];
  migrations: Migration[];
}

const MIGRATION_ID = /^([a-z][a-z-]*)\/(\d{3})-[a-z0-9-]+$/;

/** Throws if module schemas are misordered, misnamed, or claim the same table. */
export function validateModuleSchemas(schemas: ModuleSchema[]): void {
  const seenModules = new Set<string>();
  const seenIds = new Set<string>();
  const tableOwners = new Map<string, string>();

  for (const schema of schemas) {
    if (seenModules.has(schema.module)) throw new Error(`Module "${schema.module}" is registered twice.`);
    for (const dependency of schema.dependsOn) {
      if (!seenModules.has(dependency)) {
        throw new Error(`Module "${schema.module}" depends on "${dependency}", which must be registered before it.`);
      }
    }
    for (const table of schema.ownedTables) {
      const owner = tableOwners.get(table);
      if (owner) throw new Error(`Table "${table}" is owned by both "${owner}" and "${schema.module}".`);
      tableOwners.set(table, schema.module);
    }

    let previousSequence = 0;
    for (const migration of schema.migrations) {
      const match = MIGRATION_ID.exec(migration.id);
      if (!match || match[1] !== schema.module) {
        throw new Error(`Migration "${migration.id}" must be named "${schema.module}/<NNN>-<slug>".`);
      }
      const sequence = Number(match[2]);
      if (sequence <= previousSequence) {
        throw new Error(`Migration "${migration.id}" must have a higher number than the one before it.`);
      }
      if (seenIds.has(migration.id)) throw new Error(`Migration "${migration.id}" is registered twice.`);
      seenIds.add(migration.id);
      previousSequence = sequence;
    }
    seenModules.add(schema.module);
  }

  for (const schema of schemas) {
    for (const table of schema.readsTables) {
      const owner = tableOwners.get(table);
      if (!owner) throw new Error(`Module "${schema.module}" reads unknown table "${table}".`);
      if (owner === schema.module) throw new Error(`Module "${schema.module}" lists its own table "${table}" in readsTables.`);
    }
  }
}

/** Applies pending migrations from each module, in registration order, recording each one by ID. */
export function applyMigrations(db: AppDatabase, schemas: ModuleSchema[]): void {
  validateModuleSchemas(schemas);
  db.exec(`CREATE TABLE IF NOT EXISTS applied_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    (db.prepare("SELECT id FROM applied_migrations").all() as Array<{ id: string }>).map((row) => row.id),
  );
  const record = db.prepare("INSERT INTO applied_migrations (id, applied_at) VALUES (?, ?)");

  for (const schema of schemas) {
    for (const migration of schema.migrations) {
      if (applied.has(migration.id)) continue;
      db.transaction(() => {
        db.exec(migration.sql);
        record.run(migration.id, "2025-01-01T00:00:00.000Z");
      })();
    }
  }
}
