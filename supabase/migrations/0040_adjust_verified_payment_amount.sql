create or replace function public.verify_payment_with_scholarship(
  p_payment uuid,
  p_actor uuid,
  p_scholarship_amount numeric
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_registration_id uuid;
  reg registrations;
  pay payments;
  v_original_amount numeric;
  v_adjusted_amount numeric;
  v_existing_adjusted_amount numeric;
  v_adjustment_refunded_amount numeric;
  v_base_due numeric;
  v_old_scholarship numeric;
  v_refunded numeric;
  v_scholarship numeric;
  v_net_due numeric;
  v_discounts jsonb;
  v_verified_now boolean;
  v_adjusted_status payment_status;
begin
  if p_scholarship_amount is null or p_scholarship_amount < 0
    or p_scholarship_amount > 10000000
    or p_scholarship_amount <> round(p_scholarship_amount, 2) then
    raise exception 'invalid_scholarship_amount' using errcode = 'P0001';
  end if;

  select registration_id into v_registration_id from payments where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  select * into reg from registrations where id = v_registration_id for update;
  if not found then raise exception 'registration_not_found' using errcode = 'P0001'; end if;
  select * into pay from payments where id = p_payment for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;

  if pay.status not in ('proof_submitted','under_verification','pending','verified','partially_refunded') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  v_original_amount := coalesce(
    nullif(pay.fee_snapshot->>'original_transaction_amount', '')::numeric,
    pay.amount
  );
  select coalesce(sum((item->>'value')::numeric), 0) into v_old_scholarship
  from jsonb_array_elements(coalesce(pay.fee_snapshot->'discounts', '[]'::jsonb)) item
  where item->>'label' = 'Scholarship award' and item->>'type' = 'fixed';
  v_base_due := greatest(0, coalesce(
    nullif(pay.fee_snapshot->>'base_due', '')::numeric,
    nullif(pay.fee_snapshot->>'final', '')::numeric + v_old_scholarship,
    v_original_amount
  ));
  v_scholarship := least(p_scholarship_amount, v_base_due);
  v_net_due := round(greatest(0, v_base_due - v_scholarship), 2);
  select coalesce(sum(amount), 0) into v_refunded from refunds where payment_id = pay.id;
  v_adjustment_refunded_amount := coalesce(
    nullif(pay.fee_snapshot->>'scholarship_refunded_amount', '')::numeric,
    v_refunded
  );
  v_existing_adjusted_amount := greatest(
    v_adjustment_refunded_amount,
    least(v_original_amount, v_net_due)
  );
  v_adjusted_amount := greatest(
    v_refunded,
    least(v_original_amount, v_net_due)
  );
  v_verified_now := pay.status not in ('verified','partially_refunded');
  v_adjusted_status := case
    when v_verified_now then 'verified'::payment_status
    when v_refunded > 0 and v_refunded >= v_adjusted_amount then 'refunded'::payment_status
    else pay.status
  end;

  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_discounts
  from jsonb_array_elements(coalesce(pay.fee_snapshot->'discounts', '[]'::jsonb)) item
  where item->>'label' <> 'Scholarship award';
  if v_scholarship > 0 then
    v_discounts := v_discounts || jsonb_build_array(jsonb_build_object(
      'label', 'Scholarship award', 'type', 'fixed', 'value', v_scholarship
    ));
  end if;

  if pay.status in ('verified','partially_refunded')
    and reg.scholarship_amount = v_scholarship
    and reg.scholarship_credit_amount = 0
    and pay.amount = v_existing_adjusted_amount then
    return jsonb_build_object('scholarship_amount', v_scholarship, 'credit_due', 0, 'verified_now', false);
  end if;

  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.note', 'Scholarship and payment amount updated', true);
  update registrations
    set scholarship_amount = v_scholarship, scholarship_credit_amount = 0
    where id = reg.id;
  update payments
    set amount = v_adjusted_amount,
        fee_snapshot = pay.fee_snapshot || jsonb_build_object(
          'base_due', v_base_due,
          'discounts', v_discounts,
          'scholarship_amount', v_scholarship,
          'net_due', v_net_due,
          'credit_due', 0,
          'scholarship_refunded_amount', v_refunded,
          'original_transaction_amount', v_original_amount,
          'final', v_adjusted_amount
        ),
        status = v_adjusted_status,
        verified_by = case when v_verified_now then p_actor else verified_by end,
        verified_at = case when v_verified_now then now() else verified_at end,
        rejection_reason = case when v_verified_now then null else rejection_reason end
    where id = pay.id;

  if v_verified_now then
    update registrations set status='under_verification'
      where id=reg.id and status in ('payment_pending','proof_submitted');
    perform log_payment_event(pay.id,'verified',pay.status,'verified',v_adjusted_amount,p_actor,
      jsonb_build_object(
        'scholarship_amount',v_scholarship,
        'net_due',v_net_due,
        'previous_payment_amount',pay.amount,
        'original_transaction_amount',v_original_amount
      ));
  else
    perform log_payment_event(pay.id,'scholarship_adjusted',pay.status,v_adjusted_status,v_adjusted_amount,p_actor,
      jsonb_build_object(
        'previous_scholarship',reg.scholarship_amount,
        'scholarship_amount',v_scholarship,
        'previous_payment_amount',pay.amount,
        'net_due',v_net_due,
        'original_transaction_amount',v_original_amount
      ));
  end if;

  return jsonb_build_object('scholarship_amount', v_scholarship, 'credit_due', 0, 'verified_now', v_verified_now);
end $$;

revoke all on function public.verify_payment_with_scholarship(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.verify_payment_with_scholarship(uuid, uuid, numeric) to service_role;

do $$
declare
  item record;
  v_adjusted_amount numeric;
begin
  for item in
    select r.id as registration_id, r.scholarship_credit_amount,
      p.id as payment_id, p.status, p.amount, p.fee_snapshot,
      coalesce((select sum(f.amount) from public.refunds f where f.payment_id = p.id), 0) as refunded
    from public.registrations r
    join lateral (
      select payment.id, payment.status, payment.amount, payment.fee_snapshot
      from public.payments payment
      where payment.registration_id = r.id
        and payment.status in ('verified', 'partially_refunded')
      order by payment.verified_at desc nulls last, payment.created_at desc
      limit 1
    ) p on true
    where r.scholarship_credit_amount > 0
  loop
    v_adjusted_amount := greatest(item.refunded, round(item.amount - item.scholarship_credit_amount, 2));
    update public.payments
      set amount = v_adjusted_amount,
          fee_snapshot = item.fee_snapshot || jsonb_build_object(
            'original_transaction_amount',
              coalesce(nullif(item.fee_snapshot->>'original_transaction_amount', '')::numeric, item.amount),
            'final', v_adjusted_amount,
            'net_due', greatest(0, v_adjusted_amount - item.refunded),
            'scholarship_refunded_amount', item.refunded,
            'credit_due', 0
          )
      where id = item.payment_id;
    update public.registrations set scholarship_credit_amount = 0 where id = item.registration_id;
    perform public.log_payment_event(item.payment_id, 'scholarship_amount_adjusted', item.status, item.status,
      v_adjusted_amount, null, jsonb_build_object(
        'previous_payment_amount', item.amount,
        'scholarship_adjustment', item.scholarship_credit_amount,
        'original_transaction_amount',
          coalesce(nullif(item.fee_snapshot->>'original_transaction_amount', '')::numeric, item.amount)
      ));
  end loop;
end $$;
