/** Methods paid offline (cash/card at the desk): there is nothing for the participant to upload; the team records the payment. */
export const OFFLINE_METHODS = ["venue"] as const;
export const isOfflineMethod = (method: string) => (OFFLINE_METHODS as readonly string[]).includes(method);

/** An authorised admin may verify a pending payment after confirming receipt, regardless of payment method. */
export function adminCanVerify(status: string): boolean {
  return status === "pending" || status === "proof_submitted" || status === "under_verification";
}
/** Rejection only makes sense once something was submitted for review. */
export const adminCanReject = (status: string) => status === "proof_submitted" || status === "under_verification";
