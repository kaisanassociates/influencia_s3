export function paymentBaseDue(snapshot: Record<string, unknown> | null | undefined, paymentAmount: number): number {
  const storedBase = Number(snapshot?.base_due);
  if (Number.isFinite(storedBase) && storedBase >= 0) return storedBase;

  const final = Number(snapshot?.final);
  const finalAmount = Number.isFinite(final) ? final : paymentAmount;
  const scholarshipDiscount = Array.isArray(snapshot?.discounts)
    ? snapshot.discounts.reduce((sum, item) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return sum;
      const discount = item as Record<string, unknown>;
      const value = Number(discount.value);
      return discount.label === "Scholarship award" && Number.isFinite(value) && value > 0 ? sum + value : sum;
    }, 0)
    : 0;
  return Math.max(0, finalAmount) + scholarshipDiscount;
}

export function paymentOriginalTransactionAmount(snapshot: Record<string, unknown> | null | undefined, paymentAmount: number): number {
  const original = Number(snapshot?.original_transaction_amount);
  return Number.isFinite(original) && original >= 0 ? original : paymentAmount;
}

export function paymentFeeBreakdown(snapshot: Record<string, unknown> | null | undefined, paymentAmount: number) {
  if (!snapshot) return null;
  const baseFee = Number(snapshot.base_fee);
  if (!Number.isFinite(baseFee) || baseFee < 0) return null;

  const discounts = Array.isArray(snapshot.discounts) ? snapshot.discounts : [];
  const scholarshipDiscounts = discounts.filter((item) =>
    typeof item === "object" && item !== null && !Array.isArray(item) &&
    (item as Record<string, unknown>).label === "Scholarship award",
  );
  const storedScholarship = Number(snapshot.scholarship_amount);
  const scholarshipAmount = Number.isFinite(storedScholarship)
    ? Math.max(0, storedScholarship)
    : scholarshipDiscounts.reduce((sum, item) => {
      const value = Number((item as Record<string, unknown>).value);
      return Number.isFinite(value) && value > 0 ? sum + value : sum;
    }, 0);
  const discountLabels = discounts.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const discount = item as Record<string, unknown>;
    return typeof discount.label === "string" && discount.label !== "Scholarship award"
      ? [discount.label]
      : [];
  });
  const beforeScholarship = paymentBaseDue(snapshot, paymentAmount);
  const final = Number(snapshot.final);

  return {
    baseFee,
    discountAmount: Math.max(0, Math.round((baseFee - beforeScholarship) * 100) / 100),
    discountLabels,
    scholarshipAmount,
    final: Number.isFinite(final) ? final : paymentAmount,
  };
}
