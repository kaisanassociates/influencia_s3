create or replace function public.admin_adjust_verified_payment_amount(
  p_payment uuid,
  p_actor uuid,
  p_amount numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration_id uuid;
  reg registrations;
  pay payments;
  v_refunded numeric;
  v_status payment_status;
  v_reason text;
  v_original_amount numeric;
begin
  if p_amount is null or p_amount < 0 or p_amount > 10000000
    or p_amount <> round(p_amount, 2) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  v_reason := btrim(coalesce(p_reason, ''));
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;

  select registration_id into v_registration_id
  from public.payments
  where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;

  select * into reg
  from public.registrations
  where id = v_registration_id
  for update;
  if not found then raise exception 'registration_not_found' using errcode = 'P0001'; end if;

  select * into pay
  from public.payments
  where id = p_payment
  for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  if pay.status not in ('verified', 'partially_refunded') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_refunded
  from public.refunds
  where payment_id = pay.id;
  if p_amount < v_refunded then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  v_status := case
    when v_refunded = p_amount then 'refunded'::payment_status
    when v_refunded > 0 then 'partially_refunded'::payment_status
    else 'verified'::payment_status
  end;
  v_original_amount := coalesce(
    nullif(pay.fee_snapshot->>'original_transaction_amount', '')::numeric,
    pay.amount
  );

  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.note', 'Admin adjusted verified payment total', true);

  update public.registrations
    set scholarship_credit_amount = 0
    where id = reg.id and scholarship_credit_amount <> 0;

  update public.payments
    set amount = p_amount,
        status = v_status,
        fee_snapshot = pay.fee_snapshot || jsonb_build_object(
          'original_transaction_amount', v_original_amount,
          'final', p_amount,
          'net_due', greatest(0, p_amount - v_refunded),
          'credit_due', 0,
          'admin_amount_adjustment', jsonb_build_object(
            'previous_amount', pay.amount,
            'new_amount', p_amount,
            'reason', v_reason,
            'adjusted_at', now(),
            'adjusted_by', p_actor
          )
        )
    where id = pay.id;

  perform public.log_payment_event(
    pay.id,
    'amount_adjusted',
    pay.status,
    v_status,
    p_amount,
    p_actor,
    jsonb_build_object(
      'previous_amount', pay.amount,
      'new_amount', p_amount,
      'original_transaction_amount', v_original_amount,
      'refund_total', v_refunded,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'previous_amount', pay.amount,
    'amount', p_amount,
    'status', v_status
  );
end
$$;

revoke all on function public.admin_adjust_verified_payment_amount(uuid, uuid, numeric, text)
  from public, anon, authenticated;
grant execute on function public.admin_adjust_verified_payment_amount(uuid, uuid, numeric, text)
  to service_role;
