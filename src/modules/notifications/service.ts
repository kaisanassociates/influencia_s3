import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULTS, isCustomNotificationKey, renderTemplate, textToHtml, type NotificationKey, type Vars } from "./templates";
import { sendEmail } from "./email";
import { getNotificationAutomationSettings } from "./settings";
import { sendWhatsAppTemplate, type WhatsAppResult } from "./whatsapp";
import { generateRegistrationTicketImage } from "./registration-ticket-image";
import { tokenFor } from "@/modules/attendance/service";
import { waLink } from "@/modules/events/site-content";
import QRCode from "qrcode";

const db = () => createAdminClient();
const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");

export type DeliveryChannel = "email" | "whatsapp";
interface Ctx {
  registrationId: string;
  editionId: string;
  email: string;
  mobile: string;
  whatsapp: string | null;
  whatsappOptIn: boolean;
  status: string;
  vars: Vars;
}

async function context(registrationId: string, extra: Vars): Promise<Ctx | null> {
  const { data } = await db().from("registrations").select("id,edition_id,reference,status,details_snapshot,participants(full_name,email,mobile,whatsapp),event_editions(title,starts_at,venue_name,venue_city,whatsapp_group_url)").eq("id", registrationId).maybeSingle();
  if (!data) return null;
  const p = data.participants as unknown as { full_name: string; email: string; mobile: string; whatsapp: string | null };
  const e = data.event_editions as unknown as { title: string; starts_at: string | null; venue_name: string | null; venue_city: string | null; whatsapp_group_url: string | null };
  const details = data.details_snapshot as { whatsapp_updates?: unknown } | null;
  return {
    registrationId, editionId: data.edition_id, email: p.email, mobile: p.mobile, whatsapp: p.whatsapp,
    whatsappOptIn: details?.whatsapp_updates === true, status: data.status,
    vars: {
      name: p.full_name.toUpperCase(), reference: data.reference, event_title: e.title,
      event_date: e.starts_at ? new Date(e.starts_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }) : "the announced date",
      venue: [e.venue_name, e.venue_city].filter(Boolean).join(", ") || "the announced venue",
      status_url: `${siteUrl()}/registration-status`,
      // The WhatsApp group link is only ever released for confirmed registrations.
      group_link: data.status === "confirmed" && e.whatsapp_group_url ? e.whatsapp_group_url : "(shared with confirmed participants)",
      ...extra,
    },
  };
}

async function template(key: NotificationKey) {
  const { data, error } = await db().from("notification_templates")
    .select("subject,body,whatsapp_template_name").eq("key", key).maybeSingle();
  if (error) throw error;
  if (isCustomNotificationKey(key)) {
    if (!data) return null;
    return { subject: data.subject ?? "", body: data.body, whatsappTemplateName: data.whatsapp_template_name ?? null };
  }
  return {
    subject: data?.subject ?? DEFAULTS[key].subject,
    body: data?.body ?? DEFAULTS[key].body,
    whatsappTemplateName: null,
  };
}

export interface NotifyResult { ok: boolean; error?: string }

async function recordAttempt(registrationId: string, key: NotificationKey, channel: DeliveryChannel, result: { ok: boolean; error?: string }) {
  const { error } = await db().from("notifications").insert({
    registration_id: registrationId,
    channel,
    template_key: key,
    status: result.ok ? "sent" : "failed",
    error: result.ok ? null : result.error ?? "provider_error",
    sent_at: result.ok ? new Date().toISOString() : null,
  });
  if (error) throw error;
}

/** Sends configured channels and records each attempt. Never breaks registration, payment or approval. */
export async function notify(
  key: NotificationKey,
  registrationId: string,
  extra: Vars = {},
  channels: DeliveryChannel[] = ["email", "whatsapp"],
): Promise<NotifyResult> {
  try {
    const ctx = await context(registrationId, extra); if (!ctx) return { ok: false, error: "not_found" };
    const messageTemplate = await template(key);
    if (!messageTemplate) return { ok: false, error: "template_not_found" };
    const r = renderTemplate(messageTemplate, ctx.vars);
    const results: { ok: boolean; error?: string }[] = [];

    if (channels.includes("email")) {
      const email = await sendEmail({ to: ctx.email, subject: r.subject, text: r.text, html: textToHtml(r.text) });
      await recordAttempt(registrationId, key, "email", email);
      results.push(email);
    }

    if (!isCustomNotificationKey(key) && channels.includes("whatsapp") && ctx.whatsappOptIn) {
      const settings = await getNotificationAutomationSettings();
      let image: Buffer | undefined;
      let imageError: string | undefined;
      if (key === "registration_ack" || (key === "registration_approved" && ctx.status === "confirmed")) {
        try {
          const qrPng = await QRCode.toBuffer(tokenFor(ctx.registrationId, ctx.editionId), {
            width: 208, margin: 1, errorCorrectionLevel: "H",
          });
          image = await generateRegistrationTicketImage({
            name: ctx.vars.name ?? "",
            reference: ctx.vars.reference ?? "",
            eventTitle: ctx.vars.event_title ?? "",
            eventDate: ctx.vars.event_date ?? "To be announced",
            venue: ctx.vars.venue ?? "To be announced",
            qrPng,
            confirmed: ctx.status === "confirmed",
          });
        } catch {
          imageError = "whatsapp_ticket_image_generation";
        }
      }
      const whatsapp: WhatsAppResult = imageError
        ? { ok: false, error: imageError }
        : await sendWhatsAppTemplate({
          to: ctx.whatsapp || ctx.mobile,
          templateName: messageTemplate.whatsappTemplateName ?? settings.whatsappTemplates[key as keyof typeof settings.whatsappTemplates],
          language: settings.templateLanguage,
          text: r.text,
          image,
        });
      await recordAttempt(registrationId, key, "whatsapp", whatsapp);
      results.push(whatsapp);
    }

    const failed = results.find((result) => !result.ok);
    return failed ? { ok: false, error: failed.error } : { ok: true };
  } catch { return { ok: false, error: "unexpected" }; }
}

/** wa.me click-to-chat link carrying the rendered message (no WhatsApp API involved). */
export async function whatsappLink(key: NotificationKey, registrationId: string, extra: Vars = {}): Promise<string | null> {
  const ctx = await context(registrationId, extra); if (!ctx) return null;
  const number = (ctx.whatsapp || ctx.mobile).replace(/\D/g, ""); if (number.length < 10) return null;
  const messageTemplate = await template(key); if (!messageTemplate) return null;
  const r = renderTemplate(messageTemplate, ctx.vars);
  return waLink(number, r.text);
}

export async function logWhatsAppOpened(registrationId: string, key: NotificationKey): Promise<{ ok: boolean }> {
  const { error } = await db().from("notifications").insert({
    registration_id: registrationId, channel: "whatsapp_link", template_key: key, status: "opened",
  });
  return { ok: !error };
}
