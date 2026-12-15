import { computeFee } from "@/modules/payments/fees";
import type { MethodSetting } from "@/modules/payments/service";

type TicketEligibility = {
  status: string;
  paymentStatus: string | null;
  scholarshipAmount: number;
};

export function ticketIsApproved(
  registration: TicketEligibility,
  methods: Pick<MethodSetting, "deadline" | "feeAmount" | "discounts" | "currency">[],
  now = new Date(),
) {
  if (registration.status !== "confirmed") return false;
  if (registration.paymentStatus === "verified") return true;
  if (registration.scholarshipAmount <= 0) return false;

  const activeMethods = methods.filter((method) => !method.deadline || now <= new Date(method.deadline));
  return activeMethods.length > 0 && activeMethods.every((method) =>
    computeFee(method.feeAmount, method.discounts, method.currency, now).final <= registration.scholarshipAmount);
}
