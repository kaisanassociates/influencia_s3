alter table public.registrations
  add column scholarship_reason text,
  add constraint registrations_scholarship_reason_length
    check (scholarship_reason is null or length(trim(scholarship_reason)) between 3 and 500);

create function public.admin_verify_payment_with_scholarship(
  p_payment uuid,
  p_actor uuid,
  p_scholarship_amount numeric,
  p_scholarship_reason text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_registration_id uuid;
  v_result jsonb;
  v_applied numeric;
  v_reason text := nullif(trim(coalesce(p_scholarship_reason, '')), '');
begin
  if v_reason is not null and (length(v_reason) < 3 or length(v_reason) > 500) then
    raise exception 'invalid_scholarship_reason' using errcode = 'P0001';
  end if;

  select registration_id into v_registration_id
  from public.payments where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;

  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.note', 'Scholarship reason updated', true);
  v_result := public.verify_payment_with_scholarship(p_payment, p_actor, p_scholarship_amount);
  v_applied := coalesce((v_result->>'scholarship_amount')::numeric, 0);

  update public.registrations
  set scholarship_reason = case when v_applied > 0 then v_reason else null end
  where id = v_registration_id;

  return v_result;
end $$;

revoke all on function public.admin_verify_payment_with_scholarship(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.admin_verify_payment_with_scholarship(uuid, uuid, numeric, text) to service_role;
