-- Dijital Kaynak Merkezi: private resource catalog and per-user favorites.
-- Gölkent is a single-institution deployment. No existing tables or policies are changed.
create table public.digital_resources (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  description text not null default '' check (char_length(description) <= 3000),
  category text not null check(category in ('hafizlik','yuzune','kap','tdb','tecvit','sinav','kurumsal','diger')),
  audience text not null default 'teachers' check(audience in ('teachers','management')),
  status text not null default 'published' check(status in ('published','draft','archived')),
  storage_path text not null unique check(storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|doc|xlsx|xls|pptx|ppt|png|jpg|jpeg|webp|gif|txt|csv)$'),
  file_name text not null check(char_length(file_name) between 1 and 255),
  mime_type text not null,
  file_size bigint not null check(file_size between 1 and 26214400),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index digital_resources_status_category_created_idx on public.digital_resources(status, category, created_at desc);
create index digital_resources_uploaded_by_idx on public.digital_resources(uploaded_by);
alter table public.digital_resources enable row level security;
revoke all on public.digital_resources from anon, authenticated;
grant select, insert on public.digital_resources to authenticated;
grant update(title,description,category,audience,status,updated_at) on public.digital_resources to authenticated;
create policy digital_resources_read on public.digital_resources for select to authenticated
using (
  (select public.is_manager()) or
  (status='published' and audience='teachers' and exists(
    select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='teacher'
  ))
);
create policy digital_resources_create on public.digital_resources for insert to authenticated
with check ((select public.is_manager()) and uploaded_by=(select auth.uid()) and split_part(storage_path,'/',1)=(select auth.uid())::text);
create policy digital_resources_edit on public.digital_resources for update to authenticated
using ((select public.is_manager())) with check ((select public.is_manager()));

create table public.digital_resource_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  resource_id uuid not null references public.digital_resources(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(user_id,resource_id)
);
create index digital_resource_favorites_resource_idx on public.digital_resource_favorites(resource_id);
alter table public.digital_resource_favorites enable row level security;
revoke all on public.digital_resource_favorites from anon, authenticated;
grant select, insert, delete on public.digital_resource_favorites to authenticated;
create policy digital_resource_favorites_read on public.digital_resource_favorites for select to authenticated
using(user_id=(select auth.uid()) and exists(select 1 from public.digital_resources d where d.id=resource_id));
create policy digital_resource_favorites_add on public.digital_resource_favorites for insert to authenticated
with check(user_id=(select auth.uid()) and exists(select 1 from public.digital_resources d where d.id=resource_id));
create policy digital_resource_favorites_remove on public.digital_resource_favorites for delete to authenticated
using(user_id=(select auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('digital-resources','digital-resources',false,26214400,array[
'application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword',
'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
'application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.ms-powerpoint',
'image/png','image/jpeg','image/webp','image/gif','text/plain','text/csv'
]);
create policy digital_resources_storage_read on storage.objects for select to authenticated
using(bucket_id='digital-resources' and ((select public.is_manager()) or exists(
 select 1 from public.digital_resources d where d.storage_path=storage.objects.name
)));
create policy digital_resources_storage_insert on storage.objects for insert to authenticated
with check(bucket_id='digital-resources' and (select public.is_manager())
  and (storage.foldername(name))[1]=(select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|doc|xlsx|xls|pptx|ppt|png|jpg|jpeg|webp|gif|txt|csv)$');
-- Only orphaned uploads may be removed; archived catalog records keep their underlying file.
create policy digital_resources_storage_cleanup on storage.objects for delete to authenticated
using(bucket_id='digital-resources' and (select public.is_manager())
 and (storage.foldername(name))[1]=(select auth.uid())::text
 and not exists(select 1 from public.digital_resources d where d.storage_path=storage.objects.name));
