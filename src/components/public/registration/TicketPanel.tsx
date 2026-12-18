"use client";
import Image from "next/image";
import { useEffect, useState, useTransition } from "react";
import { downloadMyCertificate, downloadMyTicket, getMyTicket, type Ticket } from "@/modules/ops/actions";

/** Shown only to a confirmed participant who has proven reference + contact. */
export function TicketPanel({ reference, contact }: { reference: string; contact: string }) {
  const [t, setT] = useState<Ticket | null | undefined>(undefined);
  const [busy, start] = useTransition(); const [err, setErr] = useState(false);
  const [ticketErr, setTicketErr] = useState(false);
  useEffect(() => { let live = true; void getMyTicket(reference, contact).then((r) => { if (live) setT(r); }); return () => { live = false; }; }, [reference, contact]);
  if (t === undefined) return <p className="mt-6 text-sm text-charcoal/70">Loading your ticket…</p>;
  if (!t) return <p role="alert" className="mt-6 text-sm text-red-700">We couldn’t load your ticket. Refresh the page or contact the organizers.</p>;
  return (
    <section className="mt-6 rounded-2xl border border-emerald-300 bg-emerald-50 p-6">
      <h3 className="font-sans text-2xl font-semibold">Your confirmed e-ticket</h3>
      <p className="mt-1 font-sans text-sm text-charcoal/75">Thank you for registering. Your seat is approved and your payment is verified or covered by your scholarship.</p>
      <p className="mt-4 font-sans text-sm text-charcoal/75">Show this personal QR code at the registration desk. Download the ticket image to attach it manually in WhatsApp; please don’t share it publicly.</p>
      <Image unoptimized src={t.imageDataUrl} alt={`Confirmed Influencia e-ticket for ${reference}`} width={1063} height={1417} className="mt-4 h-auto w-full rounded-xl" />
      <div className="mt-5">
        <button type="button" disabled={busy} className="rounded-full bg-crimson px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] text-white hover:bg-maroon disabled:opacity-60" onClick={() => start(async () => {
          setTicketErr(false); const f = await downloadMyTicket(reference, contact);
          if (!f) { setTicketErr(true); return; }
          const blob = new Blob([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], { type: "image/png" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a"); a.href = url; a.download = f.filename; a.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        })}>{busy ? "Preparing…" : "Download e-ticket image (PNG)"}</button>
        {ticketErr && <p role="alert" className="mt-2 text-sm text-red-700">E-ticket unavailable right now.</p>}
      </div>
      {t.certificate && (
        <div className="mt-5"><button type="button" disabled={busy} className="rounded-full bg-crimson px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] text-white hover:bg-maroon disabled:opacity-60" onClick={() => start(async () => {
          setErr(false); const f = await downloadMyCertificate(reference, contact);
          if (!f) { setErr(true); return; }
          const blob = new Blob([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], { type: "application/pdf" });
          const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = f.filename; a.click(); URL.revokeObjectURL(a.href);
        })}>{busy ? "Preparing…" : "Download certificate (PDF)"}</button>{err && <p role="alert" className="mt-2 text-sm text-red-700">Certificate unavailable right now.</p>}</div>)}
    </section>
  );
}
