import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { openDatabase } from "./db.js";

const databasePath = resolve(process.env.DATABASE_PATH ?? "data/monasupply.sqlite");
if (databasePath === resolve("data/monasupply.test.sqlite")) {
  throw new Error("Refusing to reset the test database with the development reset command.");
}
for (const suffix of ["", "-shm", "-wal"]) {
  try {
    rmSync(`${databasePath}${suffix}`);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}
openDatabase(databasePath).close();
console.log("Development database reset to the deterministic starter data.");
