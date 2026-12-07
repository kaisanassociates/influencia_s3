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
}: {
  methods: PaymentMethodOption[];
  scholarshipAmount: number;
}) {
  const [selectedCode, setSelectedCode] = useState("");
  const selectedMethod = methods.find((method) => method.code === selectedCode);
  const fee = selectedMethod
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
          {methods.map((method) => (
            <option key={method.code} value={method.code}>{method.label} · {method.currency}</option>
          ))}
        </select>
      </label>
      {selectedMethod && fee && scholarship ? (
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
