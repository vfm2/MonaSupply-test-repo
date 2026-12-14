import { Router } from "express";
import type { OrderStatus } from "@monasupply/contracts";
import { parseId } from "../../shared/validation.js";
import type { OrdersService } from "./contract.js";

export function createOrdersRouter(service: OrdersService): Router {
  const router = Router();

  router.get("/", (req, res) => {
    const { status } = req.query;
    // The service validates the status value at runtime.
    res.json(service.list(status === undefined ? {} : { status: status as OrderStatus }));
  });

  router.get("/:id", (req, res) => {
    res.json(service.get(parseId(req.params.id)));
  });

  router.post("/", (req, res) => {
    res.status(201).json(service.create(req.body));
  });

  router.post("/:id/confirm", (req, res) => {
    res.json(service.confirm(parseId(req.params.id)));
  });

  router.post("/:id/fulfill", (req, res) => {
    res.json(service.fulfill(parseId(req.params.id)));
  });

  router.post("/:id/cancel", (req, res) => {
    res.json(service.cancel(parseId(req.params.id)));
  });

  return router;
}
