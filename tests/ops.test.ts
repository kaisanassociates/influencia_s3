import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import QRCode from "qrcode";
import { signCheckInToken, verifyCheckInToken } from "@/modules/attendance/token";
import { canRenderName, generateCertificatesPdf, pdfSafe } from "@/modules/certificates/pdf";
import { generateETicketPdf } from "@/modules/registration/ticket-pdf";
import { DEFAULTS, isCustomNotificationKey, isNotificationKey, TEMPLATE_KEYS, escapeHtml, renderTemplate, textToHtml } from "@/modules/notifications/templates";
import { emailConfigured, sendEmail } from "@/modules/notifications/email";
import { bulkSchema, certificateTemplateSchema, customNotificationTemplateSchema, notificationAutomationSchema, notificationTemplateSchema } from "@/modules/ops/schemas";

const SECRET = "x".repeat(40);
const R = "3f2a9c1e-5b7d-4e8a-9c3f-1a2b3c4d5e6f", E = "a1b2c3d4-0000-4000-8000-000000000001";

describe("check-in token", () => {
  it("round-trips and carries no personal data", () => {
    const t = signCheckInToken(R, E, SECRET);
    expect(verifyCheckInToken(t, SECRET)).toEqual({ registrationId: R, editionId: E });
    expect(t).not.toMatch(/@|\+91/);
  });
  it("rejects tampering, wrong secret, wrong format and junk", () => {
    const t = signCheckInToken(R, E, SECRET);
    const [v, p, s] = t.split(".");
    expect(verifyCheckInToken(`${v}.${p}.${s.slice(0, -1)}A`, SECRET)).toBeNull();
    expect(verifyCheckInToken(t, "y".repeat(40))).toBeNull();
    const otherId = "3f2a9c1e-5b7d-4e8a-9c3f-1a2b3c4d5e70";
    expect(verifyCheckInToken(`v1.${Buffer.from(`${otherId}:${E}`).toString("base64url")}.${s}`, SECRET)).toBeNull(); // payload swapped, old signature kept
    for (const j of ["", "abc", "v2.a.b", "v1..", " ", "v1.a.b.c", "x".repeat(500)]) expect(verifyCheckInToken(j, SECRET)).toBeNull();
    expect(verifyCheckInToken(` ${t}\n`, SECRET)).not.toBeNull(); // scanners append newlines
  });
  it("tokens differ per registration", () => { expect(signCheckInToken(R, E, SECRET)).not.toBe(signCheckInToken("3f2a9c1e-5b7d-4e8a-9c3f-1a2b3c4d5e70", E, SECRET)); });
});

describe("certificate PDF", () => {
  const base = { eventTitle: "Influencia – Edition 3", eventDate: "19 December 2026", venue: "Hotel Tiara, Calicut", organizer: "Dr. Rashid Gazzali / Influencia Team", verifyUrl: "https://example.test/certificates/verify/CERT-AAAA-BBBB-CCCC-DDDD" };
  it("generates one valid page per certificate with a PDF header", async () => {
    const bytes = await generateCertificatesPdf([{ ...base, name: "Test Person", code: "CERT-AAAA-BBBB-CCCC-DDDD" }, { ...base, name: "Another Person", code: "CERT-EEEE-FFFF-GGGG-HHHH" }]);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });
  it("never throws on unprintable or very long names", async () => {
    const bytes = await generateCertificatesPdf([{ ...base, name: "മലയാളം Name ✓", code: "CERT-AAAA-BBBB-CCCC-DDDD" }, { ...base, name: "A".repeat(200), code: "CERT-EEEE-FFFF-GGGG-HHHH" }]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });
  it("renders a certificate with configurable colors, layout, fonts, and artwork", async () => {
    const qr = Buffer.from((await QRCode.toDataURL("image-sample")).split(",")[1], "base64");
    const bytes = await generateCertificatesPdf([{
      ...base,
      name: "Configured Person",
      code: "CERT-AAAA-BBBB-CCCC-DDDD",
      logoPng: qr,
      backgroundPng: qr,
      design: {
        backgroundColor: "#ffffff",
        primaryColor: "#224466",
        accentColor: "#cc9933",
        textColor: "#111111",
        fontStyle: "modern",
        layout: "modern",
        fontScale: 110,
      },
    }]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it("transliterates accents and flags lossy names", async () => {
    const pdf = await PDFDocument.create(); const f = await pdf.embedFont(StandardFonts.TimesRoman);
    expect(pdfSafe(f, "José").text).toBe("José"); expect(pdfSafe(f, "മലയാളം").lossy).toBe(true);
    expect(canRenderName("José Müller")).toBe(true); expect(canRenderName("മലയാളം")).toBe(false);
  });
});

describe("event e-ticket PDF", () => {
  it("includes a scannable QR and produces a single-page ticket", async () => {
    const qr = Buffer.from((await QRCode.toDataURL("check-in-token")).split(",")[1], "base64");
    const bytes = await generateETicketPdf({
      name: "Test Person", reference: "INF3-ABC234", eventTitle: "Influencia Edition 3",
      eventDate: "19 December 2026, 9:00 am", venue: "Hotel Tiara, Calicut", qrPng: qr,
    });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth() / pdf.getPage(0).getHeight()).toBeCloseTo(1063 / 1417);
  });
});

describe("notification templates", () => {
  it("substitutes variables; unknown variables render empty; no code is evaluated", () => {
    const r = renderTemplate({ subject: "Hi {{name}} {{nope}}", body: "Ref {{reference}}\n{{ name }} {{constructor}}" }, { name: "Ann", reference: "INF3-ABC234" });
    expect(r.subject).toBe("Hi Ann"); expect(r.text).toBe("Ref INF3-ABC234\nAnn");
  });
  it("subjects are single-line even if a value contains newlines (header-injection safe)", () => {
    expect(renderTemplate({ subject: "Hello {{name}}", body: "x" }, { name: "A\r\nBcc: evil@x.com" }).subject).not.toMatch(/[\r\n]/);
  });
  it("every template renders with sample data and never leaves placeholders", () => {
    const v = { name: "Ann", reference: "R", event_title: "E", event_date: "D", venue: "V", status_url: "https://x", group_link: "g", reason: "why" };
    for (const k of TEMPLATE_KEYS) { const r = renderTemplate(DEFAULTS[k], v); expect(r.text).not.toContain("{{"); expect(r.subject.length).toBeGreaterThan(3); }
  });
  it("approval template carries the group link variable; the others never do", () => {
    expect(DEFAULTS.registration_approved.body).toContain("{{group_link}}");
    for (const k of TEMPLATE_KEYS.filter((k) => k !== "registration_approved")) expect(DEFAULTS[k].body).not.toContain("{{group_link}}");
  });
  it("HTML version escapes everything", () => {
    expect(escapeHtml(`<b>"x"&'y'</b>`)).toBe("&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/b&gt;");
    const h = textToHtml("<script>alert(1)</script>\n\nSee https://example.com/a?b=1&c=2");
    expect(h).not.toContain("<script>"); expect(h).toContain('<a href="https://example.com/a?b=1&amp;c=2">');
  });
});

describe("email provider", () => {
  const env = {
    GOOGLE_CLIENT_ID: "client-id",
    GOOGLE_CLIENT_SECRET: "client-secret",
    GOOGLE_REFRESH_TOKEN: "refresh-token",
    EMAIL_FROM: "Influencia <no-reply@example.test>",
  };
  const msg = { to: "a@b.co", subject: "s", text: "t", html: "<p>t</p>" };
  it("is a safe no-op when unconfigured", async () => { expect(emailConfigured({})).toBe(false); expect(await sendEmail(msg, {})).toEqual({ ok: false, error: "email_not_configured" }); });
  it("refreshes OAuth credentials and sends a Gmail API message", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return calls.length === 1
        ? Response.json({ access_token: "access-token" })
        : Response.json({ id: "gmail-message" });
    }) as typeof fetch;
    expect(await sendEmail({ ...msg, subject: "Hello – there" }, env, fetchImpl)).toEqual({ ok: true });
    expect(calls.map((call) => call.url)).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    ]);
    expect(new URLSearchParams(calls[0].init.body as string).get("refresh_token")).toBe("refresh-token");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer access-token");
    const raw = JSON.parse(calls[1].init.body as string).raw as string;
    const mime = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    expect(mime).toContain("To: a@b.co");
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain(Buffer.from(msg.text).toString("base64"));
    expect(mime).toContain(Buffer.from(msg.html).toString("base64"));
  });
  it("reports OAuth/Gmail and network failures without throwing", async () => {
    expect(await sendEmail(msg, env, (async () => new Response("{}", { status: 400 })) as typeof fetch))
      .toEqual({ ok: false, error: "google_oauth_400" });
    const gmailFailure = (async (_url: string | URL | Request) =>
      _url.toString().includes("oauth2.googleapis.com")
        ? Response.json({ access_token: "access-token" })
        : new Response("{}", { status: 403 })) as typeof fetch;
    expect(await sendEmail(msg, env, gmailFailure)).toEqual({ ok: false, error: "gmail_provider_403" });
    expect(await sendEmail(msg, env, (async () => { throw new Error("x"); }) as typeof fetch))
      .toEqual({ ok: false, error: "google_mail_network" });
    expect(await sendEmail({ ...msg, to: "not-an-email" }, env)).toEqual({ ok: false, error: "invalid_recipient" });
  });
});

describe("ops schemas", () => {
  it("accepts unchecked schedule options as false and validates enabled checkboxes", () => {
    const form = {
      reminder_days_before: "1",
      post_event_days_after: "1",
      template_language: "en",
      template_registration_ack: "registration_ack",
      template_payment_ack: "payment_ack",
      template_payment_rejected: "payment_rejected",
      template_registration_approved: "registration_approved",
      template_registration_rejected: "registration_rejected",
      template_event_reminder: "event_reminder",
      template_event_day: "event_day",
      template_post_event_thanks: "post_event_thanks",
    };
    expect(notificationAutomationSchema.parse(form)).toMatchObject({
      scheduled_enabled: false,
      event_day_enabled: false,
    });
    expect(notificationAutomationSchema.parse({ ...form, scheduled_enabled: "on", event_day_enabled: "on" })).toMatchObject({
      scheduled_enabled: true,
      event_day_enabled: true,
    });
  });
  it("bulk send needs an explicit confirmation and a bulk-safe template", () => {
    expect(bulkSchema.safeParse({ key: "event_reminder", confirm: "on" }).success).toBe(true);
    expect(bulkSchema.safeParse({ key: "event_reminder" }).success).toBe(false);
    expect(bulkSchema.safeParse({ key: "registration_approved", confirm: "on" }).success).toBe(false);
  });
  it("certificate template: signature must be a PNG in misc/", () => {
    expect(certificateTemplateSchema.safeParse({ signature_path: "misc/3f2a9c1e-5b7d-4e8a-9c3f-1a2b3c4d5e6f.png" }).success).toBe(true);
    expect(certificateTemplateSchema.safeParse({ signature_path: "misc/x.jpg" }).success).toBe(false);
    expect(certificateTemplateSchema.safeParse({ signature_path: "../x.png" }).success).toBe(false);
    expect(certificateTemplateSchema.parse({}).font_scale).toBe(100);
    expect(certificateTemplateSchema.safeParse({ background_color: "red" }).success).toBe(false);
    expect(certificateTemplateSchema.safeParse({ font_scale: "150" }).success).toBe(false);
    expect(certificateTemplateSchema.safeParse({ layout: "unknown" }).success).toBe(false);
    expect(certificateTemplateSchema.safeParse({ logo_path: "misc/logo.webp" }).success).toBe(true);
  });
  it("notification template: needs subject and body", () => {
    expect(notificationTemplateSchema.safeParse({ key: "event_day", subject: "Hi there", body: "Long enough body text" }).success).toBe(true);
    expect(notificationTemplateSchema.safeParse({ key: "event_day", subject: "", body: "x" }).success).toBe(false);
    expect(notificationTemplateSchema.safeParse({ key: "unknown", subject: "Hi there", body: "Long enough body text" }).success).toBe(false);
  });
  it("custom notification options require a safe custom key and approved WhatsApp template name", () => {
    const option = {
      label: "Schedule update",
      subject: "Important event update",
      body: "Dear {{name}}, here is an update.",
      whatsapp_template_name: "schedule_update",
    };
    expect(customNotificationTemplateSchema.safeParse(option).success).toBe(true);
    expect(customNotificationTemplateSchema.safeParse({ ...option, whatsapp_template_name: undefined }).success).toBe(true);
    expect(customNotificationTemplateSchema.safeParse({ ...option, whatsapp_template_name: "" }).success).toBe(true);
    expect(customNotificationTemplateSchema.safeParse({ ...option, key: `custom_${"a".repeat(32)}` }).success).toBe(true);
    expect(customNotificationTemplateSchema.safeParse({ ...option, key: "registration_ack" }).success).toBe(false);
    expect(customNotificationTemplateSchema.safeParse({ ...option, whatsapp_template_name: "Schedule update" }).success).toBe(false);
    expect(isCustomNotificationKey(`custom_${"a".repeat(32)}`)).toBe(true);
    expect(isNotificationKey("registration_ack")).toBe(true);
    expect(isNotificationKey("custom_unknown")).toBe(false);
  });
});
