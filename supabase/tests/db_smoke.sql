-- Run against a scratch DB after migrations. Prints PASS/FAIL lines.
\set ON_ERROR_STOP off
update event_editions set capacity = 1 where code='INF3';
set role service_role;
select 'PASS register' where (select reference from register_for_edition('INF3',
  '{"full_name":"Test One","email":"a@example.test","mobile":"9000000001","category":"student"}')) like 'INF3-%';
do $$ declare stored_name text; begin
  select full_name into stored_name from participants where email='a@example.test';
  if stored_name <> 'TEST ONE' then raise exception 'FAIL participant name not uppercased on registration: %', stored_name; end if;
  raise notice 'PASS participant name uppercased on registration';

  update participants set full_name='tEsT oNe' where email='a@example.test';
  select full_name into stored_name from participants where email='a@example.test';
  if stored_name <> 'TEST ONE' then raise exception 'FAIL participant name not uppercased on update: %', stored_name; end if;
  raise notice 'PASS participant name uppercased on update';
end $$;
do $$ declare rid uuid; summary record; begin
  select r.id into rid
  from registrations r join participants p on p.id=r.participant_id
  where p.email='a@example.test';
  insert into notifications (registration_id,channel,template_key,status,created_at)
    values
      (rid,'email','registration_ack','sent',now()-interval '1 minute'),
      (rid,'whatsapp_link','payment_ack','opened',now());

  select * into summary
  from admin_participant_notification_summaries(array[rid]);
  if summary.registration_id is distinct from rid
    or summary.latest_template_key <> 'payment_ack'
    or summary.latest_channel <> 'whatsapp_link'
    or summary.notification_count <> 2
    or not summary.whatsapp_opened then
    raise exception 'FAIL participant notification summary';
  end if;
  raise notice 'PASS participant notification summary';

  select * into summary
  from admin_participant_notification_summaries(array[gen_random_uuid()]);
  if summary.latest_notification_id is not null
    or summary.notification_count <> 0
    or summary.whatsapp_opened then
    raise exception 'FAIL empty participant notification summary';
  end if;
  raise notice 'PASS empty participant notification summary';
end $$;
select 'PASS duplicate blocked' where not exists (select 1) and false;
do $$ begin
  perform register_for_edition('INF3','{"full_name":"Test One","email":"A@example.test","mobile":"9000000001","category":"student"}');
  raise notice 'FAIL duplicate not blocked';
exception when others then raise notice 'PASS duplicate blocked: %', sqlerrm; end $$;
do $$ begin
  perform register_for_edition('INF3','{"full_name":"Bad Cat","email":"c@example.test","mobile":"9","category":"nope"}');
  raise notice 'FAIL bad category accepted';
exception when others then raise notice 'PASS invalid category rejected'; end $$;
select register_for_edition('INF3','{"full_name":"Test Two","email":"b@example.test","mobile":"9000000002","category":"manager_leader"}') \gset
reset role;
select 'PASS pending not counted' where (select count(*) from registrations where status='confirmed')=0;
set role service_role;
do $$ declare r record; begin
  select id into r from registrations where participant_id=(select id from participants where email='a@example.test');
  raise notice 'first confirm -> %', confirm_registration(r.id, null);
  select id into r from registrations where participant_id=(select id from participants where email='b@example.test');
  begin perform confirm_registration(r.id, null); raise notice 'FAIL overbooked';
  exception when others then raise notice 'PASS capacity enforced: %', sqlerrm; end;
  begin update registrations set status='confirmed' where id=r.id; raise notice 'FAIL trigger bypass';
  exception when others then raise notice 'PASS trigger blocks direct update: %', sqlerrm; end;
end $$;
-- deadline
reset role;
update event_editions set registration_deadline = now() - interval '1 day';
set role service_role;
do $$ begin
  perform register_for_edition('INF3','{"full_name":"Late","email":"l@example.test","mobile":"9","category":"student"}');
  raise notice 'FAIL deadline ignored';
exception when others then raise notice 'PASS deadline enforced: %', sqlerrm; end $$;
-- anonymous access
set role anon;
do $$ begin perform 1 from participants limit 1; raise notice 'FAIL anon read participants'; exception when insufficient_privilege then raise notice 'PASS anon denied participants'; end $$;
do $$ begin perform register_for_edition('INF3','{}'); raise notice 'FAIL anon can call register'; exception when others then raise notice 'PASS anon cannot call register_for_edition'; end $$;
do $$ begin insert into audit_logs(action) values('x'); raise notice 'FAIL anon insert'; exception when others then raise notice 'PASS anon cannot write audit'; end $$;
-- authenticated non-admin
reset role; set role authenticated;
select 'PASS authenticated non-admin sees 0 payments' where (select count(*) from payments)=0;
select 'PASS authenticated non-admin sees 0 registrations' where (select count(*) from registrations)=0;

-- edition deletion: linked content blocks deletion, but an unused draft can be removed
reset role; set role service_role;
do $$ declare ev uuid; eid uuid; n int; begin
  select id into ev from events order by created_at limit 1;
  select coalesce(max(edition_number),0)+1 into n from event_editions where event_id=ev;
  insert into event_editions (event_id,edition_number,code,title,status,registration_open)
    values (ev,n,'DELTEST','Deletion test','draft',false) returning id into eid;
  insert into media_gallery (edition_id,storage_path) values (eid,'deletion-test.jpg');
  begin
    perform delete_unused_edition(eid);
    raise exception 'FAIL linked edition was deleted';
  exception when others then
    if sqlerrm = 'edition_in_use' then raise notice 'PASS linked edition deletion blocked';
    else raise; end if;
  end;
  delete from media_gallery where edition_id=eid;
  perform delete_unused_edition(eid);
  if exists (select 1 from event_editions where id=eid) then raise exception 'FAIL unused edition remains'; end if;
  raise notice 'PASS unused draft edition deleted';
end $$;

-- Permanent participant deletion purges linked records, files, webhooks, and audit details.
do $$ declare
  pid uuid := gen_random_uuid();
  rid uuid := gen_random_uuid();
  pay uuid := gen_random_uuid();
  cert uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  ref text := 'ERASE-' || substr(gen_random_uuid()::text, 1, 8);
  code text := 'CERT-ERASE-' || substr(gen_random_uuid()::text, 1, 8);
  preview jsonb;
begin
  insert into participants (id,full_name,email,mobile)
    values (pid,'Erasure Test','erase@example.test','9000000099');
  insert into registrations (id,edition_id,participant_id,reference,category,consent_at)
    select rid,id,pid,ref,'student',now() from event_editions where code='INF3';
  insert into registration_history (registration_id,to_status,note) values (rid,'submitted','test data');
  insert into attendance (registration_id,method) values (rid,'manual');
  insert into certificates (id,registration_id,certificate_code,pdf_path) values (cert,rid,code,'certificates/erase-test.pdf');
  insert into notifications (registration_id,channel,template_key) values (rid,'email','registration_ack');
  insert into payments (id,registration_id,method_code,status,amount,currency,fee_snapshot,gateway_order_id,gateway_payment_id)
    values (pay,rid,'venue','pending',100,'INR','{}','order_erase_test','pay_erase_test');
  insert into payment_events (payment_id,event_type,to_status,amount,data)
    values (pay,'created','pending',100,'{"email":"erase@example.test"}');
  insert into payment_proofs (payment_id,storage_path,mime,size_bytes)
    values (pay,rid::text || '/erase-test.pdf','application/pdf',42);
  insert into refunds (payment_id,amount,reason,recorded_by) values (pay,1,'test',actor);
  insert into payment_webhooks (provider,event_id,payload,signature_valid)
    values ('razorpay','erase-event-test-' || substr(gen_random_uuid()::text,1,8),
      '{"payload":{"payment":{"entity":{"id":"pay_erase_test","order_id":"order_erase_test"}}}}',true);
  insert into audit_logs (action,entity_type,entity_id,before)
    values
      ('participant.updated','participant',pid::text,'{"email":"erase@example.test"}'),
      ('attendance.checked_in','registration',ref,'{"name":"Erasure Test"}'),
      ('payment.verified','payment',pay::text,'{"email":"erase@example.test"}');

  preview := admin_delete_participant(pid,actor,'erase@example.test',true,null);
  if jsonb_array_length(coalesce(preview->'paymentProofPaths','[]'::jsonb)) <> 1
    or jsonb_array_length(coalesce(preview->'certificatePdfPaths','[]'::jsonb)) <> 1
    or not exists (select 1 from participants where id=pid) then
    raise exception 'FAIL participant deletion preview';
  end if;

  perform admin_delete_participant(pid,actor,'erase@example.test',false,preview);
  if exists (select 1 from participants where id=pid)
    or exists (select 1 from registrations where id=rid)
    or exists (select 1 from registration_history where registration_id=rid)
    or exists (select 1 from attendance where registration_id=rid)
    or exists (select 1 from certificates where id=cert)
    or exists (select 1 from notifications where registration_id=rid)
    or exists (select 1 from payments where id=pay)
    or exists (select 1 from payment_events where payment_id=pay)
    or exists (select 1 from payment_proofs where payment_id=pay)
    or exists (select 1 from refunds where payment_id=pay)
    or exists (select 1 from payment_webhooks where event_id like 'erase-event-test-%')
    or exists (select 1 from audit_logs where entity_id in (pid::text, rid::text, ref, pay::text) and action <> 'participant.permanently_deleted') then
    raise exception 'FAIL linked participant data remains';
  end if;
  if not exists (
    select 1 from audit_logs
    where action='participant.permanently_deleted' and entity_id is null
      and after->>'registrations_deleted'='1' and after->>'payments_deleted'='1'
  ) then raise exception 'FAIL deletion audit record'; end if;
  raise notice 'PASS permanent participant deletion';
end $$;
