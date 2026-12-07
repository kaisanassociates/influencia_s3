create or replace function public.admin_save_payment_scholarship(
  p_registration uuid,
  p_payment uuid,
  p_scholarship_amount numeric,
  p_scholarship_reason text,
  p_actor uuid
)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  reg public.registrations;
  pay public.payments;
  v_reason text := nullif(trim(coalesce(p_scholarship_reason, '')), '');
  v_old_scholarship numeric;
  v_applied numeric;
  v_base_due numeric;
  v_net_due numeric;
  v_discounts jsonb;
begin
  if p_scholarship_amount is null or p_scholarship_amount < 0
    or p_scholarship_amount > 10000000
    or p_scholarship_amount <> round(p_scholarship_amount, 2) then
    raise exception 'invalid_scholarship_amount' using errcode = 'P0001';
  end if;
  if v_reason is not null and (length(v_reason) < 3 or length(v_reason) > 500) then
    raise exception 'invalid_scholarship_reason' using errcode = 'P0001';
  end if;

  select * into reg from public.registrations where id = p_registration for update;
  if not found then raise exception 'registration_not_found' using errcode = 'P0001'; end if;
  if reg.status in ('confirmed', 'rejected', 'cancelled') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.note', 'Scholarship saved with admin payment proof', true);

  if p_payment is null then
    if exists (
      select 1 from public.payments
      where registration_id = reg.id and status not in ('failed', 'rejected')
    ) then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    update public.registrations
      set scholarship_amount = p_scholarship_amount,
          scholarship_reason = v_reason,
          scholarship_credit_amount = 0,
          payment_ready = true
      where id = reg.id;
    return p_scholarship_amount;
  end if;

  select * into pay from public.payments
  where id = p_payment and registration_id = reg.id
  for update;
  if not found or pay.status not in ('pending', 'rejected') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  select coalesce(sum((item->>'value')::numeric), 0) into v_old_scholarship
  from jsonb_array_elements(coalesce(pay.fee_snapshot->'discounts', '[]'::jsonb)) item
  where item->>'label' = 'Scholarship award' and item->>'type' = 'fixed';
  v_base_due := greatest(0, coalesce(
    nullif(pay.fee_snapshot->>'base_due', '')::numeric,
    nullif(pay.fee_snapshot->>'final', '')::numeric + v_old_scholarship,
    pay.amount
  ));
  v_applied := least(p_scholarship_amount, v_base_due);
  v_net_due := round(greatest(0, v_base_due - v_applied), 2);

  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_discounts
  from jsonb_array_elements(coalesce(pay.fee_snapshot->'discounts', '[]'::jsonb)) item
  where item->>'label' <> 'Scholarship award';
  if v_applied > 0 then
    v_discounts := v_discounts || jsonb_build_array(jsonb_build_object(
      'label', 'Scholarship award', 'type', 'fixed', 'value', v_applied
    ));
  end if;

  update public.registrations
    set scholarship_amount = p_scholarship_amount,
        scholarship_reason = v_reason,
        scholarship_credit_amount = 0,
        payment_ready = true
    where id = reg.id;
  update public.payments
    set fee_snapshot = pay.fee_snapshot || jsonb_build_object(
      'base_due', v_base_due,
      'discounts', v_discounts,
      'scholarship_amount', v_applied,
      'net_due', v_net_due
    )
    where id = pay.id;
  perform public.log_payment_event(pay.id, 'scholarship_saved', pay.status, pay.status, pay.amount, p_actor,
    jsonb_build_object(
      'previous_scholarship', reg.scholarship_amount,
      'scholarship_amount', p_scholarship_amount,
      'applied_to_current_payment', v_applied,
      'scholarship_reason', v_reason
    ));

  return p_scholarship_amount;
end $$;

revoke all on function public.admin_save_payment_scholarship(uuid, uuid, numeric, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_save_payment_scholarship(uuid, uuid, numeric, text, uuid) to service_role;

create or replace function public.admin_verify_payment_with_scholarship(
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

  update public.registrations
  set scholarship_reason = v_reason
  where id = v_registration_id;

  return v_result;
end $$;

revoke all on function public.admin_verify_payment_with_scholarship(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.admin_verify_payment_with_scholarship(uuid, uuid, numeric, text) to service_role;
