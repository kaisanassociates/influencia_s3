export interface RegRow { status: string; category: string }
export interface PayRow {
  status: string;
  amount: number;
  refunded: number;
  scholarshipCreditDue: number;
  registrationId: string;
  currency: string;
}

export function paymentNetAfterAdjustments(amount: number, refunded: number, scholarshipCreditDue: number): number {
  return Math.max(0, Math.round((amount - refunded - scholarshipCreditDue) * 100) / 100);
}

const PENDING = new Set(["submitted", "payment_pending", "proof_submitted", "under_verification"]);

export function summarizeRegistrations(rows: RegRow[], capacity: number, checkedIn = 0) {
  const byStatus: Record<string, number> = {}; const byCategory: Record<string, number> = {};
  let pending = 0;
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    if (PENDING.has(r.status)) pending++;
  }
  const confirmed = byStatus.confirmed ?? 0;
  return { total: rows.length, confirmed, pending, byStatus, byCategory, availableSeats: Math.max(0, capacity - confirmed), checkedIn,
    attendanceRate: confirmed ? Math.round((checkedIn / confirmed) * 100) : 0 };
}

/** Net collection excludes actual refunds and outstanding scholarship adjustments. */
export function summarizePayments(rows: PayRow[]) {
  const collected: Record<string, number> = {};
  const refunded: Record<string, number> = {};
  const scholarshipAdjustment: Record<string, number> = {};
  const adjustedRegistrations = new Set<string>();
  let awaitingVerification = 0;
  for (const p of rows) {
    if (p.status === "proof_submitted" || p.status === "under_verification") awaitingVerification++;
    if (["verified", "partially_refunded", "refunded"].includes(p.status)) {
      collected[p.currency] = (collected[p.currency] ?? 0) + p.amount;
      refunded[p.currency] = (refunded[p.currency] ?? 0) + p.refunded;
      const registrationKey = `${p.registrationId}:${p.currency}`;
      if (!adjustedRegistrations.has(registrationKey)) {
        scholarshipAdjustment[p.currency] = (scholarshipAdjustment[p.currency] ?? 0) + p.scholarshipCreditDue;
        adjustedRegistrations.add(registrationKey);
      }
    }
  }
  const net: Record<string, number> = {};
  for (const c of Object.keys(collected)) {
    net[c] = Math.round((collected[c] - (refunded[c] ?? 0) - (scholarshipAdjustment[c] ?? 0)) * 100) / 100;
  }
  return { awaitingVerification, collected, refunded, scholarshipAdjustment, net };
}
