import { describe, expect, it } from "vitest";
import { paymentNetAfterAdjustments, summarizePayments, summarizeRegistrations } from "@/modules/admin/stats";
import { csvCell, toCsv } from "@/modules/admin/csv";
import { adminPaymentProofSchema, adminUserSchema, editionSettingsSchema, isoToIstInput, istToIso, optionalScholarshipAmountSchema, participantDeletionSchema, paymentAmountSchema, paymentSettingsSchema, registrationAnswerEditSchema, scholarshipAmountSchema, scholarshipReasonSchema } from "@/modules/admin/schemas";
import { can, PERMISSIONS, ROLE_PERMISSIONS } from "@/lib/rbac";

describe("dashboard stats", () => {
  const rows = [
    { status: "confirmed", category: "student" }, { status: "confirmed", category: "entrepreneur" },
    { status: "payment_pending", category: "student" }, { status: "under_verification", category: "student" },
    { status: "rejected", category: "student" }, { status: "waitlisted", category: "general_public" },
  ];
  it("pending excludes confirmed/rejected/waitlisted; seats use confirmed only", () => {
    const s = summarizeRegistrations(rows, 200, 1);
    expect(s).toMatchObject({ total: 6, confirmed: 2, pending: 2, availableSeats: 198, checkedIn: 1, attendanceRate: 50 });
    expect(s.byCategory.student).toBe(4);
  });
  it("available seats never negative; no division by zero", () => {
    expect(summarizeRegistrations(rows, 1).availableSeats).toBe(0);
    expect(summarizeRegistrations([], 200).attendanceRate).toBe(0);
  });
  it("net collection deducts actual refunds and scholarship adjustments; counts awaiting verification", () => {
    const p = summarizePayments([
      { status: "verified", amount: 1000, refunded: 0, scholarshipCreditDue: 200, registrationId: "r1", currency: "INR" },
      { status: "partially_refunded", amount: 1000, refunded: 400, scholarshipCreditDue: 0, registrationId: "r2", currency: "INR" },
      { status: "refunded", amount: 1000, refunded: 1000, scholarshipCreditDue: 0, registrationId: "r3", currency: "INR" },
      { status: "proof_submitted", amount: 1000, refunded: 0, scholarshipCreditDue: 0, registrationId: "r4", currency: "INR" },
      { status: "rejected", amount: 1000, refunded: 0, scholarshipCreditDue: 0, registrationId: "r5", currency: "INR" },
    ]);
    expect(p).toMatchObject({
      collected: { INR: 3000 },
      refunded: { INR: 1400 },
      scholarshipAdjustment: { INR: 200 },
      net: { INR: 1400 },
      awaitingVerification: 1,
    });
  });
  it("counts a registration-level scholarship adjustment only once", () => {
    const p = summarizePayments([
      { status: "verified", amount: 1000, refunded: 0, scholarshipCreditDue: 200, registrationId: "r1", currency: "INR" },
      { status: "partially_refunded", amount: 1000, refunded: 0, scholarshipCreditDue: 200, registrationId: "r1", currency: "INR" },
    ]);
    expect(p.scholarshipAdjustment.INR).toBe(200);
  });
  it("shows the scholarship-adjusted amount without counting it as a refund", () => {
    expect(paymentNetAfterAdjustments(1000, 0, 200)).toBe(800);
    expect(paymentNetAfterAdjustments(1000, 100, 100)).toBe(800);
  });
});

describe("csv export", () => {
  it("neutralises formula injection but keeps phone numbers", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@cmd")).toBe("'@cmd"); expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("+919876543210")).toBe("+919876543210");
    expect(csvCell("+cmd|x")).toBe("'+cmd|x");
  });
  it("quotes commas/newlines and adds a BOM", () => {
    expect(csvCell("a,b")).toBe('"a,b"'); expect(csvCell("l1\nl2")).toBe('"l1\nl2"'); expect(csvCell(null)).toBe("");
    expect(toCsv(["A"], [["x"]]).startsWith("﻿")).toBe(true);
  });
});

describe("settings validation", () => {
  it("accepts positive scholarship amounts with at most two decimal places", () => {
    expect(scholarshipAmountSchema.parse("1250.50")).toBe(1250.5);
    for (const amount of ["", "0", "-1", "1.999", "10000001"]) {
      expect(scholarshipAmountSchema.safeParse(amount).success).toBe(false);
    }
  });
  it("treats a blank or zero optional scholarship amount as no discount", () => {
    for (const amount of ["", "0", "0.0", "0.00"]) {
      expect(optionalScholarshipAmountSchema.parse(amount)).toBe(0);
    }
    expect(optionalScholarshipAmountSchema.parse("1250.50")).toBe(1250.5);
    expect(optionalScholarshipAmountSchema.safeParse("1.999").success).toBe(false);
  });
  it("accepts direct payment total adjustments including zero and rejects invalid precision", () => {
    expect(paymentAmountSchema.parse("0")).toBe(0);
    expect(paymentAmountSchema.parse("1250.50")).toBe(1250.5);
    for (const amount of ["", "-1", "1.999", "10000001"]) {
      expect(paymentAmountSchema.safeParse(amount).success).toBe(false);
    }
  });
  it("allows an omitted scholarship remark and validates one when provided", () => {
    expect(scholarshipReasonSchema.parse("Need-based support")).toBe("Need-based support");
    expect(scholarshipReasonSchema.parse("")).toBe("");
    expect(scholarshipReasonSchema.parse(undefined)).toBe("");
    expect(scholarshipReasonSchema.safeParse("no").success).toBe(false);
    expect(scholarshipReasonSchema.safeParse("A".repeat(501)).success).toBe(false);
  });
  it("accepts optional transaction references for admin payment proof and rejects malformed values", () => {
    const registrationId = "123e4567-e89b-12d3-a456-426614174000";
    expect(adminPaymentProofSchema.parse({ registrationId, methodCode: "upi", transactionRef: "" }).transactionRef).toBe("");
    expect(adminPaymentProofSchema.parse({ registrationId, adminRemark: "  Follow up next week  " }).adminRemark).toBe("Follow up next week");
    expect(adminPaymentProofSchema.parse({ registrationId, paymentId: registrationId, transactionRef: "TXN123" }).paymentId).toBe(registrationId);
    expect(adminPaymentProofSchema.parse({
      registrationId, scholarship: "on", scholarshipAmount: "1250.50", scholarshipReason: "Need-based support",
    }).scholarship).toBe("on");
    expect(adminPaymentProofSchema.parse({ registrationId, scholarship: "on", scholarshipAmount: "" }).scholarshipAmount).toBe("");
    expect(adminPaymentProofSchema.safeParse({ registrationId, adminRemark: "x".repeat(501) }).success).toBe(false);
    expect(adminPaymentProofSchema.safeParse({ registrationId, transactionRef: "bad ref" }).success).toBe(false);
    expect(adminPaymentProofSchema.safeParse({ registrationId: "invalid" }).success).toBe(false);
  });

  it("converts IST datetime-local to UTC and back", () => {
    expect(istToIso("2026-12-19T09:00")).toBe("2026-12-19T03:30:00.000Z");
    expect(isoToIstInput("2026-12-19T03:30:00.000Z")).toBe("2026-12-19T09:00");
    expect(istToIso("")).toBeNull(); expect(() => istToIso("nope")).toThrow();
  });

  describe("registration answer editing", () => {
    it("preserves support for historical category values in admin edits", () => {
      expect(registrationAnswerEditSchema.safeParse({
        category: "student",
        previous_participation: "no",
      }).success).toBe(true);
    });
  });
  it("edition: rejects negative capacity and non-WhatsApp group links", () => {
    const base = { title: "Edition 3", capacity: "200", status: "active" };
    expect(editionSettingsSchema.safeParse(base).success).toBe(true);
    expect(editionSettingsSchema.safeParse({ ...base, capacity: "-1" }).success).toBe(false);
    expect(editionSettingsSchema.safeParse({ ...base, whatsapp_group_url: "https://evil.example/x" }).success).toBe(false);
    expect(editionSettingsSchema.safeParse({ ...base, whatsapp_group_url: "https://chat.whatsapp.com/AbC123" }).success).toBe(true);
  });
  it("payment settings: validates UPI id, IFSC, fee, currency", () => {
    const base = { fee_amount: "1000", currency: "inr", verification_mode: "manual" };
    expect(paymentSettingsSchema.parse(base).currency).toBe("INR");
    expect(paymentSettingsSchema.safeParse({ ...base, upi_id: "bad" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, upi_id: "a.b@okbank" }).success).toBe(true);
    expect(paymentSettingsSchema.safeParse({ ...base, ifsc: "XYZ" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, fee_amount: "-5" }).success).toBe(false);
  });
  it("admin user: requires a strong-enough password and valid role", () => {
    const base = { email: "A@x.com", display_name: "Ann", role: "finance_admin", password: "correct-horse-battery" };
    expect(adminUserSchema.parse(base).email).toBe("a@x.com");
    expect(adminUserSchema.safeParse({ ...base, password: "short" }).success).toBe(false);
    expect(adminUserSchema.safeParse({ ...base, role: "root" }).success).toBe(false);
  });
});

describe("participant deletion confirmation", () => {
  const valid = { participantId: "123e4567-e89b-12d3-a456-426614174000", confirmationEmail: "person@example.test", confirmation: "DELETE" };
  it("requires a valid participant, matching email shape, and exact confirmation phrase", () => {
    expect(participantDeletionSchema.safeParse(valid).success).toBe(true);
    expect(participantDeletionSchema.safeParse({ ...valid, confirmation: "delete" }).success).toBe(false);
    expect(participantDeletionSchema.safeParse({ ...valid, participantId: "invalid" }).success).toBe(false);
  });
});

describe("role matrix (spec)", () => {
  it("registration admin: participants/approvals/attendance only, no money or admin management", () => {
    for (const p of ["participants.read", "participants.write", "registrations.review", "attendance.manage"] as const) expect(can("registration_admin", p)).toBe(true);
    for (const p of ["payments.verify", "payments.refund", "payments.configure", "reports.finance", "admins.manage", "settings.manage", "events.manage"] as const) expect(can("registration_admin", p)).toBe(false);
  });
  it("finance admin: payments/refunds/finance reports only", () => {
    for (const p of ["payments.read", "payments.verify", "payments.refund", "reports.finance"] as const) expect(can("finance_admin", p)).toBe(true);
    for (const p of ["registrations.review", "participants.write", "payments.configure", "admins.manage", "content.manage", "events.manage"] as const) expect(can("finance_admin", p)).toBe(false);
  });
  it("super admin has everything; every permission is granted to at least one role", () => {
    for (const p of PERMISSIONS) { expect(can("super_admin", p)).toBe(true); expect(Object.values(ROLE_PERMISSIONS).some((l) => l.includes(p))).toBe(true); }
  });
});
