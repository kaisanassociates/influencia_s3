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
  currentPayment,
}: {
  methods: PaymentMethodOption[];
  scholarshipAmount: number;
  currentPayment?: { methodCode: string; amount: number; currency: string };
}) {
  const [selectedCode, setSelectedCode] = useState(currentPayment?.methodCode ?? "");
  const selectedMethod = methods.find((method) => method.code === selectedCode);
  const isCurrentPayment = currentPayment?.methodCode === selectedCode;
  const fee = selectedMethod && !isCurrentPayment
    ? computeFee(selectedMethod.feeAmount, selectedMethod.discounts, selectedMethod.currency)
    : null;
  const scholarship = fee ? applyScholarship(fee.final, scholarshipAmount) : null;

  return (
    <>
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
      {isCurrentPayment && currentPayment ? (
        <div aria-live="polite" className="space-y-1 text-sm">
          <p>Current payment total: <strong>{formatMoney(currentPayment.amount, currentPayment.currency)}</strong></p>
        </div>
      ) : selectedMethod && fee && scholarship ? (
        <div aria-live="polite" className="space-y-1 text-sm">
          <p>Configured fee: {formatMoney(fee.baseFee, fee.currency)}</p>
          {fee.discountApplied && <p>Method discount ({fee.discountApplied.label}): −{formatMoney(fee.baseFee - fee.final, fee.currency)}</p>}
          {scholarship.applied > 0 && <p>Scholarship: −{formatMoney(scholarship.applied, fee.currency)}</p>}
          <p>Total amount: <strong>{formatMoney(scholarship.final, fee.currency)}</strong></p>
        </div>
      ) : (
        <p className="text-sm text-charcoal/60">Select a method to preview the amount due.</p>
      )}
    </>
  );
}
