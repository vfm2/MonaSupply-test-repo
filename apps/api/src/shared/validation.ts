import { ValidationError } from "./errors.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown, label = "Request body"): Record<string, unknown> {
  if (!isRecord(value)) throw new ValidationError(`${label} must be a JSON object.`);
  return value;
}

/** Parses a positive integer identifier from a route parameter or request field. */
export function parseId(value: unknown, label = "id"): number {
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ValidationError(`${label} must be a positive integer.`);
  }
  return parsed;
}

/** Parses an optional non-negative integer from a query-string value. */
export function parseOptionalNonNegativeInteger(value: unknown, label: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed)) throw new ValidationError(`${label} must be a non-negative integer.`);
  return parsed;
}
