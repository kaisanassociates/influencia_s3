create index if not exists notifications_registration_created_idx
  on public.notifications (registration_id, created_at desc, id desc)
  include (channel, status);
drop index if exists public.notifications_registration_idx;

create index if not exists registrations_active_edition_created_idx
  on public.registrations (edition_id, created_at desc)
  where removed_at is null;

create index if not exists registrations_removed_edition_created_idx
  on public.registrations (edition_id, created_at desc)
  where removed_at is not null;

create function public.admin_participant_notification_summaries(p_registration_ids uuid[])
returns table (
  registration_id uuid,
  latest_notification_id uuid,
  latest_template_key text,
  latest_channel text,
  latest_status text,
  latest_created_at timestamptz,
  latest_sent_at timestamptz,
  notification_count bigint,
  whatsapp_opened boolean
)
language sql
stable
security invoker
set search_path = public
as $$
  with requested as (
    select distinct ids.registration_id
    from unnest(coalesce(p_registration_ids, '{}'::uuid[])) as ids(registration_id)
    where ids.registration_id is not null
  ),
  notification_stats as (
    select n.registration_id,
      count(*) as notification_count,
      coalesce(bool_or(n.channel = 'whatsapp_link' and n.status = 'opened'), false) as whatsapp_opened
    from public.notifications n
    join requested r on r.registration_id = n.registration_id
    group by n.registration_id
  ),
  latest_notifications as (
    select distinct on (n.registration_id)
      n.registration_id, n.id, n.template_key, n.channel, n.status, n.created_at, n.sent_at
    from public.notifications n
    join requested r on r.registration_id = n.registration_id
    order by n.registration_id, n.created_at desc, n.id desc
  )
  select r.registration_id,
    latest.id,
    latest.template_key,
    latest.channel,
    latest.status,
    latest.created_at,
    latest.sent_at,
    coalesce(stats.notification_count, 0),
    coalesce(stats.whatsapp_opened, false)
  from requested r
  left join latest_notifications latest using (registration_id)
  left join notification_stats stats using (registration_id);
$$;

revoke all on function public.admin_participant_notification_summaries(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_participant_notification_summaries(uuid[]) to service_role;
