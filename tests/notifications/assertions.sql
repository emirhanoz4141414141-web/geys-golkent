-- No production rows or real endpoints are used. All tests run in a fresh CI container.
begin;
create function public.notification_test_assert_true(p boolean,msg text) returns void language plpgsql as $$begin if p is not true then raise exception 'FAILED: %',msg; end if; end$$;
select public.notification_test_assert_true((select count(*)=0 from public.notification_inbox),'no historical backfill');
-- Register teacher A's device as that teacher.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.session_id','10000000-0000-4000-8000-000000000003',true);
select public.notification_test_assert_true(public.notification_register_device('https://fcm.googleapis.com/fcm/send/test-device',repeat('a',87),repeat('b',22),'30000000-0000-4000-8000-000000000003'),'teacher can enroll');
select public.notification_test_assert_true(public.notification_device_status('30000000-0000-4000-8000-000000000003'),'device bound to teacher');
reset role;
-- Parent submission, then teacher submission; no parent account exists.
insert into support_requests values
 ('20000000-0000-4000-8000-000000000001','parent',null,null,'complaint','urgent'),
 ('20000000-0000-4000-8000-000000000002','personnel','00000000-0000-4000-8000-000000000003',null,'request','normal'),
 ('20000000-0000-4000-8000-000000000003','personnel','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','complaint','normal');
select public.notification_test_assert_true((select count(*)=5 from notification_inbox where kind='support_new'),'only authorized admin, excludes complained manager, inactive and denied');
-- Real management replies to parent and teacher; internal note must not notify.
insert into support_request_messages values
 ('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','management',false),
 ('40000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','management',false),
 ('40000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','management',true);
select public.notification_test_assert_true((select count(*)=1 and bool_and(recipient_id='00000000-0000-4000-8000-000000000003') from notification_inbox where kind='support_reply'),'only exact requester; no parent reply or internal note');
select public.notification_test_assert_true((select count(*)=1 from eg_notification.deliveries),'one eligible device delivery');
insert into announcements values
 ('50000000-0000-4000-8000-000000000001',true,array['teacher'],'announcement',false),
 ('50000000-0000-4000-8000-000000000002',false,array['all'],'announcement',false),
 ('50000000-0000-4000-8000-000000000003',true,array['admin'],'important',false);
select public.notification_test_assert_true((select count(*)=2 from notification_inbox where kind='announcement' and target_id='50000000-0000-4000-8000-000000000001'),'teacher-only announcement');
select public.notification_test_assert_true((select count(*)=0 from notification_inbox where target_id='50000000-0000-4000-8000-000000000002'),'never notify unpublished announcement');
select public.notification_test_assert_true((select count(*)=3 from notification_inbox where target_id='50000000-0000-4000-8000-000000000003'),'manager announcement includes superadmin and active admins');
update announcements set is_published=true where id='50000000-0000-4000-8000-000000000001';
select public.notification_test_assert_true((select count(*)=2 from notification_inbox where target_id='50000000-0000-4000-8000-000000000001'),'duplicate publish is deduped');
insert into digital_resources values('60000000-0000-4000-8000-000000000001','published','selected');
insert into digital_resource_readers values('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003');
set constraints all immediate;
select public.notification_test_assert_true((select count(*)=4 from notification_inbox where kind='digital_resource'),'selected teacher and active managers only');
-- RLS: stranger can neither see nor mark teacher A's reply.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claim.session_id','10000000-0000-4000-8000-000000000004',true);
select public.notification_test_assert_true((select count(*)=0 from notification_inbox where kind='support_reply'),'other teacher cannot read reply notice');
update notification_inbox set read_at=now() where kind='support_reply';
select public.notification_test_assert_true(not has_function_privilege(current_user,'public.notification_claim(int)','execute'),'clients cannot claim push jobs');
select public.notification_test_assert_true(public.notification_device_status('30000000-0000-4000-8000-000000000003') is false,'other teacher cannot claim device');
reset role;
select public.notification_test_assert_true((select read_at is null from notification_inbox where kind='support_reply'),'other teacher could not mark reply read');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.session_id','10000000-0000-4000-8000-000000000003',true);
select public.notification_test_assert_true((select count(*)=1 from notification_inbox where kind='support_reply'),'requester sees only own reply');
update notification_inbox set read_at=now() where kind='support_reply';
reset role;
select public.notification_test_assert_true((select read_at is not null from notification_inbox where kind='support_reply'),'requester can mark own reply');
-- Worker re-check: remove the selected teacher's access after queueing.
delete from digital_resource_readers where resource_id='60000000-0000-4000-8000-000000000001';
set local role service_role;
select public.notification_test_assert_true((select count(*)=2 from public.notification_claim(50)),'revoked resource delivery is cancelled; reply + announcements remain');
reset role;
select public.notification_test_assert_true((select count(*)=1 from eg_notification.deliveries where status='cancelled'),'revoked resource cancelled');
-- Worker credential has no broad database privileges. Only the hash is stored.
insert into eg_notification.worker_config(credential_hash)
 values (pg_catalog.sha256(pg_catalog.convert_to(repeat('x',43),'UTF8')));
set local role anon;
do $$begin
 begin perform public.notification_worker_claim(repeat('y',43),20);
  raise exception 'wrong worker credential accepted';
 exception when insufficient_privilege then null; end;
end$$;
select public.notification_test_assert_true((select count(*)=0 from public.notification_worker_claim(repeat('x',43),20)),'authorized restricted worker can safely claim empty pending queue');
select public.notification_test_assert_true(not has_table_privilege('anon','eg_notification.devices','select'),'worker credential does not grant device-table access');
reset role;
-- Test a second registered device from same account; test specifically targets the first.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.session_id','10000000-0000-4000-8000-000000000003',true);
select public.notification_register_device('https://fcm.googleapis.com/fcm/send/device-two',repeat('a',87),repeat('b',22),'30000000-0000-4000-8000-000000000004');
select public.notification_send_test('30000000-0000-4000-8000-000000000003');
do $$begin
 begin perform public.notification_send_test('30000000-0000-4000-8000-000000000004');
  raise exception 'test rate limit missing';
 exception when invalid_parameter_value then null; end;
end$$;
reset role;
select public.notification_test_assert_true((select count(*)=1 from notification_inbox where kind='test'),'only one test allowed per minute');
select public.notification_test_assert_true((select count(*)=1 and bool_and(d.binding_id='30000000-0000-4000-8000-000000000003') from eg_notification.deliveries x join notification_inbox n on n.id=x.notice_id join eg_notification.devices d on d.id=x.device_id where n.kind='test'),'test goes only to selected device');
-- Remove the additional fixture device before original logout assertions.
delete from eg_notification.devices where binding_id='30000000-0000-4000-8000-000000000004';
-- Logout/device revoke; existing leased jobs cannot be sent afterward.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.session_id','10000000-0000-4000-8000-000000000003',true);
select public.notification_test_assert_true(public.notification_unregister_device('30000000-0000-4000-8000-000000000003'),'logout revokes own device');
reset role;
select public.notification_test_assert_true((select count(*)=0 from eg_notification.devices),'device removed');
select public.notification_test_assert_true((select count(*)=0 from eg_notification.deliveries),'queued/leased device delivery removed');
select public.notification_test_assert_true(not has_table_privilege('anon','public.notification_inbox','select'),'parents/anon cannot read inbox');
select public.notification_test_assert_true(not has_function_privilege('anon','public.notification_register_device(text,text,text,uuid)','execute'),'parents/anon cannot register devices');
rollback;
