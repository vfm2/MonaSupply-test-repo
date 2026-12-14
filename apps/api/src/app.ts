import express from "express";
import type { AppDatabase } from "./db.js";

export function createApp(db: AppDatabase) {
  const app = express();
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => {
    const result = db.prepare("SELECT 1 AS ready").get() as { ready: number };
    res.json({ status: result.ready === 1 ? "ok" : "unavailable" });
  });
  return app;
}
