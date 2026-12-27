-- Isolated CI-only fixtures representing the inspected live table interfaces.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.session_id',true),''))$$;
grant usage on schema auth to authenticated,anon,service_role;
create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
create type public.app_role as enum('super_admin','admin','teacher','staff');
create table profiles(id uuid primary key, role app_role not null,active boolean not null default true);
create table permissions(user_id uuid,module text,can_view boolean,can_update boolean);
create table support_requests(id uuid primary key,source_type text,requester_profile_id uuid,complained_profile_id uuid,request_type text,priority text);
create table support_request_messages(id uuid primary key,request_id uuid,author_profile_id uuid,author_type text,internal_note boolean);
create table announcements(id uuid primary key,is_published boolean,audience text[],category text,requires_ack boolean);
create table digital_resources(id uuid primary key,status text,audience text);
create table digital_resource_readers(resource_id uuid,teacher_id uuid,primary key(resource_id,teacher_id));
insert into profiles values
 ('00000000-0000-4000-8000-000000000001','super_admin',true),
 ('00000000-0000-4000-8000-000000000002','admin',true),
 ('00000000-0000-4000-8000-000000000003','teacher',true),
 ('00000000-0000-4000-8000-000000000004','teacher',true),
 ('00000000-0000-4000-8000-000000000005','staff',true),
 ('00000000-0000-4000-8000-000000000006','admin',false),
 ('00000000-0000-4000-8000-000000000007','admin',true);
insert into permissions values
 ('00000000-0000-4000-8000-000000000002','support',true,true),
 ('00000000-0000-4000-8000-000000000006','support',true,true),
 ('00000000-0000-4000-8000-000000000007','support',false,false);
insert into auth.sessions select id,user_id,null from (values
 ('10000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-4000-8000-000000000001'::uuid),
 ('10000000-0000-4000-8000-000000000003'::uuid,'00000000-0000-4000-8000-000000000003'::uuid),
 ('10000000-0000-4000-8000-000000000004'::uuid,'00000000-0000-4000-8000-000000000004'::uuid)
) as v(id,user_id);
-- Existing records must not send retroactive notifications.
insert into support_requests values('20000000-0000-4000-8000-000000000000','parent',null,null,'request','normal');
