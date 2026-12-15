import { createApp } from "./app.js";
import { openDatabase } from "./db.js";

const port = Number(process.env.PORT ?? 3001);
const db = openDatabase();
const app = createApp(db);
const host = "127.0.0.1";
const server = app.listen(port, host, () => {
  console.log(`MonaSupply API listening on http://${host}:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
