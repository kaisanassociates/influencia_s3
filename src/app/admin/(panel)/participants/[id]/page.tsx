import { notFound } from "next/navigation";
import { requirePageAccess } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { registrationDetail } from "@/modules/admin/queries";
import { approveRegistration, changeRegistrationStatus, deleteParticipantPermanently, refundPayment, rejectPayment, removeRegistrationFromList, restoreRegistrationToList, reviewPayment, submitAdminPaymentProof, updateParticipant } from "@/modules/admin/actions";
import { ProofButton } from "@/components/admin/ProofButton";
import { WhatsAppLinkButton } from "@/components/admin/WhatsAppLinkButton";
import { PaymentVerificationForm } from "@/components/admin/PaymentVerificationForm";
import { PaymentAmountAdjustmentForm } from "@/components/admin/PaymentAmountAdjustmentForm";
import { AdminPaymentMethodSelect } from "@/components/admin/AdminPaymentMethodSelect";
import { Badge, btn, btnGhost, Card, field, Flash, money, PageTitle, when, type SP } from "@/components/admin/ui";
import { ALL_CATEGORIES } from "@/modules/registration/categories";
import { TEMPLATE_KEYS, TEMPLATE_LABELS, type NotificationKey, type TemplateKey } from "@/modules/notifications/templates";
import { resendNotification } from "@/modules/ops/actions";
import { paymentBaseDue, paymentFeeBreakdown, paymentOriginalTransactionAmount } from "@/modules/payments/snapshot";
import { adminCanReject, adminCanVerify } from "@/modules/payments/rules";
import { supabasePaymentRepository } from "@/modules/payments/repository";
import { paymentNetAfterAdjustments } from "@/modules/admin/stats";

type Ev = { id: number; event_type: string; from_status: string | null; to_status: string | null; amount: number | null; created_at: string; data: Record<string, unknown> };
type Pay = { id: string; status: string; method_code: string; amount: number; currency: string; transaction_ref: string | null; admin_remark: string | null; rejection_reason: string | null; fee_snapshot?: Record<string, unknown>; created_at: string;
  payment_events?: Ev[]; payment_proofs?: { id: string; mime: string; uploaded_at: string }[]; refunds?: { id: string; amount: number; reason: string; created_at: string }[] };
type CustomAnswer = { id: string; label: string; type: string; answer: unknown };

function customAnswers(snapshot: unknown): CustomAnswer[] {
  if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot)) return [];
  const raw = (snapshot as Record<string, unknown>).custom_answers;
  if (!Array.isArray(raw)) return [];
  return raw.filter((value): value is CustomAnswer =>
    typeof value === "object" && value !== null && !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).id === "string" &&
    typeof (value as Record<string, unknown>).label === "string" &&
    typeof (value as Record<string, unknown>).type === "string" &&
    "answer" in value,
  );
}

function formatAnswer(answer: unknown): string {
  if (Array.isArray(answer)) return answer.map((value) => String(value)).join(", ");
  if (typeof answer === "string" || typeof answer === "number" || typeof answer === "boolean") return String(answer);
  return "";
}

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const a = await requirePageAccess("participants.read");
  const { id } = await params; const sp = await searchParams;
  const canPay = can(a.role, "payments.read");
  const d = await registrationDetail(id, canPay);
  if (!d) notFound();
  const { reg, history, attendance } = d; const p = reg.participants; const pays = d.payments as unknown as Pay[];
  const answers = customAnswers(reg.details_snapshot);
  const back = `/admin/participants/${id}`;
  const customTemplateLabels = new Map(d.customNotificationTemplates.map((template) => [template.key, template.label]));
  const contactKeys: { key: NotificationKey; label: string }[] = [
    ...TEMPLATE_KEYS.map((key) => ({ key, label: TEMPLATE_LABELS[key] })),
    ...d.customNotificationTemplates.map((template) => ({ key: template.key as NotificationKey, label: template.label })),
  ];
  const wa = can(a.role, "participants.write")
    ? contactKeys.map(({ key, label }) => ({ key, label, link: `/admin/participants/${id}/whatsapp?key=${encodeURIComponent(key)}` }))
    : [];
  const canReview = can(a.role, "registrations.review"), canVerify = can(a.role, "payments.verify"), canRefund = can(a.role, "payments.refund");
  const scholarshipAmount = Number(reg.scholarship_amount ?? 0);
  const scholarshipCreditDue = Number(reg.scholarship_credit_amount ?? 0);
  const scholarshipAdjustedPaymentId = pays.find((payment) => ["verified", "partially_refunded"].includes(payment.status))?.id;
  const adjustedPaymentAmount = (payment: Pay) => {
    const actualRefunds = (payment.refunds ?? []).reduce((sum, refund) => sum + Number(refund.amount), 0);
    const creditDue = payment.id === scholarshipAdjustedPaymentId ? scholarshipCreditDue : 0;
    return paymentNetAfterAdjustments(Number(payment.amount), actualRefunds, creditDue);
  };
  const displaysScholarshipAdjustedAmount = (payment: Pay) =>
    ["verified", "partially_refunded"].includes(payment.status) && (scholarshipAmount > 0 || scholarshipCreditDue > 0);
  const displayedPaymentAmount = (payment: Pay) =>
    displaysScholarshipAdjustedAmount(payment) ? adjustedPaymentAmount(payment) : Number(payment.amount);
  const refundableBalance = (payment: Pay) =>
    Number(payment.amount) - (payment.refunds ?? []).reduce((sum, refund) => sum + Number(refund.amount), 0);
  const canAcceptAdminPayment = !["confirmed", "rejected", "cancelled"].includes(reg.status);
  const paymentForAdminProof = canVerify && canAcceptAdminPayment ? pays.find((payment) =>
    ["pending", "rejected"].includes(payment.status) &&
    (payment.status === "rejected" || (payment.payment_proofs?.length ?? 0) === 0),
  ) : undefined;
  const hasActivePayment = pays.some((payment) =>
    ["pending", "proof_submitted", "under_verification", "verified", "partially_refunded"].includes(payment.status),
  );
  const canCreatePayment = canVerify && canAcceptAdminPayment && !paymentForAdminProof && !hasActivePayment;
  const adminPaymentMethods = canVerify && canAcceptAdminPayment && (canCreatePayment || paymentForAdminProof)
    ? (await supabasePaymentRepository.listMethods(reg.edition_id)).filter((method) =>
      !method.deadline || new Date() <= new Date(method.deadline),
    )
    : [];
  const canSubmitAdminProof = Boolean(paymentForAdminProof || (canCreatePayment && adminPaymentMethods.length > 0));
  const hasPaymentVerificationAction = pays.some((payment) =>
    adminCanVerify(payment.status) || ["verified", "partially_refunded"].includes(payment.status),
  );
  const showPaymentActionForm = canVerify && (canSubmitAdminProof || hasPaymentVerificationAction);
  const paymentFormId = "participant-payment-actions";
  return (
    <>
      <PageTitle actions={<Badge value={reg.status} />}>{p.full_name} <span className="text-lg text-charcoal/60">· {reg.reference}</span></PageTitle>
      <Flash ok={sp.ok} err={sp.err} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Participant">
          {can(a.role, "participants.write") ? (
            <form action={updateParticipant} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="regId" value={id} /><input type="hidden" name="participantId" value={p.id} />
              {([["full_name", "Full name"], ["email", "Email"], ["mobile", "Mobile"], ["whatsapp", "WhatsApp"], ["organization", "Organization"], ["designation", "Designation"], ["department", "Department / industry"], ["city", "City"]] as const).map(([k, l]) => (
                <label key={k} className="text-sm">{l}<input name={k} type={k === "email" ? "email" : "text"} defaultValue={p[k] ?? ""} className={`${field} mt-1`} /></label>))}
              <label className="text-sm">Participant category<select name="category" defaultValue={reg.category} className={`${field} mt-1`}>{ALL_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
              <label className="text-sm">Previous Influencia attendance<select name="previous_participation" defaultValue={reg.previous_participation ? "yes" : "no"} className={`${field} mt-1`}><option value="no">No</option><option value="yes">Yes</option></select></label>
              <div className="sm:col-span-2"><button className={btn}>Save changes</button></div>
            </form>
          ) : <dl className="space-y-1 text-sm">{Object.entries({ Email: p.email, Mobile: p.mobile, Organization: p.organization, City: p.city }).map(([k, v]) => <div key={k}><dt className="inline text-charcoal/60">{k}: </dt><dd className="inline">{v as string}</dd></div>)}</dl>}
          <p className="mt-4 text-sm text-charcoal/70">Category: {ALL_CATEGORIES.find((c) => c.value === reg.category)?.label} · Previous participant: {reg.previous_participation ? "Yes" : "No"} · Registered {when(reg.created_at)}</p>
          <p className="mt-1 text-sm text-charcoal/70">Attendance: {attendance ? `Checked in ${when(attendance.checked_in_at)} (${attendance.method})` : "Not checked in"}</p>
        </Card>

        {canReview && (
          <Card title="Decision">
            <form action={approveRegistration} className="mt-4 space-y-3 border-t border-charcoal/10 pt-4"><input type="hidden" name="id" value={id} />
              <button className={btn} disabled={reg.status === "confirmed"}>Approve &amp; confirm seat</button>
              {a.role === "super_admin" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="override" /> Override missing payment verification (audited)</label>}
              <p className="text-xs text-charcoal/60">Payment must be verified unless the recorded scholarship covers the full fee. Seats are allocated in a locked transaction; approval fails if capacity is full and the waiting list is off.</p>
            </form>
            <form action={changeRegistrationStatus} className="mt-5 grid gap-3 border-t border-charcoal/10 pt-4">
              <input type="hidden" name="id" value={id} />
              <select name="status" className={field} aria-label="New status"><option value="waitlisted">Waitlist</option><option value="rejected">Reject</option><option value="cancelled">Cancel</option></select>
              <input name="note" maxLength={500} placeholder="Reason (required to reject or cancel)" className={field} />
              <button className={btnGhost}>Apply</button></form>
          </Card>)}

      {can(a.role, "participants.write") && (
        <Card title="Active-list visibility" className="mt-6">
          <p className="mb-3 text-sm text-charcoal/70">
            {reg.removed_at
              ? "This registration is hidden from the active Participants list. Restoring it does not change its registration status."
              : "Removing this registration hides it from the active Participants list. It does not delete payment or audit records, or cancel the seat."}
          </p>
          <form action={reg.removed_at ? restoreRegistrationToList : removeRegistrationFromList} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="back" value={back} />
            <label className="min-w-64 flex-1 text-sm">{reg.removed_at ? "Reason for restoring" : "Reason for removing"}
              <input name="note" required minLength={3} maxLength={500} className={`${field} mt-1`} />
            </label>
            <button className={btnGhost}>{reg.removed_at ? "Restore to active list" : "Remove from active list"}</button>
          </form>
        </Card>
      )}
      </div>

      {answers.length > 0 && (
        <Card title="Additional answers" className="mt-6">
          <dl className="space-y-4">
            {answers.map((item) => (
              <div key={item.id}>
                <dt className="text-sm font-medium">{item.label}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm text-charcoal/80">{formatAnswer(item.answer)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      {can(a.role, "participants.write") && (
        <Card title="Contact participant" className="mt-6">
          <ul className="space-y-2 text-sm">{wa.map(({ key, label, link }) => (
            <li key={key} className="flex flex-wrap items-center gap-3"><span className="min-w-56">{label}</span>
              <WhatsAppLinkButton
                href={link}
                opened={d.notifications.some((notification) =>
                  notification.channel === "whatsapp_link" && notification.template_key === key && notification.status === "opened",
                )}
              />
              <form action={resendNotification}><input type="hidden" name="id" value={id} /><input type="hidden" name="key" value={key} /><button className={btnGhost}>Send notifications</button></form></li>))}</ul>
          <p className="mt-3 text-xs text-charcoal/60">The WhatsApp link opens a click-to-chat with the message prepared; nothing is sent until you press send there. “Send notifications” sends email; built-in WhatsApp notifications are sent automatically only to participants who opted in. The official group link is only included for confirmed participants.</p>
        </Card>)}

      <section id="notification-history" className="mt-6 scroll-mt-6">
        <Card title={`Notification history (${d.notifications.length})`}>
          {d.notifications.length === 0 ? <p className="text-sm text-charcoal/60">No notification attempts have been recorded for this registration.</p> : (
            <ol className="divide-y divide-charcoal/5">
              {d.notifications.map((notification) => (
                <li key={notification.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div>
                    <p className="font-medium">
                      {TEMPLATE_LABELS[notification.template_key as TemplateKey] ?? customTemplateLabels.get(notification.template_key) ?? notification.template_key.replace(/_/g, " ")}
                    </p>
                    <p className="text-sm text-charcoal/70">
                      {notification.channel === "whatsapp_link" ? "WhatsApp link" : notification.channel}
                      {" · "}
                      <span className={notification.status === "sent" ? "text-emerald-800" : notification.status === "failed" ? "text-red-700" : "text-amber-800"}>
                        {notification.status}
                      </span>
                    </p>
                  </div>
                  <time className="text-xs text-charcoal/60" dateTime={notification.sent_at ?? notification.created_at}>
                    {when(notification.sent_at ?? notification.created_at)}
                  </time>
                </li>
              ))}
            </ol>
          )}
          <p className="mt-4 text-xs text-charcoal/60">
            Email entries show send attempts and provider results. WhatsApp entries record when the click-to-chat link is opened; they do not confirm that a message was sent.
          </p>
        </Card>
      </section>

      <Card title="Payments" className="mt-6">
        {canPay && (scholarshipAmount > 0 || reg.scholarship_reason) && <div className="mb-3 text-sm">
          {scholarshipAmount > 0 && <p>Scholarship applied: <strong>{money(scholarshipAmount, pays[0]?.currency ?? "INR")}</strong></p>}
          {reg.scholarship_reason && <p className="mt-1 text-charcoal/70">Reason: {reg.scholarship_reason}</p>}
        </div>}
        {canPay && scholarshipCreditDue > 0 && <p className="mb-3 text-sm">Scholarship adjustment deducted from net collection (not a refund): <strong>{money(scholarshipCreditDue, pays[0]?.currency ?? "INR")}</strong>.</p>}
        {showPaymentActionForm && (
          <form id={paymentFormId} action={submitAdminPaymentProof} className="mb-5 space-y-3 rounded-xl border border-charcoal/10 bg-warm p-4">
            <input type="hidden" name="registrationId" value={id} />
            {paymentForAdminProof && <input type="hidden" name="paymentId" value={paymentForAdminProof.id} />}
            <input type="hidden" name="back" value={back} />
            <h3 className="font-medium">{canSubmitAdminProof
              ? paymentForAdminProof ? "Add optional payment proof and scholarship" : "Create payment, add optional proof, and scholarship"
              : "Scholarship and payment review"}</h3>
            <AdminPaymentMethodSelect
              methods={adminPaymentMethods.map(({ code, label, currency, feeAmount, discounts }) =>
                ({ code, label, currency, feeAmount, discounts }),
              )}
              scholarshipAmount={scholarshipAmount}
              scholarshipReason={reg.scholarship_reason ?? null}
              showMethodSelector={canSubmitAdminProof}
              currentPayment={paymentForAdminProof
                ? {
                    methodCode: paymentForAdminProof.method_code,
                    amount: Number(paymentForAdminProof.amount),
                    baseAmount: paymentBaseDue(paymentForAdminProof.fee_snapshot, Number(paymentForAdminProof.amount)),
                    currency: paymentForAdminProof.currency,
                  }
                : undefined}
            />
            {canSubmitAdminProof && <>
              <p className="text-xs text-charcoal/60">
                {paymentForAdminProof
                  ? "Keep the current payment method or choose a different one. Changing method creates a replacement payment with current settings."
                  : "The server recalculates the total using the selected method’s current settings."}
              </p>
              <label className="block text-sm">Payment remark (optional)
                <textarea name="adminRemark" maxLength={500} rows={3} defaultValue={paymentForAdminProof?.admin_remark ?? ""} className={`${field} mt-1`} />
              </label>
              <label className="block text-sm">Payment proof (optional)
                <input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className={`${field} mt-1`} />
              </label>
              <label className="block text-sm">Transaction reference (optional)
                <input name="transactionRef" maxLength={40} pattern="[A-Za-z0-9_/-]{6,40}" className={`${field} mt-1`} />
              </label>
              <p className="text-xs text-charcoal/60">Proof is optional. Without a file, the payment stays pending; you can add proof later to submit it for review. Accepted formats: JPG, PNG, WebP, or PDF up to 5 MB.</p>
              <button className={btn}>{paymentForAdminProof ? "Save payment details" : "Create payment"}</button>
            </>}
          </form>
        )}
        {canCreatePayment && adminPaymentMethods.length === 0 && (
          <p className="mb-5 text-sm text-charcoal/60">No enabled payment methods are configured for this edition, so a payment cannot be created here.</p>
        )}
        {!canPay ? <ul className="text-sm">{(d.payments as { id: string; status: string }[]).map((x) => <li key={x.id}><Badge value={x.status} /></li>)}{d.payments.length === 0 && <li>No payment yet.</li>}</ul> :
          pays.length === 0 ? <p className="text-sm text-charcoal/60">No payment started.</p> :
          <div className="space-y-6">{pays.map((x) => (
            <div key={x.id} className="rounded-xl border border-charcoal/10 p-4">
              <p className="flex flex-wrap items-center gap-3"><Badge value={x.status} /><strong>{money(displayedPaymentAmount(x), x.currency)}</strong>{displaysScholarshipAdjustedAmount(x) && <span className="text-xs text-charcoal/60">after scholarship</span>}<span className="text-sm text-charcoal/60">{x.method_code} · {when(x.created_at)}</span></p>
              {displaysScholarshipAdjustedAmount(x) && <p className="mt-1 text-sm text-charcoal/70">{x.fee_snapshot?.admin_amount_adjustment ? "Amount before correction:" : "Original transaction amount:"} {money(paymentOriginalTransactionAmount(x.fee_snapshot, Number(x.amount)), x.currency)}</p>}
              {x.transaction_ref && <p className="mt-1 text-sm">Transaction ref: <strong className="select-all">{x.transaction_ref}</strong></p>}
              {x.rejection_reason && <p className="mt-1 text-sm text-red-700">Rejected: {x.rejection_reason}</p>}
              {x.status === "pending" && (x.payment_proofs?.length ?? 0) === 0 && <p className="mt-2 text-xs text-amber-800">No proof is attached. Verify only after confirming the payment was received.</p>}
              {(() => {
                const breakdown = paymentFeeBreakdown(x.fee_snapshot, Number(x.amount));
                if (!breakdown || !x.fee_snapshot) return null;
                return (
                  <p className="mt-1 text-xs text-charcoal/60">
                    Fee snapshot: base {money(breakdown.baseFee, x.currency)}
                    {breakdown.discountAmount > 0 && ` · ${breakdown.discountLabels.join(", ") || "Other discount"} −${money(breakdown.discountAmount, x.currency)}`}
                    {breakdown.scholarshipAmount > 0 && ` · scholarship −${money(breakdown.scholarshipAmount, x.currency)}`}
                    {" → "}{money(breakdown.final, x.currency)} (settings v{String(x.fee_snapshot.settings_version)})
                  </p>
                );
              })()}
              <p className="mt-2 flex flex-wrap gap-4">{(x.payment_proofs ?? []).map((pr, i) => <ProofButton key={pr.id} id={pr.id} label={`View proof ${i + 1} (${pr.mime.split("/")[1]})`} />)}</p>
              {canVerify && (adminCanVerify(x.status) || ["verified", "partially_refunded"].includes(x.status)) && (
                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  <div className="space-y-2">
                    {adminCanVerify(x.status) && <div className="flex flex-wrap gap-2">
                      {x.status === "proof_submitted" && <form action={reviewPayment}><input type="hidden" name="paymentId" value={x.id} /><input type="hidden" name="back" value={back} /><button className={btnGhost}>Start review</button></form>}
                    </div>}
                    <PaymentVerificationForm paymentId={x.id} back={back} baseAmount={paymentBaseDue(x.fee_snapshot, Number(x.amount))}
                      scholarshipAmount={scholarshipAmount} scholarshipReason={reg.scholarship_reason ?? null}
                      currency={x.currency} alreadyVerified={["verified", "partially_refunded"].includes(x.status)}
                      formId={paymentFormId} />
                  </div>
                  {adminCanReject(x.status) && <form action={rejectPayment} className="flex gap-2"><input type="hidden" name="paymentId" value={x.id} /><input type="hidden" name="back" value={back} /><input name="reason" required minLength={3} placeholder="Rejection reason" className={field} /><button className={btnGhost}>Reject</button></form>}
                </div>)}
              {canRefund && ["verified", "partially_refunded"].includes(x.status) && refundableBalance(x) > 0 && (
                <form action={refundPayment} className="mt-4 flex flex-wrap gap-2"><input type="hidden" name="paymentId" value={x.id} /><input type="hidden" name="back" value={back} />
                  <input name="amount" type="number" step="0.01" min="0.01" required placeholder="Refund amount" className={`${field} max-w-40`} /><input name="reason" placeholder="Reason" className={`${field} max-w-xs`} /><button className={btnGhost}>Record refund</button></form>)}
              {canVerify && ["verified", "partially_refunded"].includes(x.status) && (
                <PaymentAmountAdjustmentForm
                  paymentId={x.id}
                  back={back}
                  amount={Number(x.amount)}
                  minimumAmount={(x.refunds ?? []).reduce((sum, refund) => sum + Number(refund.amount), 0)}
                  currency={x.currency}
                />
              )}
              {(x.refunds?.length ?? 0) > 0 && <ul className="mt-3 text-sm text-charcoal/70">{x.refunds!.map((r) => <li key={r.id}>Refund {money(Number(r.amount), x.currency)} — {r.reason} ({when(r.created_at)})</li>)}</ul>}
              <details className="mt-3 text-sm"><summary className="cursor-pointer text-charcoal/70">Transaction history ({x.payment_events?.length ?? 0})</summary>
                <ol className="mt-2 space-y-1">{(x.payment_events ?? []).map((e) => <li key={e.id}>{when(e.created_at)} — {e.event_type.replace(/_/g, " ")}{e.to_status ? ` → ${e.to_status.replace(/_/g, " ")}` : ""}</li>)}</ol></details>
            </div>))}</div>}
      </Card>

      <Card title="Registration history" className="mt-6">
        <ol className="space-y-1 text-sm">{history.map((h: { id: number; from_status: string | null; to_status: string; note: string | null; created_at: string }) => <li key={h.id}>{when(h.created_at)} — {h.from_status ? `${h.from_status.replace(/_/g, " ")} → ` : ""}<strong>{h.to_status.replace(/_/g, " ")}</strong>{h.note ? ` (${h.note})` : ""}</li>)}</ol>
      </Card>

      {can(a.role, "participants.delete") && (
        <Card title="Permanently delete participant" className="mt-6 border-red-300">
          <p className="mb-4 text-sm text-red-800">
            This permanently deletes the participant and all registrations, payments, attendance, certificates, proof files,
            and linked audit history across every edition. A non-personal deletion record is retained. This cannot be undone.
          </p>
          <form action={deleteParticipantPermanently} className="grid gap-3 sm:max-w-xl">
            <input type="hidden" name="participantId" value={p.id} />
            <label className="text-sm">Type the participant’s email ({p.email}) to confirm
              <input name="confirmationEmail" type="email" autoComplete="off" required className={`${field} mt-1`} />
            </label>
            <label className="text-sm">Type DELETE to confirm
              <input name="confirmation" required pattern="DELETE" autoComplete="off" className={`${field} mt-1`} />
            </label>
            <div><button className="rounded-lg bg-red-800 px-4 py-2 font-semibold text-white hover:bg-red-900">Delete participant permanently</button></div>
          </form>
        </Card>
      )}
    </>
  );
}
