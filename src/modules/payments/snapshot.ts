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
