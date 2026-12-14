import { afterEach, describe, expect, it, vi } from "vitest";
import { api, errorDetails } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

describe("frontend API adapter", () => {
  it("encodes catalog filters and forwards the cancellation signal", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json([]));
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();

    await api.products(signal, { search: "A&B", category: "Office Supplies", minPriceCents: 0 });

    expect(fetch).toHaveBeenCalledWith(
      "/api/products?search=A%26B&category=Office+Supplies&minPriceCents=0",
      { signal },
    );
  });

  it("preserves backend shortage quantities and resolves product names", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      error: {
        code: "INSUFFICIENT_STOCK",
        message: "Insufficient stock for one or more products.",
        details: [{ productId: 7, requested: 5, available: 2 }],
      },
    }, { status: 409 })));

    const error = await api.changeOrder(2, "confirm").catch((error: unknown) => error);

    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error("Expected the API request to reject.");
    expect(error.message).toMatch(/Insufficient stock/);
    expect(errorDetails(error, new Map([[7, "Felt Desk Mat"]]))).toEqual(["Felt Desk Mat: 5 requested, 2 available."]);
  });
});
