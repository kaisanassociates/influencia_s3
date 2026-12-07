"use client";

import { useState } from "react";
import { field } from "@/components/admin/ui";
import { applyScholarship, computeFee, formatMoney, type Discount } from "@/modules/payments/fees";

interface PaymentMethodOption {
  code: string;
  label: string;
  currency: string;
  feeAmount: number;
  discounts: Discount[];
}

export function AdminPaymentMethodSelect({
  methods,
  scholarshipAmount,
  scholarshipReason,
  currentPayment,
  showMethodSelector = true,
}: {
  methods: PaymentMethodOption[];
  scholarshipAmount: number;
  scholarshipReason: string | null;
  currentPayment?: { methodCode: string; amount: number; baseAmount: number; currency: string };
  showMethodSelector?: boolean;
}) {
  const [selectedCode, setSelectedCode] = useState(currentPayment?.methodCode ?? "");
  const [awarded, setAwarded] = useState(scholarshipAmount > 0);
  const [amountInput, setAmountInput] = useState(scholarshipAmount > 0 ? String(scholarshipAmount) : "");
  const selectedMethod = methods.find((method) => method.code === selectedCode);
  const isCurrentPayment = currentPayment?.methodCode === selectedCode;
  const fee = selectedMethod && !isCurrentPayment
    ? computeFee(selectedMethod.feeAmount, selectedMethod.discounts, selectedMethod.currency)
    : null;
  const parsedAmount = Number(amountInput);
  const requestedScholarship = awarded && Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;
  const previewBase = isCurrentPayment && currentPayment ? currentPayment.baseAmount : fee?.final;
  const previewCurrency = isCurrentPayment && currentPayment ? currentPayment.currency : fee?.currency;
  const scholarshipCurrency = selectedMethod?.currency ?? currentPayment?.currency ?? "INR";
  const scholarship = previewBase === undefined ? null : applyScholarship(previewBase, requestedScholarship);

  return (
    <>
      {showMethodSelector && (
        <label className="block text-sm">Payment method
          <select
            name="methodCode"
            required
            className={`${field} mt-1`}
            value={selectedCode}
            onChange={(event) => setSelectedCode(event.target.value)}
          >
            <option value="">Select a configured method</option>
            {currentPayment && !methods.some((method) => method.code === currentPayment.methodCode) && (
              <option value={currentPayment.methodCode}>
                Current: {currentPayment.methodCode} · {formatMoney(currentPayment.amount, currentPayment.currency)}
              </option>
            )}
            {methods.map((method) => (
              <option key={method.code} value={method.code}>
                {method.label}{currentPayment?.methodCode === method.code
                  ? ` (current) · ${formatMoney(currentPayment.amount, currentPayment.currency)}`
                  : ` · ${method.currency}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid grid-cols-[auto_1fr] items-center gap-2">
        <input
          id="admin-award-scholarship"
          type="checkbox"
          name="scholarship"
          checked={awarded}
          onChange={(event) => setAwarded(event.target.checked)}
        />
        <label htmlFor="admin-award-scholarship" className="text-sm">Award scholarship</label>
        <div className={`col-span-2 space-y-3 ${awarded ? "" : "hidden"}`}>
          <label className="block text-sm">Scholarship amount ({scholarshipCurrency}, optional)
            <input
              name="scholarshipAmount"
              type="number"
              min="0.01"
              max="10000000"
              step="0.01"
              inputMode="decimal"
              disabled={!awarded}
              value={amountInput}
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
              defaultValue={scholarshipReason ?? ""}
              disabled={!awarded || amountInput.trim() === ""}
              placeholder="Add a note about why this scholarship was awarded"
              className={`${field} mt-1`}
            />
          </label>
        </div>
      </div>
      <div aria-live="polite" className="space-y-1 text-sm">
        {isCurrentPayment && currentPayment && (
          <p>Current payment total: <strong>{formatMoney(currentPayment.amount, currentPayment.currency)}</strong></p>
        )}
        {previewBase !== undefined && scholarship && previewCurrency ? (
          <>
            {fee && (
              <>
                <p>Configured fee: {formatMoney(fee.baseFee, fee.currency)}</p>
                {fee.discountApplied && <p>Method discount ({fee.discountApplied.label}): −{formatMoney(fee.baseFee - fee.final, fee.currency)}</p>}
              </>
            )}
            <p>Scholarship applied: {formatMoney(scholarship.applied, previewCurrency)}</p>
            <p>Balance after scholarship: <strong>{formatMoney(scholarship.final, previewCurrency)}</strong></p>
          </>
        ) : showMethodSelector ? (
          <p className="text-charcoal/60">Select a method to preview the amount due.</p>
        ) : null}
      </div>
    </>
  );
}
