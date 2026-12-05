import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  generateTicket: vi.fn(),
  sendEmail: vi.fn(),
  sendWhatsAppTemplate: vi.fn(),
  tokenFor: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/modules/attendance/service", () => ({ tokenFor: mocks.tokenFor }));
vi.mock("@/modules/notifications/registration-ticket-image", () => ({
  generateRegistrationTicketImage: mocks.generateTicket,
}));
vi.mock("@/modules/notifications/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/modules/notifications/settings", () => ({
  getNotificationAutomationSettings: vi.fn(async () => ({
    whatsappTemplates: { registration_ack: "registration_ack", registration_approved: "registration_approved" },
    templateLanguage: "en",
  })),
}));
vi.mock("@/modules/notifications/whatsapp", () => ({
  sendWhatsAppTemplate: mocks.sendWhatsAppTemplate,
}));
vi.mock("qrcode", () => ({
  default: { toBuffer: vi.fn(async () => new Uint8Array([1, 2, 3])) },
}));

import { notify } from "@/modules/notifications/service";
import type { NotificationKey } from "@/modules/notifications/templates";

function readQuery(data: unknown) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return query;
}

describe("registration approval WhatsApp ticket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const registration = readQuery({
      id: "registration-1",
      edition_id: "edition-1",
      reference: "INF3-ABC234",
      status: "confirmed",
      details_snapshot: { whatsapp_updates: true },
      participants: {
        full_name: "tEsT pErSoN",
        email: "test@example.com",
        mobile: "+919876543210",
        whatsapp: null,
      },
      event_editions: {
        title: "Influencia",
        starts_at: null,
        venue_name: "Hotel Tiara",
        venue_city: "Calicut",
        whatsapp_group_url: null,
      },
    });
    const template = readQuery(null);
    const insert = vi.fn().mockResolvedValue({ error: null });
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "registrations") return registration;
        if (table === "notification_templates") return template;
        if (table === "notifications") return { insert };
        throw new Error(`Unexpected table: ${table}`);
      }),
    });
    mocks.generateTicket.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mocks.sendWhatsAppTemplate.mockResolvedValue({ ok: true, messageId: "wamid.ticket" });
    mocks.tokenFor.mockReturnValue("signed-check-in-token");
  });

  it("sends a personalized confirmed ticket image with the approval template", async () => {
    await expect(notify("registration_approved", "registration-1", {}, ["whatsapp"])).resolves.toEqual({ ok: true });

    expect(mocks.tokenFor).toHaveBeenCalledWith("registration-1", "edition-1");
    expect(mocks.generateTicket).toHaveBeenCalledWith(expect.objectContaining({
      name: "TEST PERSON",
      reference: "INF3-ABC234",
      confirmed: true,
    }));
    expect(mocks.sendWhatsAppTemplate).toHaveBeenCalledWith(expect.objectContaining({
      to: "+919876543210",
      templateName: "registration_approved",
      text: expect.stringContaining("Dear TEST PERSON,"),
      image: new Uint8Array([4, 5, 6]),
    }));
  });
});

describe("custom notification delivery", () => {
  it("sends custom email without sending through Meta WhatsApp", async () => {
    const registration = readQuery({
      id: "registration-1",
      edition_id: "edition-1",
      reference: "INF3-ABC234",
      status: "confirmed",
      details_snapshot: { whatsapp_updates: true },
      participants: { full_name: "Test Person", email: "test@example.com", mobile: "+919876543210", whatsapp: null },
      event_editions: {
        title: "Influencia",
        starts_at: null,
        venue_name: "Hotel Tiara",
        venue_city: "Calicut",
        whatsapp_group_url: null,
      },
    });
    const customKey: NotificationKey = `custom_${"a".repeat(32)}`;
    const customTemplate = readQuery({
      subject: "Schedule update",
      body: "Dear {{name}}, {{event_title}} has an update.",
      whatsapp_template_name: null,
    });
    const insert = vi.fn().mockResolvedValue({ error: null });
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "registrations") return registration;
        if (table === "notification_templates") return customTemplate;
        if (table === "notifications") return { insert };
        throw new Error(`Unexpected table: ${table}`);
      }),
    });
    mocks.sendEmail.mockResolvedValue({ ok: true });

    await expect(notify(customKey, "registration-1")).resolves.toEqual({ ok: true });
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject: "Schedule update",
      text: expect.stringContaining("Influencia"),
    }));
    expect(mocks.sendWhatsAppTemplate).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ template_key: customKey, channel: "email" }));
  });
});
