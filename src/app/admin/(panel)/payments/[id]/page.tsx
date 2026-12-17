import { notFound } from "next/navigation";
import Link from "next/link";
import { can } from "@/lib/rbac";
import { requirePageAccess } from "@/lib/auth";
import { paymentDetail } from "@/modules/admin/queries";
import { refundPayment, rejectPayment, reviewPayment } from "@/modules/admin/actions";
import { PaymentVerificationForm } from "@/components/admin/PaymentVerificationForm";
import { PaymentAmountAdjustmentForm } from "@/components/admin/PaymentAmountAdjustmentForm";
import { ProofButton } from "@/components/admin/ProofButton";
import { Badge, btnGhost, Card, field, Flash, money, PageTitle, when, type SP } from "@/components/admin/ui";
import { paymentBaseDue, paymentFeeBreakdown, paymentOriginalTransactionAmount } from "@/modules/payments/snapshot";
import { adminCanReject, adminCanVerify } from "@/modules/payments/rules";
import { paymentNetAfterAdjustments } from "@/modules/admin/stats";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const admin = await requirePageAccess("payments.read");
  const { id } = await params;
  const sp = await searchParams;
  const payment = await paymentDetail(id);
  if (!payment) notFound();

  const registration = payment.registrations;
  const scholarship = Number(registration.scholarship_amount ?? 0);
  const creditDue = Number(registration.scholarship_credit_amount ?? 0);
  const paymentAmount = Number(payment.amount);
  const originalTransactionAmount = paymentOriginalTransactionAmount(payment.fee_snapshot, paymentAmount);
  const hasManualAmountAdjustment = Boolean(payment.fee_snapshot?.admin_amount_adjustment);
  const actualRefunds = payment.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0);
  const refundableBalance = Math.max(0, paymentAmount - actualRefunds);
  const netAfterAdjustments = paymentNetAfterAdjustments(paymentAmount, actualRefunds, creditDue);
  const canVerify = can(admin.role, "payments.verify");
  const canRefund = can(admin.role, "payments.refund");
  const isVerified = ["verified", "partially_refunded"].includes(payment.status);
  const back = `/admin/payments/${payment.id}`;

  return (
    <>
      <PageTitle actions={<Link className={btnGhost} href="/admin/payments">Back to payments</Link>}>
        Payment · {registration.reference}
      </PageTitle>
      <Flash ok={sp.ok} err={sp.err} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Participant and payment">
          <dl className="space-y-2 text-sm">
            <div><dt className="inline text-charcoal/60">Participant: </dt><dd className="inline font-medium">{registration.participants.full_name}</dd></div>
            <div><dt className="inline text-charcoal/60">Registration: </dt><dd className="inline">{registration.reference}</dd></div>
            <div><dt className="inline text-charcoal/60">Payment status: </dt><dd className="inline"><Badge value={payment.status} /></dd></div>
            <div><dt className="inline text-charcoal/60">Method: </dt><dd className="inline">{payment.method_code}</dd></div>
            {isVerified && (scholarship > 0 || creditDue > 0)
              ? <div><dt className="inline text-charcoal/60">Amount after scholarship: </dt><dd className="inline font-semibold">{money(netAfterAdjustments, payment.currency)}</dd></div>
              : <div><dt className="inline text-charcoal/60">Payment amount: </dt><dd className="inline font-semibold">{money(paymentAmount, payment.currency)}</dd></div>}
            {isVerified && (scholarship > 0 || creditDue > 0) && <div><dt className="inline text-charcoal/60">{hasManualAmountAdjustment ? "Amount before correction: " : "Original transaction amount: "}</dt><dd className="inline">{money(originalTransactionAmount, payment.currency)}</dd></div>}
            <div><dt className="inline text-charcoal/60">Transaction reference: </dt><dd className="inline select-all">{payment.transaction_ref ?? "—"}</dd></div>
            {payment.admin_remark && <div><dt className="inline text-charcoal/60">Payment remark: </dt><dd className="inline whitespace-pre-wrap">{payment.admin_remark}</dd></div>}
            {payment.rejection_reason && <div className="text-red-700">Rejection reason: {payment.rejection_reason}</div>}
            <div><dt className="inline text-charcoal/60">Original total: </dt><dd className="inline">{money(paymentBaseDue(payment.fee_snapshot, Number(payment.amount)), payment.currency)}</dd></div>
            {scholarship > 0 && <div><dt className="inline text-charcoal/60">Scholarship: </dt><dd className="inline">{money(scholarship, payment.currency)}</dd></div>}
            {registration.scholarship_reason && <div><dt className="inline text-charcoal/60">Scholarship reason: </dt><dd className="inline">{registration.scholarship_reason}</dd></div>}
            {creditDue > 0 && <div><dt className="inline text-charcoal/60">Scholarship adjustment (not a refund): </dt><dd className="inline">{money(creditDue, payment.currency)}</dd></div>}
            {actualRefunds > 0 && <div><dt className="inline text-charcoal/60">Refunds actually recorded: </dt><dd className="inline">{money(actualRefunds, payment.currency)}</dd></div>}
            {isVerified && actualRefunds > 0 && (scholarship === 0 && creditDue === 0) && (
              <div><dt className="inline text-charcoal/60">Net after refunds: </dt><dd className="inline font-semibold">{money(netAfterAdjustments, payment.currency)}</dd></div>
            )}
            <div><dt className="inline text-charcoal/60">Created: </dt><dd className="inline">{when(payment.created_at)}</dd></div>
          </dl>
          {payment.fee_snapshot && (() => {
            const breakdown = paymentFeeBreakdown(payment.fee_snapshot, paymentAmount);
            return breakdown ? (
              <p className="mt-3 text-xs text-charcoal/60">
                Fee snapshot: base {money(breakdown.baseFee, payment.currency)}
                {breakdown.discountAmount > 0 && ` · ${breakdown.discountLabels.join(", ") || "Other discount"} −${money(breakdown.discountAmount, payment.currency)}`}
                {breakdown.scholarshipAmount > 0 && ` · scholarship −${money(breakdown.scholarshipAmount, payment.currency)}`}
                {" → "}{money(breakdown.final, payment.currency)} (settings v{String(payment.fee_snapshot.settings_version)})
              </p>
            ) : null;
          })()}
          {payment.payment_proofs.length > 0 && <div className="mt-4 flex flex-wrap gap-3">{payment.payment_proofs.map((proof, index) =>
            <ProofButton key={proof.id} id={proof.id} label={`View proof ${index + 1} (${proof.mime.split("/")[1]})`} />)}</div>}
        </Card>

        <Card title="Review payment">
          {payment.status === "pending" && payment.payment_proofs.length === 0 && <p className="text-sm text-amber-800">No proof is attached. Verify only after confirming the payment was received.</p>}
          {canVerify && (adminCanVerify(payment.status) || isVerified) ? (
            <div className="space-y-4">
              {payment.status === "proof_submitted" && <form action={reviewPayment}>
                <input type="hidden" name="paymentId" value={payment.id} /><input type="hidden" name="back" value={back} />
                <button className={btnGhost}>Start review</button>
              </form>}
              <PaymentVerificationForm paymentId={payment.id} back={back}
                baseAmount={paymentBaseDue(payment.fee_snapshot, Number(payment.amount))}
                scholarshipAmount={scholarship}
                scholarshipReason={registration.scholarship_reason}
                currency={payment.currency} alreadyVerified={isVerified} />
              {adminCanReject(payment.status) && <form action={rejectPayment} className="flex gap-2">
                <input type="hidden" name="paymentId" value={payment.id} /><input type="hidden" name="back" value={back} />
                <input name="reason" required minLength={3} placeholder="Rejection reason" className={field} /><button className={btnGhost}>Reject</button>
              </form>}
            </div>
          ) : <p className="text-sm text-charcoal/60">{canVerify ? "This payment is not available for review in its current state." : "You have read-only access to this payment."}</p>}

          {canRefund && ["verified", "partially_refunded"].includes(payment.status) && refundableBalance > 0 && <form action={refundPayment} className="mt-5 flex flex-wrap gap-2 border-t border-charcoal/10 pt-4">
            <input type="hidden" name="paymentId" value={payment.id} /><input type="hidden" name="back" value={back} />
            <input name="amount" type="number" step="0.01" min="0.01" required placeholder="Refund amount" className={`${field} max-w-40`} />
            <input name="reason" placeholder="Reason" className={`${field} max-w-xs`} /><button className={btnGhost}>Record refund</button>
          </form>}
          {canVerify && ["verified", "partially_refunded"].includes(payment.status) && (
            <PaymentAmountAdjustmentForm
              paymentId={payment.id}
              back={back}
              amount={paymentAmount}
              minimumAmount={actualRefunds}
              currency={payment.currency}
            />
          )}
        </Card>
      </div>

      <Card title="Transaction history" className="mt-6">
        {payment.payment_events.length === 0 ? <p className="text-sm text-charcoal/60">No events recorded.</p> : (
          <ol className="space-y-1 text-sm">{payment.payment_events.map((event) => (
            <li key={event.id}>{when(event.created_at)} — {event.event_type.replace(/_/g, " ")}{event.to_status ? ` → ${event.to_status.replace(/_/g, " ")}` : ""}</li>
          ))}</ol>
        )}
        {payment.refunds.length > 0 && <ul className="mt-4 border-t border-charcoal/10 pt-3 text-sm text-charcoal/70">
          {payment.refunds.map((refund) => <li key={refund.id}>Refund {money(Number(refund.amount), payment.currency)} — {refund.reason} ({when(refund.created_at)})</li>)}
        </ul>}
      </Card>
    </>
  );
}
