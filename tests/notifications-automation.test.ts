import { describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

import { scheduledKeysForDate, localDateKey } from "@/modules/notifications/scheduler";
import { generateRegistrationTicketImage } from "@/modules/notifications/registration-ticket-image";
import { sendWhatsAppTemplate, whatsappConfigured } from "@/modules/notifications/whatsapp";

const env = {
  WHATSAPP_ACCESS_TOKEN: "test-token",
  WHATSAPP_PHONE_NUMBER_ID: "123456789",
  WHATSAPP_GRAPH_API_VERSION: "v21.0",
};

describe("WhatsApp Cloud API sender", () => {
  const message = {
    to: "+919876543210",
    templateName: "registration_ack",
    language: "en",
    text: "Thanks for registering.",
  };

  it("requires complete server configuration", async () => {
    expect(whatsappConfigured({})).toBe(false);
    expect(await sendWhatsAppTemplate(message, {})).toEqual({ ok: false, error: "whatsapp_not_configured" });
  });

  it("sends a template message with the configured version and body parameter", async () => {
    let request: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      request = { url: String(url), init: init ?? {} };
      return Response.json({ messages: [{ id: "wamid.test" }] });
    }) as typeof fetch;

    expect(await sendWhatsAppTemplate(message, env, fetchImpl)).toEqual({ ok: true, messageId: "wamid.test" });
    expect(request?.url).toBe("https://graph.facebook.com/v21.0/123456789/messages");
    expect((request?.init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(JSON.parse(request?.init.body as string)).toMatchObject({
      messaging_product: "whatsapp",
      to: "919876543210",
      type: "template",
      template: {
        name: "registration_ack",
        language: { code: "en" },
        components: [{ type: "body", parameters: [{ type: "text", text: message.text }] }],
      },
    });
  });

  it("rejects malformed recipients before making a provider request", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return Response.json({});
    }) as typeof fetch;
    expect(await sendWhatsAppTemplate({ ...message, to: "not a phone" }, env, fetchImpl))
      .toEqual({ ok: false, error: "invalid_whatsapp_recipient" });
    expect(called).toBe(false);
  });

  it("uploads a registration ticket image and attaches its media id to the template", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return calls.length === 1
        ? Response.json({ id: "media-123" })
        : Response.json({ messages: [{ id: "wamid.ticket" }] });
    }) as typeof fetch;
    expect(await sendWhatsAppTemplate({ ...message, image: new Uint8Array([1, 2, 3]) }, env, fetchImpl))
      .toEqual({ ok: true, messageId: "wamid.ticket" });
    expect(calls.map((call) => call.url)).toEqual([
      "https://graph.facebook.com/v21.0/123456789/media",
      "https://graph.facebook.com/v21.0/123456789/messages",
    ]);
    expect(calls[0].init.body).toBeInstanceOf(FormData);
    expect(JSON.parse(calls[1].init.body as string).template.components).toEqual([
      { type: "header", parameters: [{ type: "image", image: { id: "media-123" } }] },
      { type: "body", parameters: [{ type: "text", text: message.text }] },
    ]);
  });
});

describe("registration ticket artwork", () => {
  it("renders portrait passes on the supplied poster with the participant QR", async () => {
    const qrPng = await QRCode.toBuffer("signed-check-in-token", { width: 208, margin: 1 });
    const ticket = {
      name: "Hashim PM",
      reference: "INF3-ABC234",
      eventTitle: "Influencia – Edition 3",
      eventDate: "19 December 2026, 9:00 am",
      venue: "Hotel Tiara, Calicut",
      qrPng,
    };
    const [acknowledgement, confirmed] = await Promise.all([
      generateRegistrationTicketImage({ ...ticket, confirmed: false }),
      generateRegistrationTicketImage({ ...ticket, confirmed: true }),
    ]);
    expect(confirmed).not.toEqual(acknowledgement);
    for (const image of [acknowledgement, confirmed]) {
      expect(await sharp(image).metadata()).toMatchObject({ format: "png", width: 1063, height: 1417 });
    }
  }, 15_000);
});

describe("scheduled notification dates", () => {
  const settings = { reminderDaysBefore: 1, eventDayEnabled: true, postEventDaysAfter: 1 };

  it("uses India-local event dates across UTC midnight boundaries", () => {
    const startsAt = "2026-12-19T02:00:00.000Z";
    expect(localDateKey(new Date(startsAt))).toBe("2026-12-19");
    expect(scheduledKeysForDate(startsAt, "2026-12-18", settings)).toEqual(["event_reminder"]);
    expect(scheduledKeysForDate(startsAt, "2026-12-19", settings)).toEqual(["event_day"]);
    expect(scheduledKeysForDate(startsAt, "2026-12-20", settings)).toEqual(["post_event_thanks"]);
  });
});
