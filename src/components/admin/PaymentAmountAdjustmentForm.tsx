import { adjustVerifiedPaymentAmount } from "@/modules/admin/actions";
import { btnGhost, field, money } from "@/components/admin/ui";

export function PaymentAmountAdjustmentForm({
  paymentId,
  back,
  amount,
  minimumAmount,
  currency,
}: {
  paymentId: string;
  back: string;
  amount: number;
  minimumAmount: number;
  currency: string;
}) {
  return (
    <form action={adjustVerifiedPaymentAmount} className="mt-4 space-y-3 border-t border-charcoal/10 pt-4">
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="back" value={back} />
      <h3 className="font-medium">Change recorded payment amount</h3>
      <p className="text-sm text-charcoal/70">
        This directly replaces the saved payment total. It does not create a refund or change the scholarship.
        Existing refunds cannot exceed the new total. Original transaction details remain in the audit history.
      </p>
      <label className="block text-sm">New payment total ({currency})
        <input
          name="amount"
          type="number"
          min={minimumAmount}
          max="10000000"
          step="0.01"
          inputMode="decimal"
          required
          defaultValue={amount}
          className={`${field} mt-1 max-w-60`}
        />
        <span className="mt-1 block text-xs text-charcoal/60">
          Current: {money(amount, currency)} · Minimum: {money(minimumAmount, currency)}
        </span>
      </label>
      <label className="block text-sm">Reason for change
        <input name="reason" minLength={3} maxLength={500} required className={`${field} mt-1`} />
      </label>
      <button className={btnGhost}>Save payment amount</button>
    </form>
  );
}
