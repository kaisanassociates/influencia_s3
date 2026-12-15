import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { summarizePayments, summarizeRegistrations, type PayRow, type RegRow } from "./stats";

const db = () => createAdminClient();
export const PAGE_SIZE = 25;

export interface EditionLite { id: string; code: string; title: string; capacity: number; status: string; is_featured: boolean }

export async function listEditions(): Promise<EditionLite[]> {
  const { data, error } = await db().from("event_editions").select("id,code,title,capacity,status,is_featured").order("edition_number", { ascending: false });
  if (error) throw error; return data ?? [];
}
/** Selected edition from ?edition=<code>, else the featured one, else the newest. */
export async function resolveEdition(code?: string): Promise<{ edition: EditionLite | null; all: EditionLite[] }> {
  const all = await listEditions();
  const edition = all.find((e) => e.code === code) ?? all.find((e) => e.is_featured) ?? all[0] ?? null;
  return { edition, all };
}

export async function dashboard(edition: EditionLite) {
  const d = db();
  const [regs, pays, att] = await Promise.all([
    d.from("registrations").select("status,category").eq("edition_id", edition.id).limit(10000),
    d.from("payments").select("status,amount,currency,registrations!inner(id,edition_id,scholarship_credit_amount),refunds(amount)").eq("registrations.edition_id", edition.id).limit(10000),
    d.from("attendance").select("id,registrations!inner(edition_id)", { count: "exact", head: true }).eq("registrations.edition_id", edition.id),
  ]);
  for (const r of [regs, att]) if (r.error) throw r.error;
  type PaymentRecord = {
    status: string;
    amount: string | number;
    currency: string;
    registrations: { id: string; scholarship_credit_amount: string | number | null };
    refunds: { amount: string | number }[];
  };
  let paymentRecords: PaymentRecord[];
  if (!pays.error) {
    paymentRecords = (pays.data ?? []) as unknown as PaymentRecord[];
  } else {
    const missingCreditColumn = ["42703", "PGRST204"].includes(pays.error.code) && pays.error.message.includes("scholarship_credit_amount");
    if (!missingCreditColumn) throw pays.error;
    const fallback = await d.from("payments")
      .select("status,amount,currency,registrations!inner(id,edition_id),refunds(amount)")
      .eq("registrations.edition_id", edition.id).limit(10000);
    if (fallback.error) throw fallback.error;
    paymentRecords = (fallback.data ?? []).map((p) => ({
      ...p,
      registrations: { ...p.registrations, scholarship_credit_amount: 0 },
    })) as unknown as PaymentRecord[];
  }
  const payRows: PayRow[] = paymentRecords.map((p) => ({
    status: p.status,
    amount: Number(p.amount),
    currency: String(p.currency).trim(),
    refunded: (p.refunds ?? []).reduce((s, x) => s + Number(x.amount), 0),
    registrationId: p.registrations.id,
    scholarshipCreditDue: Number(p.registrations.scholarship_credit_amount ?? 0),
  }));
  return { reg: summarizeRegistrations((regs.data ?? []) as RegRow[], edition.capacity, att.count ?? 0), pay: summarizePayments(payRows) };
}

export interface RegFilters { q?: string; status?: string; category?: string; removed?: boolean; page?: number }
const SELECT = "id,reference,status,category,created_at,removed_at,participants!inner(full_name,email,mobile,organization,city),payments(status,amount,currency,created_at),event_editions(code)";

export async function listRegistrations(editionId: string | null, f: RegFilters, paged = true) {
  let q = db().from("registrations").select(SELECT, { count: "exact" }).order("created_at", { ascending: false });
  if (editionId) q = q.eq("edition_id", editionId);
  q = f.removed ? q.not("removed_at", "is", null) : q.is("removed_at", null);
  if (f.status) q = q.eq("status", f.status);
  if (f.category) q = q.eq("category", f.category);
  if (f.q) {
    const t = f.q.replace(/[%,()*\\]/g, " ").trim();
    if (t) q = q.or(`full_name.ilike.%${t}%,email.ilike.%${t}%,mobile.ilike.%${t}%,organization.ilike.%${t}%`, { referencedTable: "participants" });
  }
  if (paged) { const p = Math.max(1, f.page ?? 1); q = q.range((p - 1) * PAGE_SIZE, p * PAGE_SIZE - 1); } else q = q.limit(10000);
  const { data, count, error } = await q;
  if (error) throw error;
  const registrations = (data ?? []) as unknown as Omit<RegistrationRow, "notifications" | "notificationCount" | "whatsappOpened">[];
  if (!paged || registrations.length === 0) {
    return {
      rows: registrations.map((registration) => ({ ...registration, notifications: [], notificationCount: 0, whatsappOpened: false })),
      total: count ?? 0,
    };
  }

  const { data: summaries, error: summaryError } = await db().rpc("admin_participant_notification_summaries", {
    p_registration_ids: registrations.map((registration) => registration.id),
  });
  if (summaryError) throw summaryError;
  type NotificationSummaryRow = {
    registration_id: string;
    latest_notification_id: string | null;
    latest_template_key: string;
    latest_channel: string;
    latest_status: string;
    latest_created_at: string;
    latest_sent_at: string | null;
    notification_count: number | string;
    whatsapp_opened: boolean;
  };
  const byRegistration = new Map(((summaries ?? []) as NotificationSummaryRow[])
    .map((summary) => [summary.registration_id, summary]));
  const rows = registrations.map((registration) => {
    const summary = byRegistration.get(registration.id);
    const latestNotification = summary?.latest_notification_id ? {
        id: summary.latest_notification_id,
        registration_id: registration.id,
        template_key: summary.latest_template_key,
        channel: summary.latest_channel,
        status: summary.latest_status,
        created_at: summary.latest_created_at,
        sent_at: summary.latest_sent_at,
      } : null;
    return {
      ...registration,
      notifications: latestNotification ? [latestNotification] : [],
      notificationCount: Number(summary?.notification_count ?? 0),
      whatsappOpened: summary?.whatsapp_opened ?? false,
    };
  });
  return { rows, total: count ?? 0 };
}

export interface NotificationRecord {
  id: string;
  registration_id?: string | null;
  template_key: string;
  channel: string;
  status: string;
  created_at: string;
  sent_at: string | null;
}

export interface RegistrationRow {
  id: string; reference: string; status: string; category: string; created_at: string; removed_at: string | null;
  participants: { full_name: string; email: string; mobile: string; organization: string | null; city: string | null };
  payments: { status: string; amount: number | string; currency: string; created_at: string }[];
  event_editions: { code: string } | null;
  notifications: NotificationRecord[];
  notificationCount: number;
  whatsappOpened: boolean;
}
export const latestPayment = (r: RegistrationRow) => [...(r.payments ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;

export async function registrationDetail(id: string, withPayments: boolean) {
  const d = db();
  const { data: reg, error } = await d.from("registrations").select("*,participants(*),event_editions(code,title)").eq("id", id).maybeSingle();
  if (error) throw error; if (!reg) return null;
  const [hist, att, pays, notifications, customNotificationTemplates] = await Promise.all([
    d.from("registration_history").select("*").eq("registration_id", id).order("created_at"),
    d.from("attendance").select("*").eq("registration_id", id).maybeSingle(),
    withPayments ? d.from("payments").select("*,payment_events(*),payment_proofs(*),refunds(*)").eq("registration_id", id).order("created_at", { ascending: false })
      : d.from("payments").select("id,status,method_code,created_at").eq("registration_id", id).order("created_at", { ascending: false }),
    d.from("notifications").select("id,template_key,channel,status,created_at,sent_at").eq("registration_id", id).order("created_at", { ascending: false }),
    d.from("notification_templates").select("key,label,whatsapp_template_name").not("label", "is", null).order("label"),
  ]);
  if (notifications.error) throw notifications.error;
  if (customNotificationTemplates.error) throw customNotificationTemplates.error;
  return {
    reg, history: hist.data ?? [], attendance: att.data, payments: pays.data ?? [],
    notifications: notifications.data ?? [], customNotificationTemplates: customNotificationTemplates.data ?? [],
  };
}

export async function paymentQueue(editionId: string, status?: string) {
  const buildQuery = (withCreditDue: boolean) => {
    let q = db().from("payments").select(withCreditDue
      ? "id,status,amount,currency,method_code,transaction_ref,created_at,fee_snapshot,registrations!inner(id,reference,edition_id,scholarship_credit_amount,participants(full_name)),refunds(amount)"
      : "id,status,amount,currency,method_code,transaction_ref,created_at,fee_snapshot,registrations!inner(id,reference,edition_id,participants(full_name)),refunds(amount)")
      .eq("registrations.edition_id", editionId).order("created_at", { ascending: false }).limit(300);
    if (status) q = q.eq("status", status);
    else q = q.in("status", ["pending", "proof_submitted", "under_verification"]);
    return q;
  };
  const primary = await buildQuery(true);
  let data: unknown = primary.data;
  let error = primary.error;
  if (error && ["42703", "PGRST204"].includes(error.code) && error.message.includes("scholarship_credit_amount")) {
    const fallback = await buildQuery(false);
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;
  return (data ?? []) as unknown as {
    id: string; status: string; amount: number | string; currency: string; method_code: string;
    transaction_ref: string | null; created_at: string; fee_snapshot: Record<string, unknown> | null;
    registrations: { id: string; reference: string; scholarship_credit_amount?: number | string | null; participants: { full_name: string } };
    refunds: { amount: number | string }[];
  }[];
}

export interface PaymentDetailRecord {
  id: string;
  status: string;
  amount: number | string;
  currency: string;
  method_code: string;
  transaction_ref: string | null;
  admin_remark: string | null;
  rejection_reason: string | null;
  fee_snapshot: Record<string, unknown>;
  created_at: string;
  payment_events: { id: string; event_type: string; to_status: string | null; created_at: string }[];
  payment_proofs: { id: string; mime: string; uploaded_at: string }[];
  refunds: { id: string; amount: number | string; reason: string; created_at: string }[];
  registrations: {
    id: string;
    reference: string;
    scholarship_amount: number | string;
    scholarship_credit_amount: number | string;
    scholarship_reason: string | null;
    participants: { full_name: string };
  };
}

export async function paymentDetail(id: string): Promise<PaymentDetailRecord | null> {
  const query = db().from("payments");
  const selection = "id,status,amount,currency,method_code,transaction_ref,admin_remark,rejection_reason,fee_snapshot,created_at,payment_events(id,event_type,to_status,created_at),payment_proofs(id,mime,uploaded_at),refunds(id,amount,reason,created_at)";
  const { data, error } = await query.select(`${selection},registrations!inner(id,reference,scholarship_amount,scholarship_credit_amount,scholarship_reason,participants!inner(full_name))`)
    .eq("id", id).maybeSingle();
  if (!error) return data as unknown as PaymentDetailRecord | null;
  const missingCreditColumn = ["42703", "PGRST204"].includes(error.code) && error.message.includes("scholarship_credit_amount");
  if (!missingCreditColumn) throw error;

  const fallback = await db().from("payments")
    .select(`${selection},registrations!inner(id,reference,scholarship_amount,scholarship_reason,participants!inner(full_name))`)
    .eq("id", id).maybeSingle();
  if (fallback.error) throw fallback.error;
  if (!fallback.data) return null;
  const row = fallback.data as unknown as Omit<PaymentDetailRecord, "registrations"> & {
    registrations: Omit<PaymentDetailRecord["registrations"], "scholarship_credit_amount">
  };
  return { ...row, registrations: { ...row.registrations, scholarship_credit_amount: 0 } };
}

export async function paymentSettings(editionId: string) {
  const { data, error } = await db().from("payment_settings").select("*,payment_methods(label,provider,sort_order)").eq("edition_id", editionId);
  if (error) throw error;
  return (data ?? []).sort((a: { payment_methods: { sort_order: number } }, b: { payment_methods: { sort_order: number } }) => a.payment_methods.sort_order - b.payment_methods.sort_order);
}
export async function editionFull(id: string) {
  const { data, error } = await db().from("event_editions").select("*").eq("id", id).maybeSingle();
  if (error) throw error; return data;
}
export async function auditLog(limit = 200) {
  const { data, error } = await db().from("audit_logs").select("*").order("created_at", { ascending: false }).limit(limit);
  if (error) throw error; return data ?? [];
}
export async function adminUsers() {
  const { data, error } = await db().from("admin_users").select("*").order("created_at");
  if (error) throw error; return data ?? [];
}
export async function proofSignedUrl(proofId: string) {
  const { data: p } = await db().from("payment_proofs").select("storage_path").eq("id", proofId).maybeSingle();
  if (!p) return null;
  const { data } = await db().storage.from("private-payment-proofs").createSignedUrl(p.storage_path, 60);
  return data?.signedUrl ?? null;
}
