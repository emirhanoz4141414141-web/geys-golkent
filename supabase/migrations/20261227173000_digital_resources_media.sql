-- Expand private Digital Resource Center file types and inherit the project-wide limit.
-- Do not modify objects, the global Storage setting, subscription, or existing access roles.
alter table public.digital_resources drop constraint digital_resources_file_size_check,
 add constraint digital_resources_file_size_check check(file_size >= 1),
 drop constraint digital_resources_storage_path_check,
 add constraint digital_resources_storage_path_check check(storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|docx|doc|xlsx|xls|pptx|ppt|png|jpg|jpeg|webp|gif|txt|csv|mp4|webm|mov|m4v|mkv|avi|mp3|wav|m4a|aac|ogg|opus|flac|zip|rar|7z)$'),
 add column folder_name text not null default '' check(char_length(folder_name)<=80);
grant update(folder_name) on public.digital_resources to authenticated;
alter policy digital_resources_storage_insert on storage.objects
 with check(bucket_id='digital-resources' and (select public.is_manager())
 and (storage.foldername(name))[1]=(select auth.uid())::text
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|docx|doc|xlsx|xls|pptx|ppt|png|jpg|jpeg|webp|gif|txt|csv|mp4|webm|mov|m4v|mkv|avi|mp3|wav|m4a|aac|ogg|opus|flac|zip|rar|7z)$');
update storage.buckets set file_size_limit=null,allowed_mime_types=array[
'application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword',
'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
'application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.ms-powerpoint',
'image/png','image/jpeg','image/webp','image/gif','text/plain','text/csv',
'video/mp4','video/webm','video/quicktime','video/x-m4v','video/x-matroska','video/x-msvideo',
'audio/mpeg','audio/wav','audio/mp4','audio/aac','audio/ogg','audio/opus','audio/flac',
'application/zip','application/vnd.rar','application/x-7z-compressed'
] where id='digital-resources' and public=false;
