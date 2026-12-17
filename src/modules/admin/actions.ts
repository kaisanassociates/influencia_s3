"use server";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rateLimitShared } from "@/lib/rate-limit";
import { headers } from "next/headers";
import { audit, back, run, text } from "./helpers";
import { notify } from "@/modules/notifications/service";
import { registrationIdForPayment } from "@/modules/notifications/lookup";
import { getAdmin, requirePermission } from "@/lib/auth";
import { supabasePaymentRepository as payRepo } from "@/modules/payments/repository";
import { applyScholarship, computeFee } from "@/modules/payments/fees";
import { validateProof } from "@/modules/payments/upload";
import { adminAdjustVerifiedPaymentAmount, adminRecordRefund, adminRejectPayment, adminStartReview, adminVerifyPayment } from "@/modules/payments/service";
import { normalizePhone } from "@/modules/registration/schemas";
import { adminPaymentProofSchema, adminUserSchema, editionSettingsSchema, istToIso, optionalScholarshipAmountSchema, participantDeletionSchema, participantEditSchema, paymentAmountSchema, paymentSettingsSchema, registrationAnswerEditSchema, scholarshipReasonSchema } from "./schemas";
import { proofSignedUrl } from "./queries";

const db = () => createAdminClient();
const participantListBack = (value: string, fallback: string) => {
  try {
    const url = new URL(value, "https://admin.invalid");
    if (url.origin !== "https://admin.invalid" || url.pathname !== "/admin/participants") return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
};
const paymentActionBack = (value: string, paymentId: string) => {
  const fallback = `/admin/payments/${paymentId}`;
  try {
    const url = new URL(value, "https://admin.invalid");
    const safePath = url.pathname === fallback || /^\/admin\/participants\/[0-9a-f-]{36}$/i.test(url.pathname);
    if (url.origin !== "https://admin.invalid" || !safePath) return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
};

// ---------- auth ----------
export async function signIn(fd: FormData) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await rateLimitShared(`login:${ip}`, 8, 10 * 60_000))) back("/admin/login", "err", "Too many attempts. Try again in a few minutes.");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: text(fd, "email").trim(), password: text(fd, "password") });
  if (error) back("/admin/login", "err", "Invalid email or password.");
  const a = await getAdmin();
  if (!a) { await supabase.auth.signOut(); back("/admin/login", "err", "This account has no admin access."); }
  await audit(a!.adminId, "auth.login", "admin_user", a!.adminId);
  redirect("/admin");
}
export async function signOut() { const supabase = await createClient(); await supabase.auth.signOut(); redirect("/admin/login"); }

// ---------- registrations ----------
export async function approveRegistration(fd: FormData) {
  const id = text(fd, "id"); const path = `/admin/participants/${id}`;
  await run(path, "Registration processed.", async () => {
    const a = await requirePermission("registrations.review");
    const { data: registration, error: registrationError } = await db().from("registrations")
      .select("edition_id,scholarship_amount").eq("id", id).maybeSingle();
    if (registrationError) {
      if (registrationError.code === "42703" || registrationError.code === "PGRST204") throw new Error("scholarship_approval_migration_missing");
      throw new Error(registrationError.message);
    }
    if (!registration) throw new Error("invalid_input");
    const scholarshipAmount = Number(registration.scholarship_amount ?? 0);
    const { data: pays, error: paymentsError } = await db().from("payments").select("status").eq("registration_id", id);
    if (paymentsError) throw new Error(paymentsError.message);
    const verified = (pays ?? []).some((p: { status: string }) => p.status === "verified");
    const override = text(fd, "override") === "on" && a.role === "super_admin";
    let coveredByScholarship = false;
    if (!verified && !override) {
      const now = new Date();
      const methods = (await payRepo.listMethods(registration.edition_id))
        .filter((method) => !method.deadline || now <= new Date(method.deadline));
      coveredByScholarship = methods.length > 0 && methods.every((method) =>
        computeFee(method.feeAmount, method.discounts, method.currency, now).final <= scholarshipAmount);
    }
    if (!verified && !override && !coveredByScholarship) throw new Error("payment_not_verified");
    const { data, error } = await db().rpc("confirm_registration", {
      p_registration: id,
      p_actor: a.adminId,
      p_scholarship_amount: scholarshipAmount,
    });
    if (error?.code === "PGRST202" || error?.code === "42883") throw new Error("scholarship_approval_migration_missing");
    if (error?.message.includes("payment_not_approved")) throw new Error("payment_not_approved_to_confirm");
    if (error) throw new Error(error.message);
    const action = override && !verified ? "registration.approved_override"
      : coveredByScholarship && !verified ? "registration.approved_scholarship" : "registration.approved";
    await audit(a.adminId, action, "registration", id, null, {
      result: data,
      scholarship_amount: scholarshipAmount,
    });
    if (data === "confirmed") await notify("registration_approved", id);
  });
}
export async function changeRegistrationStatus(fd: FormData) {
  const id = text(fd, "id"); const status = text(fd, "status");
  const path = participantListBack(text(fd, "back"), `/admin/participants/${id}`);
  await run(path, "Status updated.", async () => {
    const a = await requirePermission("registrations.review");
    if (!["rejected", "cancelled", "waitlisted"].includes(status)) throw new Error("invalid_state");
    const note = text(fd, "note").trim();
    if (note.length > 500) throw new Error("invalid_input");
    const { error } = await db().rpc("set_registration_status", { p_registration: id, p_status: status, p_actor: a.adminId, p_note: note });
    if (error) throw new Error(error.message);
    await audit(a.adminId, `registration.${status}`, "registration", id, null, { note });
    if (status === "rejected") await notify("registration_rejected", id, { reason: note });
  });
}
async function setRegistrationRemoved(fd: FormData, removed: boolean) {
  const id = text(fd, "id");
  const path = participantListBack(text(fd, "back"), `/admin/participants/${id}`);
  await run(path, removed ? "Registration removed from the active list." : "Registration restored to the active list.", async () => {
    const a = await requirePermission("participants.write");
    const note = text(fd, "note").trim();
    if (note.length < 3) throw new Error("reason_required");
    if (note.length > 500) throw new Error("invalid_input");
    const { data: before, error: readError } = await db().from("registrations")
      .select("removed_at,reference,status").eq("id", id).maybeSingle();
    if (readError || !before) throw new Error("invalid_input");
    if (Boolean(before.removed_at) === removed) throw new Error("invalid_state");
    const { error } = await db().rpc("set_registration_removed", {
      p_registration: id,
      p_removed: removed,
      p_note: note,
    });
    if (error) throw new Error(error.message);
    await audit(a.adminId, removed ? "registration.removed_from_list" : "registration.restored_to_list",
      "registration", id, before, { removed, note });
  });
}
export async function removeRegistrationFromList(fd: FormData) {
  await setRegistrationRemoved(fd, true);
}
export async function restoreRegistrationToList(fd: FormData) {
  await setRegistrationRemoved(fd, false);
}
export async function deleteParticipantPermanently(fd: FormData) {
  await run("/admin/participants", "Participant and linked records permanently deleted.", async () => {
    const a = await requirePermission("participants.delete");
    const p = participantDeletionSchema.safeParse({
      participantId: text(fd, "participantId"),
      confirmationEmail: text(fd, "confirmationEmail"),
      confirmation: text(fd, "confirmation"),
    });
    if (!p.success) throw new Error("invalid_input");

    const args = {
      p_participant: p.data.participantId,
      p_actor: a.adminId,
      p_confirmation_email: p.data.confirmationEmail,
      p_dry_run: true,
      p_expected_plan: null,
    };
    const { data: plan, error: planError } = await db().rpc("admin_delete_participant", args);
    if (planError) {
      if (planError.message.includes("admin_delete_participant")) throw new Error("participant_delete_migration_missing");
      throw new Error(planError.message);
    }
    if (!plan || typeof plan !== "object") throw new Error("participant_delete_invalid_plan");
    const paths = (value: unknown): string[] => {
      if (!Array.isArray(value) || !value.every((path): path is string => typeof path === "string")) {
        throw new Error("participant_delete_invalid_plan");
      }
      return value;
    };
    const bundle = plan as { paymentProofPaths?: unknown; certificatePdfPaths?: unknown };
    const proofPaths = paths(bundle.paymentProofPaths);
    const certificatePaths = paths(bundle.certificatePdfPaths);

    if (proofPaths.length) {
      const { error } = await db().storage.from("private-payment-proofs").remove(proofPaths);
      if (error) throw new Error("participant_files_delete_failed");
    }
    if (certificatePaths.length) {
      const { error } = await db().storage.from("public-media").remove(certificatePaths);
      if (error) throw new Error("participant_files_delete_failed");
    }

    const { error: deleteError } = await db().rpc("admin_delete_participant", { ...args, p_dry_run: false, p_expected_plan: plan });
    if (deleteError) throw new Error("participant_delete_database_failed_files_removed");
  });
}
export async function updateParticipant(fd: FormData) {
  const regId = text(fd, "regId"); const pid = text(fd, "participantId"); const path = `/admin/participants/${regId}`;
  await run(path, "Participant updated.", async () => {
    const a = await requirePermission("participants.write");
    const p = participantEditSchema.safeParse(Object.fromEntries(fd));
    const answers = registrationAnswerEditSchema.safeParse(Object.fromEntries(fd));
    const mobile = p.success ? normalizePhone(p.data.mobile) : null;
    const wa = p.success && p.data.whatsapp ? normalizePhone(p.data.whatsapp) : null;
    if (!p.success || !answers.success || !mobile || (p.data.whatsapp && !wa)) throw new Error("invalid_input");
    const { data: before } = await db().from("participants").select("*").eq("id", pid).maybeSingle();
    const { data: beforeAnswers, error: answersError } = await db().from("registrations").select("participant_id,category,previous_participation").eq("id", regId).maybeSingle();
    if (answersError || !before || !beforeAnswers || beforeAnswers.participant_id !== pid) throw new Error("invalid_input");
    const patch = { ...p.data, mobile, whatsapp: wa };
    const { error } = await db().rpc("admin_update_participant_and_registration", {
      p_registration: regId,
      p_participant: pid,
      p_participant_data: patch,
      p_category: answers.data.category,
      p_previous_participation: answers.data.previous_participation,
    });
    if (error) throw new Error(error.message);
    await audit(a.adminId, "participant.updated", "participant", pid, before, patch);
    await audit(a.adminId, "registration.answers_updated", "registration", regId, {
      category: beforeAnswers.category,
      previous_participation: beforeAnswers.previous_participation,
    }, answers.data);
  });
}

// ---------- payments ----------
const actor = (a: { adminId: string; role: import("@/lib/rbac").Role }) => ({ id: a.adminId, role: a.role });
export async function reviewPayment(fd: FormData) {
  const id = text(fd, "paymentId"); const path = paymentActionBack(text(fd, "back"), id);
  await run(path, "Review started.", async () => { const a = await requirePermission("payments.verify"); await adminStartReview(actor(a), id, payRepo); });
}
export async function submitAdminPaymentProof(fd: FormData) {
  const registrationId = text(fd, "registrationId");
  const path = /^[0-9a-f-]{36}$/i.test(registrationId) ? `/admin/participants/${registrationId}` : "/admin/participants";
  await run(path, "Payment saved.", async () => {
    const a = await requirePermission("payments.verify");
    const parsed = adminPaymentProofSchema.safeParse(Object.fromEntries(fd));
    if (!parsed.success) throw new Error("invalid_input");
    const input = parsed.data;
    const uploaded = fd.get("proof");
    let file: { bytes: Uint8Array; mime: string; ext: string } | null = null;
    if (uploaded !== null && !(uploaded instanceof File)) throw new Error("payment_proof_invalid");
    if (uploaded instanceof File && uploaded.size > 0) {
      const bytes = new Uint8Array(await uploaded.arrayBuffer());
      const proof = validateProof(bytes);
      if (!proof.ok) throw new Error("payment_proof_invalid");
      file = { bytes, mime: proof.mime, ext: proof.ext };
    }
    const transactionRef = input.transactionRef || null;

    const { data: registration, error } = await db().from("registrations")
      .select("id,edition_id,status,scholarship_amount,scholarship_reason")
      .eq("id", input.registrationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!registration) throw new Error("invalid_input");
    if (["confirmed", "rejected", "cancelled"].includes(registration.status)) throw new Error("invalid_state");

    let scholarshipAmount = Number(registration.scholarship_amount ?? 0);
    let scholarshipReason = registration.scholarship_reason ?? "";
    if (input.scholarship === "on") {
      const parsedAmount = optionalScholarshipAmountSchema.safeParse(input.scholarshipAmount ?? "");
      if (!parsedAmount.success) throw new Error("invalid_scholarship_amount");
      scholarshipAmount = parsedAmount.data;
      const parsedReason = scholarshipReasonSchema.safeParse(input.scholarshipReason);
      if (!parsedReason.success) throw new Error("invalid_scholarship_reason");
      scholarshipReason = parsedReason.data;
    } else {
      scholarshipAmount = 0;
      scholarshipReason = "";
    }

    let scholarshipPaymentId: string | null = null;
    if (input.paymentId) {
      const payment = await payRepo.getPayment(input.paymentId);
      if (!payment || payment.registrationId !== registration.id || !["pending", "rejected"].includes(payment.status)) {
        throw new Error("invalid_state");
      }
      scholarshipPaymentId = payment.id;
    } else {
      const livePayment = await payRepo.getLivePayment(registration.id);
      if (livePayment && livePayment.status !== "rejected") throw new Error("payment_in_progress");
    }

    const previousScholarship = Number(registration.scholarship_amount ?? 0);
    const previousReason = registration.scholarship_reason ?? "";
    if (scholarshipAmount !== previousScholarship || scholarshipReason !== previousReason) {
      scholarshipAmount = await payRepo.saveScholarship(
        registration.id, scholarshipPaymentId, scholarshipAmount, scholarshipReason, a.adminId,
      );
      await audit(a.adminId, "registration.scholarship_updated", "registration", registration.id, null, {
        scholarship_amount: scholarshipAmount,
        scholarship_reason: scholarshipReason || null,
      });
    }

    const createAdminPaymentForMethod = async (code: string) => {
      const methods = await payRepo.listMethods(registration.edition_id);
      const method = methods.find((candidate) => candidate.code === code);
      const now = new Date();
      if (!method || (method.deadline && now > new Date(method.deadline))) throw new Error("payment_method_unavailable");
      const fee = computeFee(method.feeAmount, method.discounts, method.currency, now);
      const scholarship = applyScholarship(fee.final, scholarshipAmount);
      const discounts = [
        ...(fee.discountApplied ? [fee.discountApplied] : []),
        ...(scholarship.applied > 0 ? [{ label: "Scholarship award", type: "fixed", value: scholarship.applied }] : []),
      ];
      return payRepo.createPayment(
        registration.id, method.code, scholarship.final, discounts, scholarshipAmount,
      );
    };

    let paymentId = input.paymentId;
    let methodCode = input.methodCode;
    if (paymentId) {
      const payment = await payRepo.getPayment(paymentId);
      if (!payment || payment.registrationId !== registration.id || !["pending", "rejected"].includes(payment.status)) {
        throw new Error("invalid_state");
      }
      if (input.methodCode && input.methodCode !== payment.method) {
        const livePayment = await payRepo.getLivePayment(registration.id);
        if (livePayment && livePayment.id !== payment.id && livePayment.status !== "rejected") throw new Error("payment_in_progress");
        paymentId = await createAdminPaymentForMethod(input.methodCode);
        methodCode = input.methodCode;
      } else {
        methodCode = payment.method;
      }
    } else {
      const livePayment = await payRepo.getLivePayment(registration.id);
      if (livePayment && livePayment.status !== "rejected") throw new Error("payment_in_progress");
      if (!input.methodCode) throw new Error("payment_method_unavailable");
      paymentId = await createAdminPaymentForMethod(input.methodCode);
      methodCode = input.methodCode;
    }

    await payRepo.submitAdminProof(paymentId, transactionRef, file, a.adminId, input.adminRemark);
    await audit(a.adminId, file ? "payment.proof_submitted_by_admin" : "payment.saved_without_proof", "payment", paymentId, null, {
      registration_id: registration.id,
      transaction_ref: transactionRef,
      admin_remark: input.adminRemark || null,
      method_code: methodCode,
      proof_mime: file?.mime ?? null,
      proof_size: file?.bytes.length ?? null,
    });
  });
}
const PAYMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function runVerifyPayment(id: string, fd: FormData) {
  const path = PAYMENT_ID_PATTERN.test(id) ? paymentActionBack(text(fd, "back"), id) : "/admin/participants";
  await run(path, "Payment review and scholarship saved.", async () => {
    if (!PAYMENT_ID_PATTERN.test(id)) throw new Error("invalid_input");
    const a = await requirePermission("payments.verify");
    let scholarshipAmount = 0;
    let scholarshipReason = "";
    if (text(fd, "scholarship") === "on") {
      const parsedAmount = optionalScholarshipAmountSchema.safeParse(text(fd, "scholarshipAmount"));
      if (!parsedAmount.success) throw new Error("invalid_scholarship_amount");
      scholarshipAmount = parsedAmount.data;
      const parsedReason = scholarshipReasonSchema.safeParse(text(fd, "scholarshipReason"));
      if (!parsedReason.success) throw new Error("invalid_scholarship_reason");
      scholarshipReason = parsedReason.data;
    }
    await adminVerifyPayment(actor(a), id, scholarshipAmount, scholarshipReason, payRepo);
  });
}
export async function verifyPayment(fd: FormData) {
  await runVerifyPayment(text(fd, "verifyPaymentId") || text(fd, "paymentId"), fd);
}
export async function verifyPaymentForId(paymentId: string, fd: FormData) {
  await runVerifyPayment(paymentId, fd);
}
export async function rejectPayment(fd: FormData) {
  const id = text(fd, "paymentId"); const path = paymentActionBack(text(fd, "back"), id);
  await run(path, "Payment rejected.", async () => {
    const a = await requirePermission("payments.verify"); await adminRejectPayment(actor(a), id, text(fd, "reason"), payRepo);
    const regId = await registrationIdForPayment(id); if (regId) await notify("payment_rejected", regId, { reason: text(fd, "reason") });
  });
}
export async function refundPayment(fd: FormData) {
  const id = text(fd, "paymentId"); const path = paymentActionBack(text(fd, "back"), id);
  await run(path, "Refund recorded.", async () => {
    const a = await requirePermission("payments.refund");
    const amount = Number(text(fd, "amount")); if (!(amount > 0)) throw new Error("invalid_amount");
    await adminRecordRefund(actor(a), id, amount, text(fd, "reason").trim() || "Refund", payRepo);
  });
}
export async function adjustVerifiedPaymentAmount(fd: FormData) {
  const id = text(fd, "paymentId"); const path = paymentActionBack(text(fd, "back"), id);
  await run(path, "Payment amount updated.", async () => {
    const a = await requirePermission("payments.verify");
    const parsedAmount = paymentAmountSchema.safeParse(text(fd, "amount"));
    if (!parsedAmount.success) throw new Error("invalid_amount");
    const reason = text(fd, "reason").trim();
    if (reason.length < 3 || reason.length > 500) throw new Error("reason_required");
    await adminAdjustVerifiedPaymentAmount(actor(a), id, parsedAmount.data, reason, payRepo);
  });
}
/** Short-lived (60 s) signed link; permission-checked and audited each time. */
export async function openProof(proofId: string): Promise<string | null> {
  const a = await requirePermission("payments.read");
  const url = await proofSignedUrl(proofId);
  if (url) await audit(a.adminId, "payment.proof_viewed", "payment_proof", proofId);
  return url;
}

// ---------- settings ----------
export async function saveEditionSettings(id: string, code: string, fd: FormData) {
  const path = `/admin/settings/event?edition=${encodeURIComponent(code)}`;
  await run(path, "Event settings saved.", async () => {
    const a = await requirePermission("events.manage");
    const p = editionSettingsSchema.safeParse(Object.fromEntries(fd));
    if (!p.success) throw new Error("invalid_input");
    const { data: before, error: readError } = await db().from("event_editions").select("*").eq("id", id).eq("code", code).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!before) throw new Error("edition_not_found");
    const patch = { ...p.data, whatsapp_group_url: p.data.whatsapp_group_url || null, registration_deadline: istToIso(p.data.registration_deadline), starts_at: istToIso(p.data.starts_at) };
    const { data: updated, error } = await db().from("event_editions").update(patch).eq("id", id).eq("code", code).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("edition_not_found");
    await audit(a.adminId, "edition.updated", "edition", id, before, patch);
  });
}
export async function savePaymentSettings(fd: FormData) {
  const editionId = text(fd, "editionId"); const method = text(fd, "method"); const path = `/admin/settings/payments?edition=${text(fd, "code")}`;
  await run(path, `${method} settings saved.`, async () => {
    const a = await requirePermission("payments.configure");
    const p = paymentSettingsSchema.safeParse(Object.fromEntries(fd));
    if (!p.success) throw new Error("invalid_input");
    const d = p.data;
    const { data: cur } = await db().from("payment_settings").select("*").eq("edition_id", editionId).eq("method_code", method).maybeSingle();
    const config = Object.fromEntries(Object.entries({ upi_id: d.upi_id, payee_name: d.payee_name, instructions: d.instructions, account_name: d.account_name, account_number: d.account_number, ifsc: d.ifsc, bank_name: d.bank_name, branch: d.branch }).filter(([, v]) => v));
    const discounts = d.discount_label && d.discount_type && d.discount_value ? [{ label: d.discount_label, type: d.discount_type, value: d.discount_value, ...(d.discount_until ? { valid_until: istToIso(d.discount_until) } : {}) }] : [];
    if (d.enabled && method.startsWith("upi") && !config.upi_id) throw new Error("invalid_input");
    const row = { edition_id: editionId, method_code: method, enabled: d.enabled, fee_amount: d.fee_amount, currency: d.currency, deadline: istToIso(d.deadline), verification_mode: d.verification_mode, config, discounts, version: (cur?.version ?? 0) + 1, updated_at: new Date().toISOString() };
    const { error } = await db().from("payment_settings").upsert(row, { onConflict: "edition_id,method_code" });
    if (error) throw new Error(error.message);
    await audit(a.adminId, "payment_settings.updated", "payment_settings", `${editionId}:${method}`, cur, row);
  });
}

// ---------- admin users (super admin only) ----------
export async function createAdminUser(fd: FormData) {
  await run("/admin/admins", "Administrator created. Share the temporary password securely.", async () => {
    const a = await requirePermission("admins.manage");
    const p = adminUserSchema.safeParse(Object.fromEntries(fd));
    if (!p.success) throw new Error("invalid_input");
    const { data, error } = await db().auth.admin.createUser({ email: p.data.email, password: p.data.password, email_confirm: true });
    if (error) {
      const code = error.code?.toLowerCase();
      const message = error.message.toLowerCase();
      if (code === "email_exists" || code === "user_already_exists" || /already (registered|exists)/.test(message)) {
        throw new Error("admin_email_exists");
      }
      if (code === "weak_password" || message.includes("password")) throw new Error("admin_password_rejected");
      throw new Error("admin_auth_create_failed");
    }
    if (!data.user) throw new Error("admin_auth_create_failed");
    const { error: e2 } = await db().from("admin_users").insert({ auth_user_id: data.user.id, role_code: p.data.role, display_name: p.data.display_name });
    if (e2) {
      const { error: cleanupError } = await db().auth.admin.deleteUser(data.user.id);
      if (cleanupError) throw new Error("admin_profile_cleanup_failed");
      if (e2.code === "23505") throw new Error("admin_email_exists");
      throw new Error("admin_profile_create_failed");
    }
    try {
      await audit(a.adminId, "admin.created", "admin_user", data.user.id, null, { email: p.data.email, role: p.data.role });
    } catch {
      throw new Error("admin_created_audit_failed");
    }
  });
}
export async function updateAdminUser(fd: FormData) {
  await run("/admin/admins", "Administrator updated.", async () => {
    const a = await requirePermission("admins.manage");
    const id = text(fd, "id"); const role = text(fd, "role"); const active = text(fd, "active") === "on";
    if (!["super_admin", "registration_admin", "finance_admin"].includes(role)) throw new Error("invalid_input");
    const { data: all } = await db().from("admin_users").select("id,role_code,active");
    const others = (all ?? []).filter((u: { id: string; role_code: string; active: boolean }) => u.id !== id && u.role_code === "super_admin" && u.active);
    if (others.length === 0 && (role !== "super_admin" || !active)) throw new Error("invalid_state"); // never lock everyone out
    const { data: before } = await db().from("admin_users").select("role_code,active").eq("id", id).maybeSingle();
    const { error } = await db().from("admin_users").update({ role_code: role, active }).eq("id", id);
    if (error) throw new Error(error.message);
    await audit(a.adminId, "admin.updated", "admin_user", id, before, { role, active });
  });
}
