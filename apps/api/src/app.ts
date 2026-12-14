import express from "express";
import type { AppDatabase } from "./db.js";
import { createInventoryRouter, createInventoryService, type InventoryService } from "./modules/inventory/index.js";
import { createOrdersRouter, createOrdersService, type OrdersService } from "./modules/orders/index.js";
import { createProductsRouter, createProductsService, type ProductsService } from "./modules/products/index.js";
import { systemClock, type Clock } from "./shared/clock.js";
import { errorHandler } from "./shared/http.js";

export interface AppOptions {
  clock?: Clock;
}

export interface AppServices {
  products: ProductsService;
  inventory: InventoryService;
  orders: OrdersService;
}

export function createServices(db: AppDatabase, clock: Clock = systemClock): AppServices {
  const inventory = createInventoryService({ db, clock });
  const products = createProductsService({ db, clock, inventory });
  const orders = createOrdersService({ db, clock, products, inventory });
  return { products, inventory, orders };
}

export function createApp(db: AppDatabase, options: AppOptions = {}) {
  const services = createServices(db, options.clock);
  const app = express();
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => {
    const result = db.prepare("SELECT 1 AS ready").get() as { ready: number };
    res.json({ status: result.ready === 1 ? "ok" : "unavailable" });
  });
  app.use("/api/products", createProductsRouter(services.products));
  app.use("/api/inventory", createInventoryRouter(services.inventory));
  app.use("/api/orders", createOrdersRouter(services.orders));
  app.use(errorHandler);
  return app;
}
