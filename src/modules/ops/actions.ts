"use server";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdmin, requirePermission } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { rateLimitShared } from "@/lib/rate-limit";
import { audit, run, text } from "@/modules/admin/helpers";
import { checkIn, checkInByToken, tokenFor, type CheckInOutcome } from "@/modules/attendance/service";
import { eligibleWithoutCertificate, getTemplate, issueCertificate } from "@/modules/certificates/service";
import { notify } from "@/modules/notifications/service";
import { generateRegistrationTicketImage } from "@/modules/notifications/registration-ticket-image";
import { certificateTemplateSchema, bulkSchema, customNotificationTemplateSchema, notificationAutomationSchema, notificationTemplateSchema } from "./schemas";
import { authenticateRegistrant, type StatusRecord } from "@/modules/registration/service";
import { supabaseRegistrationRepository } from "@/modules/registration/repository";
import { certificateForRegistration, renderCertificates } from "@/modules/certificates/service";
import QRCode from "qrcode";
import { supabasePaymentRepository } from "@/modules/payments/repository";
import { ticketIsApproved } from "@/modules/registration/ticket-eligibility";
import { isCustomNotificationKey, isNotificationKey, TEMPLATE_KEYS, type NotificationKey, type TemplateKey } from "@/modules/notifications/templates";

const db = () => createAdminClient();
const fail = (m = "invalid_input"): never => { throw new Error(m); };

// ---------- attendance ----------
export async function scanCheckIn(editionCode: string, token: string): Promise<CheckInOutcome> {
  const a = await getAdmin();
  if (!a || !can(a.role, "attendance.manage")) return { ok: false, error: "unavailable" };
  if (!(await rateLimitShared(`scan:${a.adminId}`, 120, 60_000))) return { ok: false, error: "unavailable" };
  const { data: ed } = await db().from("event_editions").select("id").eq("code", editionCode).maybeSingle();
  if (!ed) return { ok: false, error: "not_found" };
  const r = await checkInByToken(token, ed.id, a.adminId);
  if (r.ok && r.result === "checked_in") await audit(a.adminId, "attendance.checked_in", "registration", r.reference, null, { method: "qr" });
  return r;
}

export async function manualCheckIn(fd: FormData) {
  const id = text(fd, "id"); const path = text(fd, "back") || "/admin/attendance";
  await run(path, "Checked in.", async () => {
    const a = await requirePermission("attendance.manage");
    const r = await checkIn(id, "manual", a.adminId);
    if (!r.ok) fail(r.error === "not_confirmed" ? "invalid_state" : "unavailable");
    if (r.ok && r.result === "already_checked_in") fail("already_checked_in");
    await audit(a.adminId, "attendance.checked_in", "registration", id, null, { method: "manual" });
  });
}

export async function undoCheckIn(fd: FormData) {
  const id = text(fd, "id"); const path = text(fd, "back") || "/admin/attendance";
  await run(path, "Check-in removed (logged).", async () => {
    const a = await requirePermission("attendance.manage");
    const { error } = await db().rpc("undo_check_in", { p_registration: id, p_actor: a.adminId, p_note: text(fd, "note") });
    if (error) fail(error.message.includes("reason_required") ? "reason_required" : "invalid_state");
  });
}

// ---------- certificates ----------
export async function saveCertificateTemplate(fd: FormData) {
  const editionId = text(fd, "editionId"); const code = text(fd, "code"); const path = `/admin/certificates?edition=${code}`;
  await run(path, "Certificate template saved.", async () => {
    const a = await requirePermission("certificates.manage");
    const p = certificateTemplateSchema.safeParse(Object.fromEntries(fd)); if (!p.success) fail();
    const config = Object.fromEntries(Object.entries(p.data!).filter(([, v]) => v));
    const cur = await getTemplate(editionId);
    const { error } = cur ? await db().from("certificate_templates").update({ config }).eq("id", cur.id)
      : await db().from("certificate_templates").insert({ edition_id: editionId, name: "Default", config });
    if (error) fail(error.message);
    await audit(a.adminId, "certificate_template.saved", "edition", editionId, cur?.config ?? null, config);
  });
}

export async function issueAllCertificates(fd: FormData) {
  const editionId = text(fd, "editionId"); const code = text(fd, "code"); const path = `/admin/certificates?edition=${code}`;
  await run(path, "Certificates issued.", async () => {
    const a = await requirePermission("certificates.manage");
    const { eligible } = await eligibleWithoutCertificate(editionId);
    const tpl = await getTemplate(editionId); let n = 0;
    for (const r of eligible) { await issueCertificate(r.id, tpl?.id ?? null, a.adminId); n++; }
    await audit(a.adminId, "certificate.bulk_issued", "edition", editionId, null, { count: n });
  });
}

export async function revokeCertificateAction(fd: FormData) {
  const path = text(fd, "back");
  await run(path, "Certificate revoked.", async () => {
    const a = await requirePermission("certificates.manage");
    const { error } = await db().rpc("revoke_certificate", { p_code: text(fd, "code"), p_actor: a.adminId, p_reason: text(fd, "reason") });
    if (error) fail(error.message.includes("reason_required") ? "reason_required" : "invalid_state");
  });
}

// ---------- notifications ----------
export async function saveNotificationTemplate(fd: FormData) {
  await run("/admin/notifications", "Template saved.", async () => {
    const a = await requirePermission("settings.manage");
    const p = notificationTemplateSchema.safeParse(Object.fromEntries(fd)); if (!p.success) fail();
    const { error } = await db().from("notification_templates").upsert({ key: p.data!.key, subject: p.data!.subject, body: p.data!.body, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) fail(error.message);
    await audit(a.adminId, "notification_template.saved", "notification_template", p.data!.key);
  });
}
export async function resetNotificationTemplate(fd: FormData) {
  await run("/admin/notifications", "Template reset to default.", async () => {
    const a = await requirePermission("settings.manage");
    const parsed = notificationTemplateSchema.shape.key.safeParse(text(fd, "key"));
    if (!parsed.success) fail("invalid_input");
    const key = parsed.data ?? fail("invalid_input");
    const { error } = await db().from("notification_templates").delete().eq("key", key);
    if (error) fail(error.message);
    await audit(a.adminId, "notification_template.reset", "notification_template", key);
  });
}

export async function saveCustomNotificationTemplate(fd: FormData) {
  await run("/admin/notifications", "Custom notification template saved.", async () => {
    const a = await requirePermission("settings.manage");
    const p = customNotificationTemplateSchema.safeParse(Object.fromEntries(fd));
    if (!p.success) fail("invalid_input");
    const d = p.data!;
    const values = {
      label: d.label,
      subject: d.subject,
      body: d.body,
      whatsapp_template_name: d.whatsapp_template_name || null,
      updated_at: new Date().toISOString(),
    };

    if (d.key) {
      const { data: before, error: readError } = await db().from("notification_templates").select("*").eq("key", d.key).maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!before || !isCustomNotificationKey(before.key) || !before.label) fail();
      const { data: updated, error } = await db().from("notification_templates")
        .update(values).eq("key", d.key).not("label", "is", null).select("key").maybeSingle();
      if (error) fail(error.code === "23505" ? "duplicate_key" : error.message);
      if (!updated) fail();
      await audit(a.adminId, "notification_template.updated", "notification_template", d.key, before, values);
      return;
    }

    const key = `custom_${randomUUID().replace(/-/g, "")}`;
    const { error } = await db().from("notification_templates").insert({ key, ...values });
    if (error) fail(error.code === "23505" ? "duplicate_key" : error.message);
    await audit(a.adminId, "notification_template.created", "notification_template", key, null, values);
  });
}

export async function saveNotificationAutomation(fd: FormData) {
  await run("/admin/notifications", "Automatic notification settings saved.", async () => {
    const a = await requirePermission("settings.manage");
    const p = notificationAutomationSchema.safeParse(Object.fromEntries(fd));
    if (!p.success) fail("invalid_input");
    const d = p.data!;
    const whatsappTemplates = Object.fromEntries(TEMPLATE_KEYS.map((key) => [
      key,
      d[`template_${key}` as `template_${TemplateKey}`],
    ])) as Record<TemplateKey, string>;
    const value = {
      scheduledEnabled: d.scheduled_enabled,
      reminderDaysBefore: d.reminder_days_before,
      eventDayEnabled: d.event_day_enabled,
      postEventDaysAfter: d.post_event_days_after,
      templateLanguage: d.template_language,
      whatsappTemplates,
    };
    const { error } = await db().from("site_settings").upsert(
      { key: "notification_automation", value, is_public: false },
      { onConflict: "key" },
    );
    if (error) fail(error.message);
    await audit(a.adminId, "notification_automation.saved", "site_setting", "notification_automation");
  });
}

/** Bulk email and WhatsApp (for opted-in recipients) to every CONFIRMED participant of an edition. */
export async function sendBulk(fd: FormData) {
  const code = text(fd, "code"); const path = `/admin/notifications?edition=${code}`;
  await run(path, "Bulk send finished — see the log below.", async () => {
    const a = await requirePermission("participants.write");
    const p = bulkSchema.safeParse(Object.fromEntries(fd)); if (!p.success) fail();
    const { data: ed } = await db().from("event_editions").select("id").eq("code", code).single();
    const { data: regs } = await db().from("registrations").select("id").eq("edition_id", ed!.id).eq("status", "confirmed").limit(1000);
    let sent = 0, failed = 0;
    for (const r of regs ?? []) { const res = await notify(p.data!.key, r.id); if (res.ok) sent++; else failed++; }
    await audit(a.adminId, "notification.bulk_sent", "edition", ed!.id, null, { key: p.data!.key, sent, failed });
  });
}
export async function resendNotification(fd: FormData) {
  const id = text(fd, "id"); const key = text(fd, "key"); const path = `/admin/participants/${id}`;
  await run(path, "Notifications sent.", async () => {
    const a = await requirePermission("participants.write");
    const notificationKey: NotificationKey = isNotificationKey(key) ? key : fail();
    const r = await notify(notificationKey, id, { reason: text(fd, "reason") });
    if (!r.ok) fail(r.error === "email_not_configured" || r.error === "whatsapp_not_configured" ? r.error : "unavailable");
    await audit(a.adminId, "notification.sent", "registration", id, null, { key });
  });
}

// ---------- participant-facing (authenticated with reference + contact, like the status page) ----------
async function client(scope: string, limit: number) {
  const h = await headers(); const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  return rateLimitShared(`${scope}:${ip}`, limit, 10 * 60_000);
}
export interface Ticket { imageDataUrl: string; certificate: boolean }
async function ticketApproved(r: Awaited<ReturnType<typeof authenticateRegistrant>>): Promise<boolean> {
  if (!r || r.status !== "confirmed") return false;
  if (r.paymentStatus === "verified") return true;
  if (r.scholarshipAmount <= 0) return false;
  const methods = await supabasePaymentRepository.listMethods(r.editionId);
  return ticketIsApproved(r, methods);
}
async function confirmedTicketImage(r: StatusRecord): Promise<Buffer> {
  const qrPng = await QRCode.toBuffer(tokenFor(r.registrationId, r.editionId), {
    margin: 1, width: 208, errorCorrectionLevel: "H",
  });
  const eventDate = r.eventDate ? new Date(r.eventDate).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "long", timeStyle: "short",
  }) : "To be announced";
  const venue = [r.venueName, r.venueCity].filter(Boolean).join(", ") || "To be announced";
  return generateRegistrationTicketImage({
    name: r.fullName, reference: r.reference, eventTitle: r.editionTitle, eventDate, venue, qrPng, confirmed: true,
  });
}
export async function getMyTicket(reference: string, contact: string): Promise<Ticket | null> {
  if (!(await client("ticket", 30))) {
    console.warn("[ticket] unavailable: rate_limited");
    return null;
  }
  let stage = "authentication";
  try {
    const r = await authenticateRegistrant({ reference, contact }, supabaseRegistrationRepository);
    if (!r) {
      console.warn("[ticket] unavailable: registrant_not_authenticated");
      return null;
    }
    stage = "eligibility";
    if (!(await ticketApproved(r))) {
      console.warn("[ticket] unavailable: ticket_not_approved");
      return null;
    }
    stage = "rendering";
    const image = await confirmedTicketImage(r);
    let certificate = false;
    try {
      stage = "certificate_lookup";
      certificate = !!(await certificateForRegistration(r.registrationId));
    } catch (error) {
      console.error("[ticket] certificate lookup failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    return {
      imageDataUrl: `data:image/png;base64,${image.toString("base64")}`,
      certificate,
    };
  } catch (error) {
    console.error("[ticket] request failed", {
      stage,
      errorCode: error instanceof Error && error.message === "qr_secret_missing" ? "qr_secret_missing" : "unexpected_error",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}
export async function downloadMyTicket(reference: string, contact: string): Promise<{ filename: string; base64: string } | null> {
  if (!(await client("ticket-dl", 10))) return null;
  try {
    const r = await authenticateRegistrant({ reference, contact }, supabaseRegistrationRepository);
    if (!r || !(await ticketApproved(r))) return null;
    const image = await confirmedTicketImage(r);
    return { filename: `influencia-ticket-${r.reference}.png`, base64: image.toString("base64") };
  } catch { return null; }
}
export async function downloadMyCertificate(reference: string, contact: string): Promise<{ filename: string; base64: string } | null> {
  if (!(await client("cert-dl", 10))) return null;
  try {
    const r = await authenticateRegistrant({ reference, contact }, supabaseRegistrationRepository);
    if (!r) return null;
    const code = await certificateForRegistration(r.registrationId); if (!code) return null;
    const out = await renderCertificates([code]); if (!out) return null;
    return { filename: `certificate-${r.reference}.pdf`, base64: Buffer.from(out.pdf).toString("base64") };
  } catch { return null; }
}
