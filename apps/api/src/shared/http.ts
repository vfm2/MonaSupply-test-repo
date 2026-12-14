import type { ApiErrorBody } from "@monasupply/contracts";
import type { ErrorRequestHandler } from "express";
import { DomainError } from "./errors.js";

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof DomainError) {
    const body: ApiErrorBody = { error: { code: error.code, message: error.message } };
    if (error.details !== undefined) body.error.details = error.details;
    res.status(error.status).json(body);
    return;
  }
  if (isBodyParseError(error)) {
    const body: ApiErrorBody = { error: { code: "VALIDATION_ERROR", message: "Request body must be valid JSON." } };
    res.status(400).json(body);
    return;
  }
  console.error(error);
  const body: ApiErrorBody = { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } };
  res.status(500).json(body);
};

function isBodyParseError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "type" in error && error.type === "entity.parse.failed";
}
