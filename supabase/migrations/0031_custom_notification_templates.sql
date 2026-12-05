alter table public.notification_templates
  add column label text,
  add column whatsapp_template_name text,
  add constraint notification_templates_custom_metadata_check
    check (
      (
        label is null
        and whatsapp_template_name is null
        and left(key, 7) <> 'custom_'
      )
      or (
        label is not null
        and length(trim(label)) between 3 and 80
        and whatsapp_template_name ~ '^[a-z0-9_]{1,512}$'
        and key ~ '^custom_[a-z0-9_]{32}$'
      )
    );
