import Link from "next/link";
import { requirePageAccess } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { latestPayment, listRegistrations, PAGE_SIZE, resolveEdition } from "@/modules/admin/queries";
import { ALL_CATEGORIES } from "@/modules/registration/categories";
import { TEMPLATE_LABELS, type TemplateKey } from "@/modules/notifications/templates";
import { Badge, btn, btnGhost, EditionSwitcher, field, Flash, PageTitle, Td, Th, type SP } from "@/components/admin/ui";

const STATUSES = ["submitted", "payment_pending", "proof_submitted", "under_verification", "confirmed", "rejected", "cancelled", "waitlisted"];

function isMissingRemovalColumn(error: unknown) {
  if (typeof error !== "object" || error === null) return false;
  const message = "message" in error && typeof error.message === "string" ? error.message.toLowerCase() : "";
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  return message.includes("removed_at") &&
    (message.includes("column") || message.includes("schema cache") || code === "42703" || code === "PGRST204");
}

export default async function Page({ searchParams }: { searchParams: SP }) {
  const admin = await requirePageAccess("participants.read");
  const sp = await searchParams;
  const allEditionsView = sp.edition === "all";
  const { edition, all } = await resolveEdition(allEditionsView ? undefined : sp.edition);
  if (!edition && !allEditionsView) return <><PageTitle>Participants</PageTitle><p>No edition exists yet.</p></>;

  const page = Math.max(1, Number(sp.page) || 1);
  const removed = sp.removed === "true";
  let result: Awaited<ReturnType<typeof listRegistrations>>;
  try {
    result = await listRegistrations(allEditionsView ? null : edition?.id ?? null, { q: sp.q, status: sp.status, category: sp.category, removed, page });
  } catch (error) {
    if (!isMissingRemovalColumn(error)) throw error;
    return (
      <>
        <PageTitle>Participants</PageTitle>
        <div role="alert" className="rounded-2xl border border-crimson/30 bg-white p-5">
          <h2 className="font-semibold text-crimson">Database update required</h2>
          <p className="mt-2 text-sm text-charcoal/80">
            The participant-removal database migration is missing or not yet available to the API.
            Ask the Supabase project owner to apply <code>supabase/migrations/0019_registration_list_removal.sql</code>,
            then reload this page.
          </p>
        </div>
      </>
    );
  }
  const { rows, total } = result;
  const qs = (overrides: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    const values = { edition: allEditionsView ? "all" : edition?.code, q: sp.q, status: sp.status, category: sp.category, removed: sp.removed, ...overrides };
    for (const [key, value] of Object.entries(values)) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    return `?${params.toString()}`;
  };
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canWrite = can(admin.role, "participants.write");

  return (
    <main>
      <PageTitle actions={<div className="flex flex-wrap gap-2">
        {edition && <a className={btnGhost} href={`/admin/participants/e-passes?edition=${encodeURIComponent(edition.code)}`}>Download eligible e-passes (ZIP)</a>}
        <a className={btnGhost} href={`/admin/export/registrations${qs({ page: undefined })}`}>Export CSV</a>
      </div>}>
        {allEditionsView ? "All participants" : "Participants"}
      </PageTitle>
      {edition && <p className="mb-4 text-sm text-charcoal/70">The ZIP contains one PDF e-ticket per confirmed participant whose payment is verified or fee is fully covered by a scholarship.</p>}
      <Flash ok={sp.ok} err={sp.err} />
      {allEditionsView ? (
        <nav aria-label="Edition" className="mb-4 flex flex-wrap gap-2 text-sm">
          <Link href="/admin/participants?edition=all" className="rounded-full border border-crimson bg-crimson px-3 py-1 text-white">All editions</Link>
          {all.map((item) => (
            <Link key={item.id} href={`/admin/participants?edition=${item.code}`} className="rounded-full border border-charcoal/20 bg-white px-3 py-1">
              {item.code}
            </Link>
          ))}
        </nav>
      ) : edition ? (
        <>
          <EditionSwitcher all={all} current={edition} base="/admin/participants" />
          <p className="mb-4 text-sm"><Link className="text-crimson underline" href="/admin/participants?edition=all">View all editions</Link></p>
        </>
      ) : null}
      <p className="mb-4 text-sm text-charcoal/70">
        Open a participant’s details to change registration status or manage active-list visibility. Removing from the active list does not delete payment or audit records, or cancel the seat.
      </p>

      <form className="mb-5 grid gap-3 sm:grid-cols-[1fr_11rem_13rem_11rem_auto]">
        <input type="hidden" name="edition" value={allEditionsView ? "all" : edition?.code ?? ""} />
        <input name="q" defaultValue={sp.q} placeholder="Search name, email, mobile, organization" aria-label="Search" className={field} />
        <select name="status" defaultValue={sp.status ?? ""} aria-label="Status" className={field}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
        <select name="category" defaultValue={sp.category ?? ""} aria-label="Category" className={field}><option value="">All categories</option>{ALL_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
        <select name="removed" defaultValue={removed ? "true" : "false"} aria-label="List visibility" className={field}><option value="false">Active list</option><option value="true">Removed</option></select>
        <button className={btn}>Filter</button>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-charcoal/10 bg-white">
        <table className="w-full text-sm">
          <thead className="border-b border-charcoal/10">
            <tr>{allEditionsView && <Th>Edition</Th>}<Th>Reference</Th><Th>Name</Th><Th>Contact</Th><Th>Category</Th><Th>Registration</Th><Th>Payment</Th><Th>Notifications</Th><Th>Actions</Th></tr>
          </thead>
          <tbody className="divide-y divide-charcoal/5">
            {rows.map((registration) => {
              return (
              <tr key={registration.id} className="hover:bg-warm">
                {allEditionsView && <Td>{registration.event_editions?.code ?? "—"}</Td>}
                <Td>
                  <Link className="font-medium text-crimson underline" href={`/admin/participants/${registration.id}`}>
                    {registration.reference}
                  </Link>
                </Td>
                <Td>
                  {registration.participants.full_name}
                  <div className="text-xs text-charcoal/60">{registration.participants.organization}</div>
                </Td>
                <Td>
                  <div>{registration.participants.email}</div>
                  <div className="text-xs text-charcoal/60">{registration.participants.mobile}</div>
                </Td>
                <Td>{ALL_CATEGORIES.find((category) => category.value === registration.category)?.label}</Td>
                <Td>
                  <Badge value={registration.status} />
                  {registration.removed_at && <p className="mt-1 text-xs text-charcoal/60">Removed from active list</p>}
                </Td>
                <Td><Badge value={latestPayment(registration)?.status} /></Td>
                <Td className="min-w-48">
                  {registration.notifications.length > 0 ? (
                    <>
                      <p className="font-medium">
                        {TEMPLATE_LABELS[registration.notifications[0].template_key as TemplateKey] ??
                          registration.notifications[0].template_key.replace(/_/g, " ")}
                      </p>
                      <p className="text-xs text-charcoal/70">
                        {registration.notifications[0].channel === "whatsapp_link" ? "WhatsApp link" : registration.notifications[0].channel}
                        {" · "}
                        <span className={registration.notifications[0].status === "sent" ? "text-emerald-800" : registration.notifications[0].status === "failed" ? "text-red-700" : "text-amber-800"}>
                          {registration.notifications[0].status}
                        </span>
                      </p>
                      <Link className="text-xs text-crimson underline" href={`/admin/participants/${registration.id}#notification-history`}>
                        History ({registration.notificationCount})
                      </Link>
                      {registration.whatsappOpened && <span role="img" aria-label="WhatsApp link opened" title="WhatsApp link opened" className="ml-2 font-semibold text-emerald-700">✓</span>}
                    </>
                  ) : <span className="text-xs text-charcoal/60">None recorded</span>}
                </Td>
                <Td>
                  {canWrite && (
                    <Link className="mb-2 inline-block text-crimson underline" href={`/admin/participants/${registration.id}`}>
                      Edit participant
                    </Link>
                  )}
                </Td>
              </tr>
              );
            })}
            {rows.length === 0 && <tr><Td className="py-8 text-center text-charcoal/60">No registrations match.</Td></tr>}
          </tbody></table>
      </div>

      <p className="mt-4 flex items-center gap-4 text-sm">{total} result{total === 1 ? "" : "s"} · page {page} of {pages}
        {page > 1 && <Link className="text-crimson underline" href={qs({ page: page - 1 })}>Previous</Link>}
        {page < pages && <Link className="text-crimson underline" href={qs({ page: page + 1 })}>Next</Link>}</p>
    </main>
  );
}
