import { describe, expect, it } from "vitest";
import { splitUsdCents } from "./money.js";

describe("splitUsdCents", () => {
  it("allocates commission and seller share without floating-point arithmetic", () => {
    expect(splitUsdCents(12_345n)).toEqual({
      grossCents: 12_345n,
      commissionCents: 1_235n,
      sellerCents: 11_110n,
    });
  });

  it("rounds the 10% commission to the nearest cent and preserves the total", () => {
    expect(splitUsdCents(5n)).toEqual({
      grossCents: 5n,
      commissionCents: 1n,
      sellerCents: 4n,
    });
    expect(splitUsdCents(1n).commissionCents + splitUsdCents(1n).sellerCents).toBe(1n);
  });

  it("rejects negative amounts", () => {
    expect(() => splitUsdCents(-1n)).toThrow(RangeError);
  });
});
