import { requirePageAccess } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveEdition } from "@/modules/admin/queries";
import { emailConfigured } from "@/modules/notifications/email";
import { DEFAULTS, TEMPLATE_KEYS, TEMPLATE_LABELS, VARIABLES } from "@/modules/notifications/templates";
import { getNotificationAutomationSettings } from "@/modules/notifications/settings";
import { whatsappConfigured } from "@/modules/notifications/whatsapp";
import { BULK_KEYS } from "@/modules/ops/schemas";
import { resetNotificationTemplate, saveCustomNotificationTemplate, saveNotificationAutomation, saveNotificationTemplate, sendBulk } from "@/modules/ops/actions";
import { btn, btnGhost, Card, EditionSwitcher, field, Flash, PageTitle, Td, Th, when, type SP } from "@/components/admin/ui";

// Bulk email / PDF / export work can exceed the platform default timeout.
export const maxDuration = 60;

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await requirePageAccess(["participants.write", "settings.manage"]);
  const sp = await searchParams; const { edition, all } = await resolveEdition(sp.edition);
  const db = createAdminClient();
  const [{ data: saved }, { data: log }, automation] = await Promise.all([
    db.from("notification_templates").select("key,subject,body,label,whatsapp_template_name"),
    db.from("notifications").select("id,channel,template_key,status,error,created_at,registrations(reference)").order("created_at", { ascending: false }).limit(60),
    getNotificationAutomationSettings(),
  ]);
  const custom = new Map((saved ?? []).map((t) => [t.key, t]));
  const configured = emailConfigured(), whatsappIsConfigured = whatsappConfigured();
  const cronIsConfigured = Boolean(process.env.CRON_SECRET);
  return (
    <>
      <PageTitle>Notifications</PageTitle><Flash ok={sp.ok} err={sp.err} />
      {!configured && <p role="alert" className="mb-4 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">Email sending is not configured. Set <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_REFRESH_TOKEN</code>, and <code>EMAIL_FROM</code> on the server. Attempts will be recorded as failed.</p>}
      {!whatsappIsConfigured && <p role="alert" className="mb-4 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">WhatsApp automatic sending is not configured. Set <code>WHATSAPP_ACCESS_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, and <code>WHATSAPP_GRAPH_API_VERSION</code> on the server. Use Meta WhatsApp Cloud API credentials; do not enter secrets here.</p>}
      {automation.scheduledEnabled && !cronIsConfigured && <p role="alert" className="mb-4 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">Scheduled notifications are enabled but the cron endpoint is not protected yet. Set <code>CRON_SECRET</code> in the server environment and Vercel project settings.</p>}
      {can(a.role, "settings.manage") && <Card title="Automatic message schedule">
        <p className="mb-4 text-sm text-charcoal/70">
          Registration, payment, approval, and rejection messages are sent when those actions happen. Scheduled event messages are checked daily at about 9:00 AM India time. Vercel Free may delay the run by up to an hour.
        </p>
        <form action={saveNotificationAutomation} className="space-y-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="scheduled_enabled" defaultChecked={automation.scheduledEnabled} /> Automatically send event reminder, event-day, and post-event messages</label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Reminder (days before event)<input name="reminder_days_before" type="number" min="1" max="30" required defaultValue={automation.reminderDaysBefore} className={`${field} mt-1`} /></label>
            <label className="text-sm">Thank-you (days after event)<input name="post_event_days_after" type="number" min="1" max="30" required defaultValue={automation.postEventDaysAfter} className={`${field} mt-1`} /></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="event_day_enabled" defaultChecked={automation.eventDayEnabled} /> Send event-day instructions on the event date</label>
          <div>
            <h3 className="font-medium">Approved WhatsApp template names</h3>
            <p className="mb-3 text-xs text-charcoal/60">Enter the exact Meta template names and language. Each template needs one body variable (<code>{"{{1}}"}</code>) for the message text. The registration acknowledgement and registration-approved templates also need an IMAGE header for their personalized ticket; the approved ticket includes the valid check-in QR. Templates are sent only to participants who opt in on the registration form.</p>
            <label className="mb-3 block text-sm">Template language code<input name="template_language" required defaultValue={automation.templateLanguage} className={`${field} mt-1 sm:max-w-xs`} placeholder="en" /></label>
            <div className="grid gap-3 sm:grid-cols-2">{TEMPLATE_KEYS.map((key) => (
              <label key={key} className="text-sm">{TEMPLATE_LABELS[key]}<input name={`template_${key}`} required defaultValue={automation.whatsappTemplates[key]} className={`${field} mt-1`} /></label>
            ))}</div>
          </div>
          <button className={btn}>Save automatic message settings</button>
        </form>
      </Card>}
      {edition && can(a.role, "participants.write") && (<>
        <EditionSwitcher all={all} current={edition} base="/admin/notifications" />
        <Card title="Send to all confirmed participants"><p className="mb-3 text-sm text-charcoal/70">Sends the selected email and WhatsApp messages only to participants who opted in.</p><form action={sendBulk} className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end"><input type="hidden" name="code" value={edition.code} />
          <label className="text-sm">Message<select name="key" className={`${field} mt-1`}>{BULK_KEYS.map((k) => <option key={k} value={k}>{TEMPLATE_LABELS[k]}</option>)}</select></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" required /> I confirm this goes to every confirmed participant</label><button className={btn}>Send</button></form></Card></>)}
      {can(a.role, "settings.manage") && <Card title="Message templates" className="mt-6">
        <p className="mb-3 text-sm text-charcoal/70">Variables: {VARIABLES.map((v) => <code key={v} className="mr-2">{`{{${v}}}`}</code>)}. <code>{"{{group_link}}"}</code> is filled only for confirmed participants.</p>
        <div className="space-y-3">{TEMPLATE_KEYS.map((k) => { const t = custom.get(k) ?? DEFAULTS[k]; return (
          <details key={k} className="rounded-xl border border-charcoal/10 p-4"><summary className="cursor-pointer font-medium">{TEMPLATE_LABELS[k]} {custom.has(k) && <span className="ml-2 text-xs text-crimson">customised</span>}</summary>
            <form action={saveNotificationTemplate} className="mt-3 space-y-3"><input type="hidden" name="key" value={k} />
              <input name="subject" defaultValue={t.subject ?? ""} className={field} aria-label="Subject" /><textarea name="body" rows={9} defaultValue={t.body} className={`${field} font-mono`} aria-label="Body" />
              <button className={btn}>Save</button></form>
            {custom.has(k) && <form action={resetNotificationTemplate} className="mt-2"><input type="hidden" name="key" value={k} /><button className={btnGhost}>Reset to default</button></form>}</details>); })}</div></Card>}
      {can(a.role, "settings.manage") && <Card title="Custom notification options" className="mt-6">
        <p className="mb-4 text-sm text-charcoal/70">Create messages that administrators can send from any participant record. WhatsApp sends use the exact approved Meta template name below and one body variable (<code>{"{{1}}"}</code>); automatic schedules and bulk sends remain limited to the built-in options.</p>
        <form action={saveCustomNotificationTemplate} className="mb-6 grid gap-3 rounded-xl border border-charcoal/10 p-4">
          <h3 className="font-medium">Add notification option</h3>
          <label className="text-sm">Option name<input name="label" required minLength={3} maxLength={80} className={`${field} mt-1`} /></label>
          <label className="text-sm">Email subject<input name="subject" required minLength={3} maxLength={150} className={`${field} mt-1`} /></label>
          <label className="text-sm">Message body<textarea name="body" rows={6} required minLength={10} maxLength={4000} className={`${field} mt-1 font-mono`} /></label>
          <label className="text-sm">Approved WhatsApp template name<input name="whatsapp_template_name" required pattern="[a-z0-9_]{1,512}" className={`${field} mt-1`} /></label>
          <button className={btn}>Add notification option</button>
        </form>
        <div className="space-y-3">{(saved ?? []).filter((t) => t.label).map((t) => (
          <details key={t.key} className="rounded-xl border border-charcoal/10 p-4">
            <summary className="cursor-pointer font-medium">{t.label}</summary>
            <form action={saveCustomNotificationTemplate} className="mt-3 space-y-3">
              <input type="hidden" name="key" value={t.key} />
              <label className="block text-sm">Option name<input name="label" required minLength={3} maxLength={80} defaultValue={t.label} className={`${field} mt-1`} /></label>
              <label className="block text-sm">Email subject<input name="subject" required minLength={3} maxLength={150} defaultValue={t.subject ?? ""} className={`${field} mt-1`} /></label>
              <label className="block text-sm">Message body<textarea name="body" rows={6} required minLength={10} maxLength={4000} defaultValue={t.body} className={`${field} mt-1 font-mono`} /></label>
              <label className="block text-sm">Approved WhatsApp template name<input name="whatsapp_template_name" required pattern="[a-z0-9_]{1,512}" defaultValue={t.whatsapp_template_name ?? ""} className={`${field} mt-1`} /></label>
              <button className={btn}>Save custom option</button>
            </form>
          </details>
        ))}</div>
      </Card>}
      <Card title="Recent notifications" className="mt-6"><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>When</Th><Th>Reference</Th><Th>Type</Th><Th>Channel</Th><Th>Result</Th></tr></thead><tbody className="divide-y divide-charcoal/5">
        {(log ?? []).map((n) => <tr key={n.id}><Td>{when(n.created_at)}</Td><Td>{(n.registrations as unknown as { reference: string } | null)?.reference ?? "—"}</Td><Td>{n.template_key.replace(/_/g, " ")}</Td><Td>{n.channel === "whatsapp_link" ? "WhatsApp link" : n.channel === "whatsapp" ? "WhatsApp" : n.channel}</Td><Td className={n.status === "failed" ? "text-red-700" : n.status === "sent" ? "text-emerald-800" : "text-amber-800"}>{n.status}{n.error ? ` (${n.error})` : ""}</Td></tr>)}
        {!log?.length && <tr><Td className="py-6 text-center text-charcoal/60">No notification activity yet.</Td></tr>}</tbody></table></div></Card>
    </>
  );
}
