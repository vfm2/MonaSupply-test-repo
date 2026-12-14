import { Router } from "express";
import { ValidationError } from "../../shared/errors.js";
import { parseId } from "../../shared/validation.js";
import type { InventoryService } from "./contract.js";

function parseLowStock(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new ValidationError("lowStock must be true or false.");
}

export function createInventoryRouter(service: InventoryService): Router {
  const router = Router();

  router.get("/", (req, res) => {
    const lowStockOnly = parseLowStock(req.query.lowStock);
    res.json(service.list(lowStockOnly === undefined ? {} : { lowStockOnly }));
  });

  router.get("/adjustments", (req, res) => {
    const { productId } = req.query;
    res.json(service.listAdjustments(productId === undefined ? {} : { productId: parseId(productId, "productId") }));
  });

  router.get("/:productId", (req, res) => {
    res.json(service.get(parseId(req.params.productId, "productId")));
  });

  router.post("/:productId/adjustments", (req, res) => {
    res.status(201).json(service.adjust(parseId(req.params.productId, "productId"), req.body));
  });

  router.put("/:productId/threshold", (req, res) => {
    res.json(service.setLowStockThreshold(parseId(req.params.productId, "productId"), req.body));
  });

  return router;
}
