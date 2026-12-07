"use client";

import { useState } from "react";
import { btn, field } from "@/components/admin/ui";
import { verifyPayment } from "@/modules/admin/actions";
import { formatMoney } from "@/modules/payments/fees";

export function PaymentVerificationForm({
  paymentId,
  back,
  baseAmount,
  scholarshipAmount,
  scholarshipReason,
  currency,
  alreadyVerified = false,
  formId,
}: {
  paymentId: string;
  back: string;
  baseAmount: number;
  scholarshipAmount: number;
  scholarshipReason: string | null;
  currency: string;
  alreadyVerified?: boolean;
  formId?: string;
}) {
  const [awarded, setAwarded] = useState(scholarshipAmount > 0);
  const [amountInput, setAmountInput] = useState(scholarshipAmount > 0 ? String(scholarshipAmount) : "");
  const [reason, setReason] = useState(scholarshipReason ?? "");
  const parsedAmount = Number(amountInput);
  const requestedScholarship = awarded && Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;
  const appliedScholarship = Math.min(baseAmount, requestedScholarship);
  const netDue = Math.max(0, Math.round((baseAmount - appliedScholarship) * 100) / 100);

  if (formId) {
    return (
      <button
        form={formId}
        formAction={verifyPayment}
        formNoValidate
        name="verifyPaymentId"
        value={paymentId}
        className={`${btn} disabled:opacity-50`}
      >
        {alreadyVerified ? "Save scholarship adjustment" : "Verify payment"}
      </button>
    );
  }

  return (
    <form action={verifyPayment} className="space-y-3 rounded-xl bg-warm p-4">
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="back" value={back} />
      <h3 className="font-medium">{alreadyVerified ? "Scholarship adjustment" : "Verify payment and scholarship"}</h3>
      <div className="grid grid-cols-[auto_1fr] items-center gap-2">
        <input
          id={`scholarship-${paymentId}`}
          type="checkbox"
          name="scholarship"
          defaultChecked={awarded}
          onChange={(event) => setAwarded(event.target.checked)}
          className="peer"
        />
        <label htmlFor={`scholarship-${paymentId}`} className="text-sm">Award scholarship</label>
        <div className={`col-span-2 space-y-3 ${awarded ? "" : "hidden peer-checked:block"}`}>
          <label className="block text-sm">Scholarship amount ({currency}, optional)
            <input
              name="scholarshipAmount"
              type="number"
              min="0.01"
              max="10000000"
              step="0.01"
              inputMode="decimal"
              defaultValue={amountInput}
              onChange={(event) => setAmountInput(event.target.value)}
              placeholder="0.00"
              className={`${field} mt-1`}
            />
            <span className="mt-1 block text-xs text-charcoal/60">Leave blank for no scholarship discount.</span>
          </label>
          <label className="block text-sm">Scholarship remark (optional)
            <textarea
              name="scholarshipReason"
              rows={3}
              maxLength={500}
              defaultValue={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={!awarded || amountInput.trim() === ""}
              placeholder="Add a note about why this scholarship was awarded"
              className={`${field} mt-1`}
            />
          </label>
        </div>
      </div>
      <div aria-live="polite" className="space-y-1 text-sm">
        <p>Original total: {formatMoney(baseAmount, currency)}</p>
        <p>Scholarship applied: {formatMoney(appliedScholarship, currency)}</p>
        <p>Balance after scholarship: <strong>{formatMoney(netDue, currency)}</strong></p>
      </div>
      <button className={`${btn} disabled:opacity-50`} disabled={awarded && amountInput.trim() !== "" && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)}>
        {alreadyVerified ? "Save scholarship adjustment" : "Save scholarship & verify payment"}
      </button>
    </form>
  );
}
