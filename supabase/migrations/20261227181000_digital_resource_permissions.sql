-- Retain current audience on existing files. New files are private by default.
alter table public.digital_resources
  alter column audience set default 'management',
  drop constraint digital_resources_audience_check,
  add constraint digital_resources_audience_check
    check (audience in ('teachers', 'management', 'selected'));

create table public.digital_resource_readers (
  resource_id uuid not null references public.digital_resources(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  primary key (resource_id, teacher_id)
);
create index digital_resource_readers_teacher_idx
  on public.digital_resource_readers (teacher_id, resource_id);
alter table public.digital_resource_readers enable row level security;
revoke all on public.digital_resource_readers from public, anon, authenticated;
grant select, insert, delete on public.digital_resource_readers to authenticated;

create policy digital_resource_readers_read on public.digital_resource_readers
for select to authenticated using (
  (select public.is_manager()) or teacher_id = (select auth.uid())
);
create policy digital_resource_readers_add on public.digital_resource_readers
for insert to authenticated with check (
  (select public.is_manager()) and exists (
    select 1 from public.profiles p where p.id = teacher_id and p.active and p.role = 'teacher'
  )
);
create policy digital_resource_readers_remove on public.digital_resource_readers
for delete to authenticated using ((select public.is_manager()));

alter policy digital_resources_read on public.digital_resources
using (
  (select public.is_manager()) or (
    status = 'published'
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.active and p.role = 'teacher'
    )
    and not exists (
      select 1 from public.permissions p where p.user_id = (select auth.uid())
        and p.module = 'digital_resources' and p.can_view is not true
    )
    and (audience = 'teachers' or (audience = 'selected' and exists (
      select 1 from public.digital_resource_readers r
      where r.resource_id = digital_resources.id and r.teacher_id = (select auth.uid())
    )))
  )
);
-- Storage and favorites already use digital_resources under the caller's RLS.

-- Save metadata and its recipient list in one transaction. Existing upload and
-- owner-path checks still apply because the function runs as the caller.
create function public.save_digital_resource(
  p_resource_id uuid, p_data jsonb, p_teachers uuid[]
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_audience text := p_data->>'audience';
begin
  if not public.is_manager() then
    raise exception 'Kaynak düzenleme yetkiniz yok.' using errcode = '42501';
  end if;
  if v_audience = 'selected' and coalesce(cardinality(p_teachers), 0) = 0 then
    raise exception 'En az bir öğretici seçiniz.' using errcode = '22023';
  end if;
  if p_resource_id is null then
    insert into public.digital_resources
      (title,description,category,folder_name,audience,status,storage_path,file_name,file_size,mime_type,uploaded_by)
    values (p_data->>'title',p_data->>'description',p_data->>'category',p_data->>'folder_name',
      v_audience,p_data->>'status',p_data->>'storage_path',p_data->>'file_name',
      (p_data->>'file_size')::bigint,p_data->>'mime_type',auth.uid())
    returning id into v_id;
  else
    update public.digital_resources set title=p_data->>'title',description=p_data->>'description',
      category=p_data->>'category',folder_name=p_data->>'folder_name',audience=v_audience,
      status=p_data->>'status',updated_at=now()
    where id = p_resource_id returning id into v_id;
    if not found then raise exception 'Kaynak bulunamadı.' using errcode = 'P0002'; end if;
  end if;
  delete from public.digital_resource_readers where resource_id = v_id;
  if v_audience = 'selected' then
    insert into public.digital_resource_readers (resource_id, teacher_id)
      select distinct v_id, t.teacher_id from unnest(p_teachers) as t(teacher_id);
  end if;
  return v_id;
end;
$$;
revoke all on function public.save_digital_resource(uuid,jsonb,uuid[]) from public, anon, authenticated;
grant execute on function public.save_digital_resource(uuid,jsonb,uuid[]) to authenticated;
