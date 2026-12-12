export const PLATFORM_COMMISSION_BPS = 1_000n;
export const BASIS_POINTS = 10_000n;

export type MoneySplit = {
  grossCents: bigint;
  commissionCents: bigint;
  sellerCents: bigint;
};

export function splitUsdCents(grossCents: bigint): MoneySplit {
  if (grossCents < 0n) {
    throw new RangeError("Gross amount cannot be negative");
  }

  const commissionCents =
    (grossCents * PLATFORM_COMMISSION_BPS + BASIS_POINTS / 2n) / BASIS_POINTS;
  return {
    grossCents,
    commissionCents,
    sellerCents: grossCents - commissionCents,
  };
}
