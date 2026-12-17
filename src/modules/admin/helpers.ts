import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath, updateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { ForbiddenError } from "@/lib/auth";
import { PermissionError } from "@/modules/payments/service";
import { CONTENT_TAG } from "@/modules/content/queries";

export const back = (path: string, kind: "ok" | "err", msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
export const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function audit(actor: string, action: string, entityType: string, entityId: string, before?: unknown, after?: unknown) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const { error } = await createAdminClient().from("audit_logs").insert({ actor_id: actor, action, entity_type: entityType, entity_id: entityId, before: before ?? null, after: after ?? null, ip, user_agent: h.get("user-agent")?.slice(0, 300) ?? null });
  if (error) throw new Error(error.message);
}

export const errMsg = (e: unknown) => {
  if (e instanceof ForbiddenError || e instanceof PermissionError) return "You don’t have permission for that action.";
  const m = e instanceof Error ? e.message : "";
  const known: Record<string, string> = {
    capacity_reached: "Capacity reached — enable the waiting list or raise capacity.", invalid_state: "That isn’t allowed in the current state.",
    reason_required: "A reason is required.", invalid_amount: "Enter a valid amount. A new total cannot be less than refunds already recorded.", payment_not_verified: "No verified payment — verify the payment first (super admin may override).",
    invalid_input: "Please check the form: some values are missing or invalid.", slug_taken: "That URL slug is already used.", invalid_video_url: "Enter a valid YouTube, Vimeo, or Instagram video link.",
    invalid_media: "That file isn’t allowed (type or size).", duplicate_key: "That already exists.",
    already_checked_in: "Already checked in.", email_not_configured: "Email isn’t configured yet — set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, and EMAIL_FROM on the server.",
    whatsapp_not_configured: "WhatsApp sending isn’t configured yet — add the Meta WhatsApp Cloud API settings on the server.", not_eligible: "Not eligible under the attendance rule.",
    edition_not_found: "That edition no longer exists.", edition_confirmation_mismatch: "Type the edition code exactly to confirm deletion.",
    edition_not_deletable: "Only closed, unfeatured draft editions can be deleted.", edition_in_use: "This edition has registrations or linked media/content and cannot be deleted.",
    edition_delete_migration_missing: "Edition deletion is not configured in the database. Ask the Supabase project owner to apply migration 0020_delete_unused_edition.sql, then retry.",
    invalid_scholarship_amount: "Enter a valid scholarship amount (up to two decimal places).",
    payment_amount_adjustment_migration_missing: "Direct payment amount changes are not configured in the database. Ask the Supabase project owner to apply migration 0041_admin_payment_amount_adjustment.sql, then retry.",
    invalid_payment_amount_adjustment_result: "The payment amount could not be confirmed as saved. Refresh the payment and check its current total before retrying.",
    invalid_scholarship_reason: "Scholarship remarks must be 3 to 500 characters when provided.",
    payment_method_unavailable: "No enabled payment method is available for this registration.",
    payment_in_progress: "Another payment is already in progress. Refresh the participant page before trying again.",
    payment_proof_invalid: "Upload a valid payment proof (JPG, PNG, WebP, or PDF) up to 5 MB.",
    payment_proof_cleanup_failed: "The payment proof could not be submitted and its uploaded file could not be removed. Contact the project owner before retrying.",
    admin_payment_proof_migration_missing: "Admin payment submission is not configured in the database. Apply migration 0038_payment_admin_remark.sql, then retry.",
    admin_payment_scholarship_migration_missing: "Saving a scholarship with payment proof is not configured in the database. Apply migration 0035_admin_payment_scholarship.sql, then retry.",
    invalid_scholarship_save_result: "The scholarship could not be saved. Refresh the participant page and try again.",
    scholarship_approval_migration_missing: "Scholarship approval is not configured in the database. Ask the Supabase project owner to apply migration 0022_registration_scholarships.sql, then retry.",
    scholarship_deduction_migration_missing: "Scholarship payment deductions are not configured in the database. Ask the Supabase project owner to apply migrations 0022_registration_scholarships.sql and 0023_scholarship_payment_deduction.sql, then retry.",
    scholarship_payment_migration_missing: "Immediate payment and scholarship verification are not configured in the database. Ask the Supabase project owner to apply migration 0024_immediate_payment_scholarship_credit.sql, then retry.",
    scholarship_reason_migration_missing: "Scholarship reasons are not configured in the database. Ask the Supabase project owner to apply migration 0033_scholarship_reason.sql, then retry.",
    scholarship_payment_started: "A scholarship can only be changed before payment is started.",
    scholarship_changed: "The scholarship amount changed. Refresh the participant page and try again.",
    payment_not_approved: "Immediate payment is not configured in the database. Ask the Supabase project owner to apply migration 0024_immediate_payment_scholarship_credit.sql.",
    payment_not_approved_to_confirm: "Immediate payment and scholarship verification are not configured in the database. Ask the Supabase project owner to apply migration 0024_immediate_payment_scholarship_credit.sql.",
    participant_confirmation_mismatch: "The confirmation email does not match this participant.",
    participant_not_found: "This participant no longer exists.",
    participant_delete_migration_missing: "Permanent participant deletion is not configured in the database. Ask the Supabase project owner to apply migration 0021_permanent_participant_deletion.sql, then retry.",
    participant_delete_invalid_plan: "The deletion preview was invalid. No participant records were deleted.",
    participant_files_delete_failed: "Some linked files could not be removed. Participant records are still intact; ask the Supabase project owner to check Storage before retrying.",
    participant_delete_database_failed_files_removed: "The participant records were not deleted after linked files were removed. Contact the Supabase project owner before retrying.",
    admin_email_exists: "This email already has a Supabase account. Use a new email address; this form creates new accounts only.",
    admin_password_rejected: "Supabase rejected the temporary password. Choose a stronger password that meets the project's password policy.",
    admin_auth_create_failed: "Supabase could not create the sign-in account. Check that the email is unused and try again; if it persists, ask the project owner to check Supabase Auth.",
    admin_profile_create_failed: "The sign-in account was not added as an administrator. No account was left behind; try again or ask the project owner to check the database.",
    admin_profile_cleanup_failed: "The administrator profile could not be created and the sign-in account could not be removed. Ask the project owner to check this email before retrying.",
    admin_created_audit_failed: "The administrator account was created, but its audit record failed. Check the Administrators list before retrying.",
  };
  return Object.entries(known).find(([k]) => m.includes(k))?.[1] ?? "Something went wrong. Please try again.";
};
// Next's redirect() throws a control-flow error that must not be swallowed.
export const isRedirect = (e: unknown) => typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");

export async function run(path: string, okMsg: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { if (isRedirect(e)) throw e; back(path, "err", errMsg(e)); }
  revalidatePath("/admin", "layout");
  updateTag(CONTENT_TAG);
  back(path, "ok", okMsg);
}
