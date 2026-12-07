alter table public.payments
  add column admin_remark text,
  add constraint payments_admin_remark_length
    check (admin_remark is null or length(admin_remark) <= 500);

create function public.admin_submit_payment_proof(
  p_payment uuid,
  p_actor uuid,
  p_txn_ref text,
  p_path text,
  p_mime text,
  p_size int,
  p_admin_remark text
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  p public.payments;
  v_status public.payment_status;
  v_remark text := nullif(trim(coalesce(p_admin_remark, '')), '');
begin
  if p_actor is null
    or (p_txn_ref is not null and p_txn_ref !~ '^[A-Za-z0-9_/-]{6,40}$')
    or length(coalesce(p_admin_remark, '')) > 500
    or not (
      (p_path is null and p_mime is null and p_size is null)
      or (
        p_path is not null
        and p_mime is not null
        and p_size is not null
        and p_size between 1 and 5242880
        and p_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
      )
    ) then
    raise exception 'invalid_payment_proof' using errcode = 'P0001';
  end if;

  perform set_config('app.actor', p_actor::text, true);
  perform set_config('app.note', 'payment details submitted by admin', true);
  select * into p from public.payments where id = p_payment for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  if p.status not in ('pending', 'rejected') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  v_status := case
    when p_path is null then 'pending'::public.payment_status
    else 'proof_submitted'::public.payment_status
  end;
  if p_path is not null then
    insert into public.payment_proofs (payment_id, storage_path, mime, size_bytes)
    values (p.id, p_path, p_mime, p_size);
  end if;

  update public.payments
    set status = v_status,
        transaction_ref = coalesce(p_txn_ref, transaction_ref),
        admin_remark = v_remark,
        rejection_reason = null
    where id = p.id;
  update public.registrations
    set status = case when p_path is null
      then 'payment_pending'::public.registration_status
      else 'proof_submitted'::public.registration_status
    end
    where id = p.registration_id and status in ('payment_pending', 'submitted', 'proof_submitted');
  perform public.log_payment_event(
    p.id,
    case when p_path is null then 'payment_saved_without_proof' else 'proof_submitted' end,
    p.status,
    v_status,
    p.amount,
    p_actor,
    jsonb_build_object(
      'txn_ref', p_txn_ref,
      'proof', p_path is not null,
      'submitted_by_admin', true,
      'admin_remark', v_remark
    )
  );
end $$;

revoke all on function public.admin_submit_payment_proof(uuid, uuid, text, text, text, int, text) from public, anon, authenticated;
grant execute on function public.admin_submit_payment_proof(uuid, uuid, text, text, text, int, text) to service_role;
