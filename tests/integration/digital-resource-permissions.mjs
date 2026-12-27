import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { parse } from '@babel/parser'

const db = new PGlite()
const f = (p) => readFile(new URL('../../'+p,import.meta.url),'utf8')
const exec = (s) => db.exec(s)
const query = async (s,args=[]) => (await db.query(s,args)).rows
for(const p of ['app/page.js','app/components/DigitalResources.js']) parse(await f(p),{sourceType:'module',plugins:['jsx']})
await exec(`
create role anon;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key references auth.users,active boolean not null,role text not null);
create table public.permissions(user_id uuid references public.profiles, module text,can_view boolean,primary key(user_id,module));
alter table public.profiles enable row level security;
alter table public.permissions enable row level security;
create function public.is_manager() returns boolean language sql stable security definer set search_path to public as $$select exists(select 1 from public.profiles where id=auth.uid() and active=true and role in ('admin','super_admin'))$$;
create policy prof on public.profiles for select to authenticated using (id=auth.uid() or public.is_manager());
create policy perms on public.permissions for select to authenticated using (user_id=auth.uid());
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text references storage.buckets,name text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
grant select on profiles,permissions to authenticated;
grant usage on schema auth,storage to anon,authenticated;
grant select,insert,delete on storage.objects to authenticated;
`)
for (const n of ['20261227160000_digital_resources.sql','20261227173000_digital_resources_media.sql']) await exec(await f('supabase/migrations/'+n))
const u = Object.fromEntries(['admin','allowed','other','inactive','staff','blocked','inactiveAdmin'].map((k,i)=>[k,'10000000-0000-4000-8000-00000000000'+(i+1)]))
const id='20000000-0000-4000-8000-000000000001'
for (const [k,i] of Object.entries(u)){
 await query('insert into auth.users values ($1)',[i])
 await query('insert into profiles values ($1,$2,$3)',[i,!k.startsWith('inactive'),k==='staff'?'staff':/admin/i.test(k)?'admin':'teacher'])
}
await query("insert into permissions values ($1,'digital_resources',false)",[u.blocked])
const data=(title,audience,tail='1')=>({title,description:'',category:'tdb',folder_name:'',audience,status:'published',storage_path:u.admin+'/30000000-0000-4000-8000-00000000000'+tail+'.pdf',file_name:'dummy.pdf',file_size:10,mime_type:'application/pdf'})
const path=data('Legacy','teachers').storage_path
await query("insert into digital_resources (id,title,category,audience,storage_path,file_name,file_size,mime_type,uploaded_by) values ($1,'Legacy','tdb','teachers',$2,'x.pdf',10,'application/pdf',$3)",[id,path,u.admin])
await query("insert into storage.objects values ('digital-resources',$1)",[path])
await exec(await f('supabase/migrations/20261227181000_digital_resource_permissions.sql'))
async function as(k){
 await exec("reset role; set role "+(k==='anon'?'anon':'authenticated'))
 await query("select set_config('request.jwt.claim.sub',$1,false)",[u[k]??''])
}
const titles=async()=> (await query('select title from digital_resources order by title')).map(x=>x.title)
const objects=async()=> (await query("select name from storage.objects where bucket_id='digital-resources' order by name")).map(x=>x.name)
const rpc=async (id, d, recipients)=> (await query('select save_digital_resource($1,$2,$3) as id',[id,d,recipients]))[0].id
await as('admin')
const specific=data('Selected','selected','2')
const closed=data('Private','management','3')
const draft={...data('Draft','teachers','4'),status:'draft'}
for(const d of [specific,closed,draft]) await query("insert into storage.objects values ('digital-resources',$1)",[d.storage_path])
const specificId=await rpc(null,specific,[u.allowed,u.blocked,u.allowed])
await rpc(null,closed,[])
await rpc(null,draft,[])
assert.deepEqual(await titles(),['Draft','Legacy','Private','Selected'])
await assert.rejects(rpc(null,{...specific,storage_path:data('x','selected','5').storage_path},[]),/En az bir/)
await assert.rejects(rpc(specificId,{...specific,title:'Not saved'},[u.staff]),/row-level security/)
assert.deepEqual(await titles(),['Draft','Legacy','Private','Selected'])
await as('allowed')
assert.deepEqual(await titles(),['Legacy','Selected'])
assert.deepEqual(await objects(),[path,specific.storage_path])
assert.equal((await query('select teacher_id from digital_resource_readers')).length,1)
await query('insert into digital_resource_favorites(user_id,resource_id) values ($1,$2)',[u.allowed,specificId])
await assert.rejects(rpc(specificId,specific,[u.other]),/yetkiniz yok/)
await assert.rejects(query("insert into storage.objects values ('digital-resources',$1)",[u.allowed+'/30000000-0000-4000-8000-000000000009.pdf']),/row-level security/)
await assert.rejects(query("insert into digital_resources (title,category,storage_path,file_name,file_size,mime_type,uploaded_by) values ('No','tdb',$1,'x.pdf',10,'application/pdf',$2)",[u.allowed+'/30000000-0000-4000-8000-000000000009.pdf',u.allowed]),/row-level security/)
await as('other')
assert.deepEqual(await titles(),['Legacy'])
assert.deepEqual(await objects(),[path])
for (const k of ['blocked','staff','inactive','inactiveAdmin']){
 await as(k); assert.deepEqual(await titles(),[]); assert.deepEqual(await objects(),[])
}
await as('anon')
await assert.rejects(titles(),/permission denied/)
await as('admin')
await rpc(specificId,specific,[u.other])
await as('allowed')
assert.deepEqual(await titles(),['Legacy'])
assert.deepEqual(await objects(),[path])
assert.deepEqual(await query('select resource_id from digital_resource_favorites'),[])
await as('other')
assert.deepEqual(await titles(),['Legacy','Selected'])
assert.deepEqual(await objects(),[path,specific.storage_path])
await as('admin')
await rpc(specificId,{...specific,audience:'management'},[])
await as('other')
assert.deepEqual(await titles(),['Legacy'])
assert.deepEqual(await objects(),[path])
console.log('Passed JSX parsing and PostgreSQL access checks: legacy, private, draft, selected, hidden module, inactive/staff/anon, admin-only writes, atomic rollback and revoke.')
await as('admin')
await exec('reset role')
await exec(await f('supabase/migrations/20261227182500_digital_resource_permanent_delete.sql'))
await as('admin')
const beginDelete = async (rid) => (await query('select begin_digital_resource_deletion($1) as path',[rid]))[0].path
const finishDelete = async (rid) => query('select finish_digital_resource_deletion($1)',[rid])
const removeObject = async (name) => query("delete from storage.objects where bucket_id='digital-resources' and name=$1 returning name",[name])
await assert.rejects(beginDelete(id),/arşivleyiniz/)
await assert.rejects(finishDelete(id),/hazır değil/)
await assert.rejects(rpc(null,{...data('Invalid','management','8'),status:'deleting'},[]),/row-level security/)
await assert.rejects(rpc(id,{...data('Legacy','teachers'),status:'deleting'},[]),/arşivlenmiş/)
assert.deepEqual(await removeObject(path),[])
assert.ok((await objects()).includes(path))
await rpc(id,{...data('Legacy','teachers'),status:'archived'},[])
assert.deepEqual(await removeObject(path),[])
await as('other')
await assert.rejects(beginDelete(id),/yetkiniz yok/)
await assert.rejects(finishDelete(id),/yetkiniz yok/)
assert.deepEqual(await removeObject(path),[])
await as('admin')
assert.equal(await beginDelete(id),path)
assert.equal(await beginDelete(id),path)
assert.deepEqual(await query("update digital_resources set status='published' where id=$1 returning id",[id]),[])
await assert.rejects(finishDelete(id),/depoda duruyor/)
assert.deepEqual(await removeObject(path),[{name:path}])
await finishDelete(id)
await finishDelete(id)
assert.equal(await beginDelete(id),null)
assert.ok(!(await objects()).includes(path))
assert.deepEqual(await query('select id from digital_resources where id=$1',[id]),[])
assert.ok((await titles()).includes('Selected'))
await as('anon')
await assert.rejects(beginDelete(id),/permission denied/)
await assert.rejects(finishDelete(id),/permission denied/)
console.log('Passed permanent deletion checks: archive first, manager only, pending rows cannot republish, storage removal required, retries and unrelated files preserved.')
await db.close()
