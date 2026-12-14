import { describe, expect, it } from "vitest";
import { formatCurrency } from "./format.js";

describe("currency formatter", () => {
  it("formats integer cents as US dollars", () => {
    expect(formatCurrency(2499)).toBe("$24.99");
  });
});
