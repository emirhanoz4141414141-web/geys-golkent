-- Archive first, make deletion irreversible before removing the stored object,
-- then clear the catalog only after Storage confirms the object is gone.
alter table public.digital_resources
  drop constraint digital_resources_status_check,
  add constraint digital_resources_status_check
    check (status in ('published','draft','archived','deleting'));

alter policy digital_resources_create on public.digital_resources
with check (
  (select public.is_manager()) and status <> 'deleting'
  and uploaded_by=(select auth.uid())
  and split_part(storage_path,'/',1)=(select auth.uid())::text
);
alter policy digital_resources_edit on public.digital_resources
using ((select public.is_manager()) and status <> 'deleting')
with check ((select public.is_manager()));

create function public.guard_digital_resource_deletion() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (old.status = 'deleting' and new.status <> 'deleting')
    or (new.status = 'deleting' and old.status not in ('archived','deleting')) then
    raise exception 'Kalıcı silme yalnızca arşivlenmiş dosyalarda başlatılabilir.' using errcode='55000';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_digital_resource_deletion() from public, anon, authenticated;
create trigger guard_digital_resource_deletion before update on public.digital_resources
for each row execute function public.guard_digital_resource_deletion();

-- Preserve the original orphan cleanup for an uploader; any active manager
-- may remove exactly the object of a resource in the terminal deleting state.
alter policy digital_resources_storage_cleanup on storage.objects
using (
  bucket_id='digital-resources' and (select public.is_manager()) and (
    exists(select 1 from public.digital_resources d
      where d.storage_path=storage.objects.name and d.status='deleting')
    or (
      (storage.foldername(name))[1]=(select auth.uid())::text
      and not exists(select 1 from public.digital_resources d where d.storage_path=storage.objects.name)
    )
  )
);

create function public.begin_digital_resource_deletion(p_resource_id uuid) returns text
language plpgsql security invoker set search_path = '' as $$
declare v_path text;
begin
  if not public.is_manager() then
    raise exception 'Dosya silme yetkiniz yok.' using errcode='42501';
  end if;
  update public.digital_resources set status='deleting', updated_at=now()
    where id=p_resource_id and status='archived' returning storage_path into v_path;
  if found then return v_path; end if;
  -- A retry after an interrupted Storage call uses the same object path.
  select storage_path into v_path from public.digital_resources
    where id=p_resource_id and status='deleting';
  if found then return v_path; end if;
  if not exists(select 1 from public.digital_resources where id=p_resource_id) then
    return null;
  end if;
  raise exception 'Önce dosyayı arşivleyiniz.' using errcode='55000';
end;
$$;
revoke all on function public.begin_digital_resource_deletion(uuid) from public, anon, authenticated;
grant execute on function public.begin_digital_resource_deletion(uuid) to authenticated;

-- Only this function can delete a catalog row. It checks Storage metadata
-- without filtering under caller RLS: hiding an object cannot satisfy the check.
-- Actual object removal always goes through the Supabase Storage API.
create function public.finish_digital_resource_deletion(p_resource_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_path text;
  v_status text;
begin
  if not public.is_manager() then
    raise exception 'Dosya silme yetkiniz yok.' using errcode='42501';
  end if;
  select storage_path, status into v_path, v_status from public.digital_resources
    where id=p_resource_id for update;
  if not found then return; end if;
  if v_status <> 'deleting' then
    raise exception 'Dosya silme için hazır değil.' using errcode='55000';
  end if;
  if exists(select 1 from storage.objects where bucket_id='digital-resources' and name=v_path) then
    raise exception 'Dosya depoda duruyor. Silme işlemini yeniden deneyiniz.' using errcode='55000';
  end if;
  delete from public.digital_resources where id=p_resource_id and status='deleting';
end;
$$;
revoke all on function public.finish_digital_resource_deletion(uuid) from public, anon, authenticated;
grant execute on function public.finish_digital_resource_deletion(uuid) to authenticated;
