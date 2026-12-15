import { describe, expect, it } from "vitest";
import { ticketIsApproved } from "@/modules/registration/ticket-eligibility";

const method = {
  feeAmount: 100,
  currency: "INR",
  discounts: [],
  deadline: null,
};

describe("ticket eligibility", () => {
  const now = new Date("2026-12-15T00:00:00Z");

  it("only approves confirmed registrations with verified payment", () => {
    expect(ticketIsApproved({ status: "confirmed", paymentStatus: "verified", scholarshipAmount: 0 }, [], now)).toBe(true);
    expect(ticketIsApproved({ status: "payment_pending", paymentStatus: "verified", scholarshipAmount: 0 }, [], now)).toBe(false);
    expect(ticketIsApproved({ status: "confirmed", paymentStatus: "pending", scholarshipAmount: 0 }, [method], now)).toBe(false);
  });

  it("approves confirmed registrations only when scholarship covers every active method", () => {
    expect(ticketIsApproved({ status: "confirmed", paymentStatus: null, scholarshipAmount: 100 }, [method], now)).toBe(true);
    expect(ticketIsApproved({ status: "confirmed", paymentStatus: null, scholarshipAmount: 99 }, [method], now)).toBe(false);
    expect(ticketIsApproved({ status: "confirmed", paymentStatus: null, scholarshipAmount: 100 }, [], now)).toBe(false);
  });
});
