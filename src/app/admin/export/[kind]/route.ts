import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ForbiddenError, requirePermission } from "@/lib/auth";
import { latestPayment, listRegistrations, resolveEdition } from "@/modules/admin/queries";
import { toCsv } from "@/modules/admin/csv";
import { paymentNetAfterAdjustments } from "@/modules/admin/stats";
import { paymentOriginalTransactionAmount } from "@/modules/payments/snapshot";
import { attendanceReport, attendedOf } from "@/modules/attendance/service";
import { listCertificates } from "@/modules/certificates/service";

// Bulk PDF / export work can exceed the platform default timeout.
export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const url = new URL(req.url);
  try {
    const a = await requirePermission(kind === "payments" ? "reports.finance" : kind === "attendance" ? "attendance.manage" : kind === "certificates" ? "certificates.manage" : "participants.read");
    const allEditions = kind === "registrations" && url.searchParams.get("edition") === "all";
    const { edition } = await resolveEdition(allEditions ? undefined : url.searchParams.get("edition") ?? undefined);
    if (!edition) return NextResponse.json({ error: "no_edition" }, { status: 404 });
    let csv: string;
    if (kind === "registrations") {
      const { rows } = await listRegistrations(allEditions ? null : edition.id, {
        q: url.searchParams.get("q") ?? undefined,
        status: url.searchParams.get("status") ?? undefined,
        category: url.searchParams.get("category") ?? undefined,
        removed: url.searchParams.get("removed") === "true",
      }, false);
      csv = toCsv(["Edition", "Reference", "Name", "Email", "Mobile", "Organization", "City", "Category", "Registration status", "Payment status", "Registered at"],
        rows.map((r) => [r.event_editions?.code ?? "", r.reference, r.participants.full_name, r.participants.email, r.participants.mobile, r.participants.organization, r.participants.city, r.category, r.status, latestPayment(r)?.status ?? "", r.created_at]));
    } else if (kind === "payments") {
      const client = createAdminClient();
      const selection = "status,method_code,amount,currency,fee_snapshot,transaction_ref,admin_remark,verified_at,created_at,registrations!inner(id,reference,edition_id,scholarship_credit_amount,scholarship_reason,participants(full_name)),refunds(amount)";
      const primary = await client.from("payments").select(selection).eq("registrations.edition_id", edition.id).order("created_at", { ascending: false }).limit(10000);
      let data: unknown = primary.data;
      let error = primary.error;
      if (error && ["42703", "PGRST204"].includes(error.code) && error.message.includes("scholarship_credit_amount")) {
        const fallback = await client.from("payments")
          .select("status,method_code,amount,currency,fee_snapshot,transaction_ref,admin_remark,verified_at,created_at,registrations!inner(id,reference,edition_id,scholarship_reason,participants(full_name)),refunds(amount)")
          .eq("registrations.edition_id", edition.id).order("created_at", { ascending: false }).limit(10000);
        data = fallback.data;
        error = fallback.error;
      }
      if (error) throw error;
      const records = (data ?? []) as unknown as {
        status: string; method_code: string; amount: number | string; currency: string;
        transaction_ref: string | null; admin_remark: string | null; verified_at: string | null; created_at: string;
        fee_snapshot: Record<string, unknown> | null;
        registrations: { id: string; reference: string; scholarship_credit_amount?: number | string | null; scholarship_reason: string | null; participants: { full_name: string } };
        refunds: { amount: number | string }[];
      }[];
      const adjustedRegistrations = new Set<string>();
      const rows = records.map((p) => {
        const amount = Number(p.amount);
        const originalTransactionAmount = paymentOriginalTransactionAmount(p.fee_snapshot, amount);
        const refunded = (p.refunds ?? []).reduce((sum, refund) => sum + Number(refund.amount), 0);
        const isCollected = ["verified", "partially_refunded", "refunded"].includes(p.status);
        const registrationId = p.registrations.id;
        const scholarshipAdjustment = isCollected && !adjustedRegistrations.has(registrationId)
          ? Number(p.registrations.scholarship_credit_amount ?? 0)
          : 0;
        if (isCollected) adjustedRegistrations.add(registrationId);
        return [
          p.registrations.reference, p.registrations.participants.full_name, p.method_code, p.status,
          paymentNetAfterAdjustments(amount, refunded, scholarshipAdjustment), String(p.currency).trim(), originalTransactionAmount, scholarshipAdjustment, refunded,
          p.transaction_ref, p.admin_remark, p.registrations.scholarship_reason, p.verified_at, p.created_at,
        ];
      });
      csv = toCsv(["Reference", "Name", "Method", "Status", "Amount after scholarship/refunds", "Currency", "Original transaction amount", "Scholarship adjustment", "Actual refunds", "Transaction ref", "Payment remark", "Scholarship remark", "Verified at", "Created at"], rows);
    } else if (kind === "attendance") {
      const rows = await attendanceReport(edition.id);
      csv = toCsv(["Reference", "Name", "Email", "Mobile", "Organization", "Category", "Checked in", "Checked in at", "Method"],
        rows.map((r) => { const at = attendedOf(r.attendance); return [r.reference, r.participants.full_name, r.participants.email, r.participants.mobile, r.participants.organization, r.category, at ? "yes" : "no", at?.checked_in_at ?? "", at?.method ?? ""]; }));
    } else if (kind === "certificates") {
      const rows = await listCertificates(edition.id);
      csv = toCsv(["Certificate ID", "Reference", "Name", "Issued at", "Status", "Revoked reason"],
        rows.map((c) => [c.certificate_code, c.registrations.reference, c.registrations.participants.full_name, c.issued_at, c.revoked_at ? "revoked" : "valid", c.revoked_reason ?? ""]));
    } else return NextResponse.json({ error: "unknown_export" }, { status: 404 });
    await createAdminClient().from("audit_logs").insert({ actor_id: a.adminId, action: `export.${kind}`, entity_type: allEditions ? "all_editions" : "edition", entity_id: allEditions ? null : edition.id, ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null });
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind}-${allEditions ? "all-editions" : edition.code}.csv"`, "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof ForbiddenError ? "forbidden" : "unavailable" }, { status: e instanceof ForbiddenError ? 403 : 500 });
  }
}
