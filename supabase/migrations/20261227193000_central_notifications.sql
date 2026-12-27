-- Central notifications. Additive only: no changes to parent portal or existing records.
-- All audience decisions are made from persisted roles, permissions and source records.
begin;
create schema eg_notification;
revoke all on schema eg_notification from public, anon, authenticated;
grant usage on schema eg_notification to authenticated, service_role;

create table public.notification_inbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('support_new','support_reply','announcement','digital_resource','test')),
  target_id uuid not null,
  event_id uuid not null,
  priority text not null default 'normal' check (priority in ('normal','important','urgent')),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id,kind,event_id)
);
create index notification_inbox_recipient_idx on public.notification_inbox(recipient_id,created_at desc);
create index notification_inbox_unread_idx on public.notification_inbox(recipient_id) where read_at is null;
alter table public.notification_inbox enable row level security;
revoke all on public.notification_inbox from public, anon, authenticated;
grant select, update(read_at) on public.notification_inbox to authenticated;

create table eg_notification.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  session_id uuid not null,
  binding_id uuid not null unique,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null,
  created_at timestamptz not null default now()
);
create index notification_devices_user_idx on eg_notification.devices(user_id);
create table eg_notification.deliveries (
  id uuid primary key default gen_random_uuid(),
  notice_id uuid not null references public.notification_inbox(id) on delete cascade,
  device_id uuid not null references eg_notification.devices(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','processing','sent','failed','cancelled')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease uuid,
  finished_at timestamptz,
  error_code text,
  unique(notice_id,device_id)
);
create index notification_delivery_queue_idx on eg_notification.deliveries(next_attempt_at) where status in ('pending','processing');
alter table eg_notification.devices enable row level security;
alter table eg_notification.deliveries enable row level security;
revoke all on all tables in schema eg_notification from public, anon, authenticated;

create function eg_notification.active_user(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from public.profiles p where p.id=p_user and p.active is true and p.role::text in ('super_admin','admin','teacher','staff'));
$$;

create function eg_notification.support_manager(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from public.profiles p where p.id=p_user and p.active is true
  and (p.role='super_admin' or (p.role='admin' and exists
    (select 1 from public.permissions x where x.user_id=p.id and x.module='support' and x.can_view is true))));
$$;

create function eg_notification.can_receive(p_user uuid,p_kind text,p_target uuid,p_event uuid) returns boolean
language sql stable security definer set search_path='' as $$
select eg_notification.active_user(p_user) and case p_kind
  when 'support_new' then eg_notification.support_manager(p_user) and exists(
    select 1 from public.support_requests r where r.id=p_target and p_event=r.id
      and r.complained_profile_id is distinct from p_user and r.requester_profile_id is distinct from p_user)
  when 'support_reply' then exists(
    select 1 from public.support_requests r join public.support_request_messages m on m.request_id=r.id
    where r.id=p_target and m.id=p_event and r.source_type='personnel'
      and r.requester_profile_id=p_user and m.author_type='management' and m.internal_note is false)
  when 'announcement' then exists(
    select 1 from public.announcements a join public.profiles p on p.id=p_user
    where a.id=p_target and p_event=a.id and a.is_published is true
      and ('all'=any(a.audience) or p.role::text=any(a.audience)
        or (p.role='super_admin' and 'admin'=any(a.audience))))
  when 'digital_resource' then exists(
    select 1 from public.digital_resources d join public.profiles p on p.id=p_user
    where d.id=p_target and p_event=d.id and d.status='published'
      and (p.role in ('admin','super_admin') or
        (p.role='teacher' and not exists(select 1 from public.permissions x where x.user_id=p_user
          and x.module='digital_resources' and x.can_view is not true)
          and (d.audience='teachers' or (d.audience='selected' and exists(
            select 1 from public.digital_resource_readers dr where dr.resource_id=d.id and dr.teacher_id=p_user))))))
  when 'test' then p_user=p_target
  else false end;
$$;

-- This helper can only ask about the caller's own existing inbox row.
create function eg_notification.own_eligible(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from public.notification_inbox n where n.id=p_id and n.recipient_id=auth.uid()
 and exists(select 1 from auth.sessions s where s.user_id=auth.uid() and s.id=(auth.jwt()->>'session_id')::uuid and (s.not_after is null or s.not_after>now()))
 and eg_notification.can_receive(n.recipient_id,n.kind,n.target_id,n.event_id));
$$;
create policy notification_inbox_read on public.notification_inbox for select to authenticated
using (recipient_id=(select auth.uid()) and eg_notification.own_eligible(id));
create policy notification_inbox_mark_read on public.notification_inbox for update to authenticated
using (recipient_id=(select auth.uid()) and eg_notification.own_eligible(id))
with check (recipient_id=(select auth.uid()) and eg_notification.own_eligible(id));

create function eg_notification.live_session(p_user uuid,p_session uuid) returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from auth.sessions s where s.id=p_session and s.user_id=p_user and (s.not_after is null or s.not_after>now()));
$$;

-- Never pass a destination user from the browser. Bind only the authenticated caller.
create function eg_notification.register_device(p_endpoint text,p_p256dh text,p_auth text,p_binding uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); sess uuid:=(auth.jwt()->>'session_id')::uuid;
begin
  if not eg_notification.active_user(u) or not eg_notification.live_session(u,sess) then
    raise exception 'Bildirim için geçerli kurum hesabıyla giriş yapınız.' using errcode='42501';
  end if;
  if p_binding is null or p_endpoint is null or p_p256dh is null or p_auth is null
    or length(p_endpoint)>2048
    or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'
    or p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Geçersiz veya desteklenmeyen bildirim aboneliği.' using errcode='22023';
  end if;
  -- Delete old queued deliveries on account/session change. Lock endpoint for competing requests.
  perform pg_advisory_xact_lock(hashtextextended(p_endpoint,0));
  delete from eg_notification.devices where endpoint=p_endpoint and (user_id<>u or session_id<>sess or binding_id<>p_binding);
  insert into eg_notification.devices(user_id,session_id,binding_id,endpoint,p256dh,auth_key)
  values(u,sess,p_binding,p_endpoint,p_p256dh,p_auth)
  on conflict(endpoint) do update set p256dh=excluded.p256dh,auth_key=excluded.auth_key;
  return true;
end;
$$;

create function eg_notification.unregister_device(p_binding uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then return false; end if;
  delete from eg_notification.devices where user_id=auth.uid() and binding_id=p_binding;
  return true;
end;
$$;

create function eg_notification.device_status(p_binding uuid) returns boolean
language sql stable security definer set search_path='' as $$
select eg_notification.active_user(auth.uid()) and exists(
  select 1 from eg_notification.devices d where d.binding_id=p_binding and d.user_id=auth.uid()
    and d.session_id=(auth.jwt()->>'session_id')::uuid and eg_notification.live_session(d.user_id,d.session_id));
$$;

-- Privileged implementations stay outside the exposed schema; wrappers execute as caller.
create function public.notification_register_device(p_endpoint text,p_p256dh text,p_auth text,p_binding uuid) returns boolean
language sql security invoker set search_path='' as $$select eg_notification.register_device(p_endpoint,p_p256dh,p_auth,p_binding)$$;
create function public.notification_unregister_device(p_binding uuid) returns boolean
language sql security invoker set search_path='' as $$select eg_notification.unregister_device(p_binding)$$;
create function public.notification_device_status(p_binding uuid) returns boolean
language sql stable security invoker set search_path='' as $$select eg_notification.device_status(p_binding)$$;

create function eg_notification.enqueue(p_kind text,p_target uuid,p_event uuid,p_priority text,p_only_user uuid default null) returns void
language plpgsql security definer set search_path='' as $$
begin
  with new_notices as (
    insert into public.notification_inbox(recipient_id,kind,target_id,event_id,priority)
      select p.id,p_kind,p_target,p_event,p_priority from public.profiles p
      where (p_only_user is null or p.id=p_only_user) and eg_notification.can_receive(p.id,p_kind,p_target,p_event)
      on conflict(recipient_id,kind,event_id) do nothing returning id,recipient_id
  )
  insert into eg_notification.deliveries(notice_id,device_id)
    select n.id,d.id from new_notices n join eg_notification.devices d on d.user_id=n.recipient_id
    where eg_notification.live_session(d.user_id,d.session_id)
    on conflict(notice_id,device_id) do nothing;
end;
$$;

create function eg_notification.support_created() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform eg_notification.enqueue('support_new',new.id,new.id,
    case when new.priority in ('urgent','critical') then 'urgent' when new.request_type='complaint' or new.priority='high' then 'important' else 'normal' end);
  return new;
end;
$$;
create trigger central_notice_support_created after insert on public.support_requests
for each row execute function eg_notification.support_created();

create function eg_notification.support_replied() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- A real manager with current update rights. Internal notes never notify anyone.
  if new.author_type='management' and new.internal_note is false
    and eg_notification.support_manager(new.author_profile_id)
    and exists(select 1 from public.profiles p where p.id=new.author_profile_id and
      (p.role='super_admin' or exists(select 1 from public.permissions x where x.user_id=p.id and x.module='support' and x.can_update is true))) then
    perform eg_notification.enqueue('support_reply',new.request_id,new.id,'normal');
  end if;
  return new;
end;
$$;
create trigger central_notice_support_reply after insert on public.support_request_messages
for each row execute function eg_notification.support_replied();

create function eg_notification.announcement_published() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.is_published then
    perform eg_notification.enqueue('announcement',new.id,new.id,
      case when new.category='important' or new.requires_ack then 'important' else 'normal' end);
  end if;
  return new;
end;
$$;
create trigger central_notice_announcement after insert or update of is_published,audience on public.announcements
for each row execute function eg_notification.announcement_published();

create function eg_notification.resource_published() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Deferred: selected teachers are written later in the same save RPC.
  if tg_op='UPDATE' then
    if new.status is not distinct from old.status and new.audience is not distinct from old.audience then return new; end if;
  end if;
  perform eg_notification.enqueue('digital_resource',new.id,new.id,'normal');
  return new;
end;
$$;
create constraint trigger central_notice_resource after insert or update on public.digital_resources
deferrable initially deferred for each row execute function eg_notification.resource_published();

create function eg_notification.resource_reader_added() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- New readers are eligible only once the resource is published. Dedup also
  -- covers delete/reinsert of existing readers by the file-save transaction.
  perform eg_notification.enqueue('digital_resource',new.resource_id,new.resource_id,'normal',new.teacher_id);
  return new;
end;
$$;
create constraint trigger central_notice_resource_reader after insert on public.digital_resource_readers
deferrable initially deferred for each row execute function eg_notification.resource_reader_added();

-- Claims are private, bounded, retryable, concurrency-safe and re-authorized before send.
create function eg_notification.delivery_payload(p_id uuid,p_lease uuid) returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object('id',x.id,'lease',x.lease,'notice_id',n.id,'kind',n.kind,'priority',n.priority,
  'binding_id',d.binding_id,'endpoint',d.endpoint,'p256dh',d.p256dh,'auth_key',d.auth_key,'attempts',x.attempts)
from eg_notification.deliveries x join eg_notification.devices d on d.id=x.device_id
join public.notification_inbox n on n.id=x.notice_id
where x.id=p_id and x.lease=p_lease and x.status='processing' and x.next_attempt_at>now()
  and d.user_id=n.recipient_id and eg_notification.live_session(d.user_id,d.session_id)
  and eg_notification.can_receive(n.recipient_id,n.kind,n.target_id,n.event_id)
  and n.created_at>now()-interval '1 day';
$$;

create function eg_notification.claim_deliveries(p_limit int) returns table(id uuid,lease uuid)
language plpgsql security definer set search_path='' as $$
begin
  update eg_notification.deliveries x set status='cancelled',finished_at=now(),error_code='expired_or_revoked'
  from public.notification_inbox n,eg_notification.devices d
  where n.id=x.notice_id and d.id=x.device_id and x.status in ('pending','processing') and x.next_attempt_at<=now()
    and (x.attempts>=5 or n.created_at<=now()-interval '1 day' or d.user_id<>n.recipient_id
      or not eg_notification.live_session(d.user_id,d.session_id)
      or not eg_notification.can_receive(n.recipient_id,n.kind,n.target_id,n.event_id));
  return query with batch as (
    select x.id from eg_notification.deliveries x where x.status in ('pending','processing')
      and x.next_attempt_at<=now() and x.attempts<5 order by x.next_attempt_at,x.id
      limit greatest(1,least(coalesce(p_limit,20),50)) for update skip locked
  )
  update eg_notification.deliveries x set status='processing', attempts=x.attempts+1,
    lease=gen_random_uuid(),next_attempt_at=now()+interval '3 minutes'
  from batch where x.id=batch.id returning x.id,x.lease;
end;
$$;

create function eg_notification.finish_delivery(p_id uuid,p_lease uuid,p_outcome text,p_code text) returns void
language plpgsql security definer set search_path='' as $$
declare device uuid;
begin
  if p_outcome not in ('sent','retry','failed','cancelled','gone') then raise exception 'Invalid outcome'; end if;
  select x.device_id into device from eg_notification.deliveries x where x.id=p_id and x.lease=p_lease and x.status='processing' for update;
  if not found then return; end if;
  if p_outcome='gone' then delete from eg_notification.devices where id=device; return; end if;
  update eg_notification.deliveries set
    status=case when p_outcome='retry' then case when attempts>=5 then 'failed' else 'pending' end else p_outcome end,
    next_attempt_at=now()+make_interval(mins=>least(30, (2^attempts)::int)),
    finished_at=case when p_outcome='retry' and attempts<5 then null else now() end,
    error_code=left(coalesce(p_code,''),80),lease=null
  where id=p_id;
end;
$$;

create function public.notification_claim(p_limit int) returns table(id uuid,lease uuid)
language sql security invoker set search_path='' as $$select * from eg_notification.claim_deliveries(p_limit)$$;
create function public.notification_payload(p_id uuid,p_lease uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select eg_notification.delivery_payload(p_id,p_lease)$$;
create function public.notification_finish(p_id uuid,p_lease uuid,p_outcome text,p_code text) returns void
language sql security invoker set search_path='' as $$select eg_notification.finish_delivery(p_id,p_lease,p_outcome,p_code)$$;

-- Dedicated least-privilege worker credential: only a SHA-256 digest is stored.
-- The deployment configures the digest separately; no credentials are in this migration.
create table eg_notification.worker_config (
  singleton boolean primary key default true check(singleton),
  credential_hash bytea not null check(octet_length(credential_hash)=32)
);
alter table eg_notification.worker_config enable row level security;
revoke all on eg_notification.worker_config from public,anon,authenticated,service_role;

create function eg_notification.require_worker(p_secret text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_secret is null or length(p_secret)<>43 or not exists(
    select 1 from eg_notification.worker_config w where w.singleton
    and w.credential_hash=pg_catalog.sha256(pg_catalog.convert_to(p_secret,'UTF8'))
  ) then raise exception 'Invalid notification worker credential' using errcode='42501'; end if;
end;
$$;
create function eg_notification.worker_claim(p_secret text,p_limit int) returns table(id uuid,lease uuid)
language plpgsql security definer set search_path='' as $$
begin
  perform eg_notification.require_worker(p_secret);
  return query select * from eg_notification.claim_deliveries(p_limit);
end;
$$;
create function eg_notification.worker_payload(p_secret text,p_id uuid,p_lease uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform eg_notification.require_worker(p_secret);
  return eg_notification.delivery_payload(p_id,p_lease);
end;
$$;
create function eg_notification.worker_finish(p_secret text,p_id uuid,p_lease uuid,p_outcome text,p_code text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform eg_notification.require_worker(p_secret);
  perform eg_notification.finish_delivery(p_id,p_lease,p_outcome,p_code);
end;
$$;
create function public.notification_worker_claim(p_secret text,p_limit int) returns table(id uuid,lease uuid)
language sql security invoker set search_path='' as $$select * from eg_notification.worker_claim(p_secret,p_limit)$$;
create function public.notification_worker_payload(p_secret text,p_id uuid,p_lease uuid) returns jsonb
language sql security invoker set search_path='' as $$select eg_notification.worker_payload(p_secret,p_id,p_lease)$$;
create function public.notification_worker_finish(p_secret text,p_id uuid,p_lease uuid,p_outcome text,p_code text) returns void
language sql security invoker set search_path='' as $$select eg_notification.worker_finish(p_secret,p_id,p_lease,p_outcome,p_code)$$;

-- A test push is scoped to the caller's enrolled device, never another account/device.
create function eg_notification.send_test(p_binding uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); sess uuid:=(auth.jwt()->>'session_id')::uuid; dev uuid; nid uuid;
begin
  if not eg_notification.active_user(u) or not eg_notification.live_session(u,sess) then
    raise exception 'Bildirim için geçerli kurum hesabıyla giriş yapınız.' using errcode='42501';
  end if;
  select d.id into dev from eg_notification.devices d
  where d.binding_id=p_binding and d.user_id=u and d.session_id=sess;
  if dev is null then raise exception 'Bu cihazın bildirim bağlantısı bulunamadı.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,1));
  if exists(select 1 from public.notification_inbox n where n.recipient_id=u and n.kind='test' and n.created_at>now()-interval '1 minute')
    then raise exception 'Yeni bir test için bir dakika bekleyiniz.' using errcode='22023'; end if;
  insert into public.notification_inbox(recipient_id,kind,target_id,event_id,priority)
    values(u,'test',u,gen_random_uuid(),'normal') returning id into nid;
  insert into eg_notification.deliveries(notice_id,device_id) values(nid,dev);
  return nid;
end;
$$;
create function public.notification_send_test(p_binding uuid) returns uuid
language sql security invoker set search_path='' as $$select eg_notification.send_test(p_binding)$$;

create function eg_notification.delivery_stats() returns jsonb
language sql stable security definer set search_path='' as $$
select case when exists(select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role='super_admin')
then jsonb_build_object(
  'sent',(select count(*) from eg_notification.deliveries where status='sent'),
  'pending',(select count(*) from eg_notification.deliveries where status in ('pending','processing')),
  'failed',(select count(*) from eg_notification.deliveries where status in ('failed','cancelled')),
  'devices',(select count(*) from eg_notification.devices d where eg_notification.live_session(d.user_id,d.session_id) and eg_notification.active_user(d.user_id))
) else null end;
$$;
create function public.notification_delivery_stats() returns jsonb
language sql stable security invoker set search_path='' as $$select eg_notification.delivery_stats()$$;

revoke execute on all functions in schema eg_notification from public,anon,authenticated,service_role;
grant execute on function eg_notification.own_eligible(uuid),eg_notification.register_device(text,text,text,uuid),
  eg_notification.unregister_device(uuid),eg_notification.device_status(uuid),eg_notification.delivery_stats() to authenticated;
grant execute on function eg_notification.claim_deliveries(int),eg_notification.delivery_payload(uuid,uuid),
  eg_notification.finish_delivery(uuid,uuid,text,text) to service_role;
revoke execute on function public.notification_register_device(text,text,text,uuid),public.notification_unregister_device(uuid),
 public.notification_device_status(uuid),public.notification_delivery_stats(),public.notification_claim(int),public.notification_payload(uuid,uuid),
 public.notification_finish(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.notification_register_device(text,text,text,uuid),public.notification_unregister_device(uuid),
 public.notification_device_status(uuid),public.notification_delivery_stats() to authenticated;
grant execute on function public.notification_claim(int),public.notification_payload(uuid,uuid),
 public.notification_finish(uuid,uuid,text,text) to service_role;
revoke execute on function public.notification_worker_claim(text,int),public.notification_worker_payload(text,uuid,uuid),
 public.notification_worker_finish(text,uuid,uuid,text,text), public.notification_send_test(uuid) from public,anon,authenticated,service_role;
grant usage on schema eg_notification to anon;
grant execute on function eg_notification.worker_claim(text,int),eg_notification.worker_payload(text,uuid,uuid),
 eg_notification.worker_finish(text,uuid,uuid,text,text) to anon;
grant execute on function public.notification_worker_claim(text,int),public.notification_worker_payload(text,uuid,uuid),
 public.notification_worker_finish(text,uuid,uuid,text,text) to anon;
grant execute on function eg_notification.send_test(uuid),public.notification_send_test(uuid) to authenticated;
commit;
