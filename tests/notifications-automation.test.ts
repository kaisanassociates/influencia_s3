import { describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

import { scheduledKeysForDate, localDateKey } from "@/modules/notifications/scheduler";
import { generateRegistrationTicketImage } from "@/modules/notifications/registration-ticket-image";
import { ticketArtworkBackground } from "@/modules/registration/ticket-artwork";
import { ticketTextPaths } from "@/modules/registration/ticket-font";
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
  it("uses bundled Outfit glyph outlines instead of server-installed fonts", async () => {
    const paths = await ticketTextPaths("AB", {
      centerX: 150, baseline: 60, fontSize: 40, fontWeight: 700, maxWidth: 100,
    });
    const glyphs = [...paths.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
    expect(glyphs).toHaveLength(2);
    expect(glyphs[0]).not.toBe(glyphs[1]);
  });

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
    const { data: qrArea, info } = await sharp(confirmed)
      .extract({ left: 453, top: 921, width: 156, height: 156 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let darkPixels = 0;
    for (let i = 0; i < qrArea.length; i += info.channels) {
      if (qrArea[i] < 80 && qrArea[i + 1] < 80 && qrArea[i + 2] < 80) darkPixels++;
    }
    expect(darkPixels).toBeGreaterThan(0);
    const { data: participantArea, info: participantInfo } = await sharp(confirmed)
      .extract({ left: 300, top: 1070, width: 463, height: 85 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let participantTextPixels = 0;
    for (let i = 0; i < participantArea.length; i += participantInfo.channels) {
      if (participantArea[i] > 200 && participantArea[i + 1] > 100 && participantArea[i + 2] < 100) participantTextPixels++;
    }
    expect(participantTextPixels).toBeGreaterThan(0);
  }, 15_000);

  it("moves the printed workshop text, date, and delegate label upward", async () => {
    const { data, info } = await sharp(await ticketArtworkBackground()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const countPixels = (left: number, top: number, width: number, height: number, predicate: (r: number, g: number, b: number) => boolean) => {
      let count = 0;
      for (let y = top; y < top + height; y++) {
        for (let x = left; x < left + width; x++) {
          const index = (y * info.width + x) * info.channels;
          if (predicate(data[index], data[index + 1], data[index + 2])) count++;
        }
      }
      return count;
    };
    const whiteText = (r: number, g: number, b: number) => r > 215 && g > 180 && b > 160;
    const redText = (r: number, g: number, b: number) => r > 100 && r < 230 && g < 80 && b < 90;

    expect(countPixels(230, 720, 580, 110, whiteText)).toBeGreaterThan(100);
    expect(countPixels(230, 830, 580, 30, whiteText)).toBe(0);
    expect(countPixels(295, 875, 472, 45, whiteText)).toBeGreaterThan(100);
    expect(countPixels(295, 920, 472, 26, whiteText)).toBe(0);
    expect(countPixels(150, 1220, 763, 95, redText)).toBeGreaterThan(1000);
    expect(countPixels(150, 1315, 763, 20, redText)).toBe(0);
  });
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
