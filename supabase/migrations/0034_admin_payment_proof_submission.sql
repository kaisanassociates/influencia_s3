create function public.admin_submit_payment_proof(
  p_payment uuid,
  p_actor uuid,
  p_txn_ref text,
  p_path text,
  p_mime text,
  p_size int
)
returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if p_actor is null or p_path is null or p_size is null or p_size < 1 or p_size > 5242880
    or p_mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
    or (p_txn_ref is not null and p_txn_ref !~ '^[A-Za-z0-9_/-]{6,40}$') then
    raise exception 'invalid_payment_proof' using errcode = 'P0001';
  end if;

  perform set_config('app.actor', p_actor::text, true);
  perform set_config('app.note', 'payment proof submitted by admin', true);
  select * into p from public.payments where id = p_payment for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  if p.status not in ('pending', 'rejected') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  insert into public.payment_proofs (payment_id, storage_path, mime, size_bytes)
  values (p.id, p_path, p_mime, p_size);
  update public.payments
    set status = 'proof_submitted',
        transaction_ref = coalesce(p_txn_ref, transaction_ref),
        rejection_reason = null
    where id = p.id;
  update public.registrations
    set status = 'proof_submitted'
    where id = p.registration_id and status in ('payment_pending', 'submitted', 'proof_submitted');
  perform public.log_payment_event(
    p.id, 'proof_submitted', p.status, 'proof_submitted', p.amount, p_actor,
    jsonb_build_object('txn_ref', p_txn_ref, 'proof', true, 'submitted_by_admin', true)
  );
end $$;

revoke all on function public.admin_submit_payment_proof(uuid, uuid, text, text, text, int) from public, anon, authenticated;
grant execute on function public.admin_submit_payment_proof(uuid, uuid, text, text, text, int) to service_role;
