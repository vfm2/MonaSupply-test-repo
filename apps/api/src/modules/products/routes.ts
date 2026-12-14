import type { ProductQuery } from "@monasupply/contracts";
import { Router } from "express";
import { ValidationError } from "../../shared/errors.js";
import { parseId, parseOptionalNonNegativeInteger } from "../../shared/validation.js";
import type { ProductsService } from "./contract.js";

function parseOptionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") throw new ValidationError(`${label} must be a single string value.`);
  return value;
}

function parseQuery(query: Record<string, unknown>): ProductQuery {
  const result: ProductQuery = {};
  const search = parseOptionalString(query.search, "search");
  const category = parseOptionalString(query.category, "category");
  const minPriceCents = parseOptionalNonNegativeInteger(query.minPriceCents, "minPriceCents");
  const maxPriceCents = parseOptionalNonNegativeInteger(query.maxPriceCents, "maxPriceCents");
  if (search !== undefined) result.search = search;
  if (category !== undefined) result.category = category;
  if (minPriceCents !== undefined) result.minPriceCents = minPriceCents;
  if (maxPriceCents !== undefined) result.maxPriceCents = maxPriceCents;
  return result;
}

export function createProductsRouter(service: ProductsService): Router {
  const router = Router();

  router.get("/", (req, res) => {
    res.json(service.list(parseQuery(req.query)));
  });

  router.get("/:id", (req, res) => {
    res.json(service.get(parseId(req.params.id)));
  });

  router.post("/", (req, res) => {
    res.status(201).json(service.create(req.body));
  });

  router.patch("/:id", (req, res) => {
    res.json(service.update(parseId(req.params.id), req.body));
  });

  return router;
}
