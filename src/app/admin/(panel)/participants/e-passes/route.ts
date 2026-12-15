import { zipSync } from "fflate";
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { ForbiddenError, requirePermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/modules/admin/helpers";
import { tokenFor } from "@/modules/attendance/service";
import { ticketIsApproved } from "@/modules/registration/ticket-eligibility";
import { generateETicketPdf } from "@/modules/registration/ticket-pdf";
import { supabasePaymentRepository } from "@/modules/payments/repository";

export const maxDuration = 60;

type RegistrationRow = {
  id: string;
  reference: string;
  status: string;
  scholarship_amount: number | string | null;
  participants: { full_name: string };
  payments: { status: string; created_at: string }[] | null;
};

const db = () => createAdminClient();

export async function GET(req: Request) {
  try {
    const admin = await requirePermission("participants.read");
    const code = new URL(req.url).searchParams.get("edition")?.trim();
    if (!code) return NextResponse.json({ error: "edition_required" }, { status: 400 });

    const client = db();
    const { data: edition, error: editionError } = await client.from("event_editions")
      .select("id,code,title,starts_at,venue_name,venue_city").eq("code", code).maybeSingle();
    if (editionError) throw editionError;
    if (!edition) return NextResponse.json({ error: "edition_not_found" }, { status: 404 });

    const { data, count, error } = await client.from("registrations")
      .select("id,reference,status,scholarship_amount,participants!inner(full_name),payments(status,created_at)", { count: "exact" })
      .eq("edition_id", edition.id).eq("status", "confirmed").order("reference").limit(10000);
    if (error) throw error;
    if ((count ?? 0) > (data?.length ?? 0)) {
      return NextResponse.json({ error: "too_many_registrations" }, { status: 413 });
    }

    const methods = await supabasePaymentRepository.listMethods(edition.id);
    const now = new Date();
    const registrations = (data ?? []) as unknown as RegistrationRow[];
    const eligible = registrations.filter((registration) => {
      const latestPayment = [...(registration.payments ?? [])]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return ticketIsApproved({
        status: registration.status,
        paymentStatus: latestPayment?.status ?? null,
        scholarshipAmount: Number(registration.scholarship_amount ?? 0),
      }, methods, now);
    });
    if (!eligible.length) return NextResponse.json({ error: "no_eligible_tickets" }, { status: 404 });

    const eventDate = edition.starts_at ? new Date(edition.starts_at).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata", dateStyle: "long", timeStyle: "short",
    }) : "To be announced";
    const venue = [edition.venue_name, edition.venue_city].filter(Boolean).join(", ") || "To be announced";
    const files: Record<string, Uint8Array> = {};
    for (const registration of eligible) {
      const qrPng = await QRCode.toBuffer(tokenFor(registration.id, edition.id), {
        margin: 1, width: 208, errorCorrectionLevel: "H",
      });
      files[`e-pass-${registration.reference.replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`] =
        await generateETicketPdf({
          name: registration.participants.full_name,
          reference: registration.reference,
          eventTitle: edition.title,
          eventDate,
          venue,
          qrPng,
        });
    }

    const archive = zipSync(files, { level: 0 });
    await audit(admin.adminId, "ticket.bulk_downloaded", "edition", edition.id, undefined, { count: eligible.length });
    return new NextResponse(Buffer.from(archive), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="e-passes-${edition.code.replace(/[^A-Za-z0-9._-]/g, "_")}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof ForbiddenError ? "forbidden" : "unavailable" },
      { status: error instanceof ForbiddenError ? 403 : 500 },
    );
  }
}
