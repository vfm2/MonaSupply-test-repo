// Runs after install so a missing or mismatched better-sqlite3 binary is reported
// immediately instead of when the API first opens the database.
import Database from "better-sqlite3";

try {
  new Database(":memory:").close();
} catch (error) {
  console.warn(
    [
      "",
      "WARNING: better-sqlite3 is installed but its native binary could not be loaded.",
      `  ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
      "  The API will not start until this is fixed. From the repository root, run:",
      "    npm rebuild better-sqlite3",
      "  See README.md > Troubleshooting for details.",
      "",
    ].join("\n"),
  );
}
