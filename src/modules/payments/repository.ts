import "server-only";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { MethodSetting, PaymentRepository, PaymentRow } from "./service";

const BUCKET = "private-payment-proofs";
const rpc = async (fn: string, args: Record<string, unknown>, missingMigration?: string) => {
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (error) {
    if (missingMigration && ["PGRST202", "42883", "42703", "PGRST204"].includes(error.code)) throw new Error(missingMigration);
    throw new Error(error.message);
  }
  return data;
};
type Row = { id: string; registration_id: string; status: string; amount: string | number; currency: string; method_code: string; gateway_order_id: string | null; rejection_reason: string | null; transaction_ref: string | null; fee_snapshot?: Record<string, unknown> };
const toRow = (r: Row): PaymentRow => ({ id: r.id, registrationId: r.registration_id, status: r.status, amount: Number(r.amount), currency: r.currency, method: r.method_code, gatewayOrderId: r.gateway_order_id, rejectionReason: r.rejection_reason, transactionRef: r.transaction_ref, feeSnapshot: r.fee_snapshot });
const COLS = "id,registration_id,status,amount,currency,method_code,gateway_order_id,rejection_reason,transaction_ref,fee_snapshot";

export const supabasePaymentRepository: PaymentRepository = {
  async listMethods(editionId): Promise<MethodSetting[]> {
    const { data, error } = await createAdminClient().from("payment_settings")
      .select("method_code,config,fee_amount,currency,discounts,deadline,version,payment_methods(label,provider,sort_order)")
      .eq("edition_id", editionId).eq("enabled", true);
    if (error) throw error;
    return (data ?? []).map((s) => { const m = s.payment_methods as unknown as { label: string; provider: string; sort_order: number };
      return { code: s.method_code, label: m.label, provider: m.provider, config: s.config as Record<string, unknown>, feeAmount: Number(s.fee_amount), currency: s.currency.trim(), discounts: s.discounts as never, deadline: s.deadline, version: s.version, _o: m.sort_order }; })
      .sort((a, b) => a._o - b._o).map(({ _o, ...rest }) => (void _o, rest));
  },
  async getLivePayment(registrationId) {
    const { data, error } = await createAdminClient().from("payments").select(COLS).eq("registration_id", registrationId)
      .neq("status", "failed").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error; return data ? toRow(data as Row) : null;
  },
  async getPayment(id) {
    const { data, error } = await createAdminClient().from("payments").select(COLS).eq("id", id).maybeSingle();
    if (error) throw error; return data ? toRow(data as Row) : null;
  },
  async createPayment(regId, method, amount, discounts, scholarshipAmount) {
    return (await rpc("create_payment", { p_registration: regId, p_method: method, p_fee: amount, p_discount: discounts, p_scholarship_amount: scholarshipAmount })) as string;
  },
  async saveScholarship(registrationId, paymentId, scholarshipAmount, scholarshipReason, actor) {
    const data = await rpc("admin_save_payment_scholarship", {
      p_registration: registrationId,
      p_payment: paymentId,
      p_scholarship_amount: scholarshipAmount,
      p_scholarship_reason: scholarshipReason,
      p_actor: actor,
    }, "admin_payment_scholarship_migration_missing");
    const applied = Number(data);
    if (!Number.isFinite(applied) || applied < 0) throw new Error("invalid_scholarship_save_result");
    return applied;
  },
  async setGatewayOrder(paymentId, orderId) { await rpc("set_gateway_order", { p_payment: paymentId, p_order: orderId }); },
  async submitProof(paymentId, txnRef, file) {
    let path: string | null = null;
    if (file) {
      const p = await this.getPayment(paymentId);
      path = `${p!.registrationId}/${crypto.randomUUID()}.${file.ext}`;
      const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file.bytes, { contentType: file.mime, upsert: false });
      if (error) throw new Error(error.message);
    }
    await rpc("submit_payment_proof", { p_payment: paymentId, p_txn_ref: txnRef, p_path: path, p_mime: file?.mime ?? null, p_size: file?.bytes.length ?? null });
  },
  async submitAdminProof(paymentId, txnRef, file, actor, remark) {
    const payment = await this.getPayment(paymentId);
    if (!payment) throw new Error("payment_not_found");
    const storage = createAdminClient().storage.from(BUCKET);
    const path = file ? `${payment.registrationId}/${crypto.randomUUID()}.${file.ext}` : null;
    if (file && path) {
      const { error: uploadError } = await storage.upload(path, file.bytes, { contentType: file.mime, upsert: false });
      if (uploadError) throw new Error(uploadError.message);
    }
    try {
      await rpc("admin_submit_payment_proof", {
        p_payment: paymentId, p_actor: actor, p_txn_ref: txnRef,
        p_path: path, p_mime: file?.mime ?? null, p_size: file?.bytes.length ?? null,
        p_admin_remark: remark,
      }, "admin_payment_proof_migration_missing");
    } catch (error) {
      if (path) {
        const { error: removeError } = await storage.remove([path]);
        if (removeError) throw new Error("payment_proof_cleanup_failed");
      }
      throw error;
    }
  },
  async applyGateway(orderId, gatewayPaymentId, amount, source) {
    await rpc("apply_gateway_payment", { p_order: orderId, p_gateway_payment: gatewayPaymentId, p_amount: amount, p_source: source });
  },
  async recordWebhook(provider, eventId, payload, valid) {
    const { error } = await createAdminClient().from("payment_webhooks").insert({ provider, event_id: eventId, payload, signature_valid: valid });
    if (!error) return true;
    if (error.code === "23505") return false; // duplicate event id
    throw new Error(error.message);
  },
  async startReview(id, actor) { await rpc("start_payment_review", { p_payment: id, p_actor: actor }); },
  async verifyWithScholarship(id, actor, scholarshipAmount, scholarshipReason) {
    const data = await rpc("admin_verify_payment_with_scholarship", {
      p_payment: id, p_actor: actor, p_scholarship_amount: scholarshipAmount, p_scholarship_reason: scholarshipReason,
    }, "scholarship_reason_migration_missing");
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("invalid_scholarship_verification_result");
    const result = data as Record<string, unknown>;
    const applied = Number(result.scholarship_amount), creditDue = Number(result.credit_due);
    if (!Number.isFinite(applied) || !Number.isFinite(creditDue) || typeof result.verified_now !== "boolean") {
      throw new Error("invalid_scholarship_verification_result");
    }
    return { scholarshipAmount: applied, creditDue, verifiedNow: result.verified_now };
  },
  async adjustVerifiedAmount(id, actor, amount, reason) {
    const data = await rpc("admin_adjust_verified_payment_amount", {
      p_payment: id, p_actor: actor, p_amount: amount, p_reason: reason,
    }, "payment_amount_adjustment_migration_missing");
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("invalid_payment_amount_adjustment_result");
    const result = data as Record<string, unknown>;
    const previousAmount = Number(result.previous_amount), adjustedAmount = Number(result.amount);
    if (!Number.isFinite(previousAmount) || !Number.isFinite(adjustedAmount) || typeof result.status !== "string") {
      throw new Error("invalid_payment_amount_adjustment_result");
    }
    return { previousAmount, amount: adjustedAmount, status: result.status };
  },
  async reject(id, actor, reason) { await rpc("reject_payment", { p_payment: id, p_actor: actor, p_reason: reason }); },
  async refund(id, actor, amount, reason) { await rpc("record_refund", { p_payment: id, p_amount: amount, p_reason: reason, p_actor: actor }); },
  async audit(e) {
    const { error } = await createAdminClient().from("audit_logs").insert({ actor_id: e.actor, action: e.action, entity_type: e.entityType, entity_id: e.entityId, after: e.after ?? null });
    if (error) throw new Error(error.message);
  },
};
