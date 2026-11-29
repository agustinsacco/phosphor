begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- Owner 1 has a Host and two phones; owner 2 has one phone.
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-000000000001', 'push-owner@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'push-other@example.test');
insert into auth.sessions(id, user_id) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000002');
insert into public.remote_access_accounts(user_id) values
  ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
insert into public.remote_hosts(id, owner_id, label, hostname, public_key, key_fingerprint, platform, arch, endpoint, epoch) values
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'Bee', 'bee', repeat('a',42)||'A', 'abcd-abcd-abcd-abcd', 'linux', 'x64', 'https://bee.ts.net', 1);
insert into public.remote_clients(id, owner_id, label, kind) values
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'Phone', 'desktop'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000001', 'Tablet', 'desktop'),
  ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000001', 'Browser', 'web'),
  ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000002', 'Other', 'desktop');

select ok(not prosecdef and proconfig = array['search_path=""'], proname || ' is a fixed-path invoker')
  from pg_proc where oid in (
    'public.control_native_push_register(uuid,uuid,uuid,text,text,text)'::regprocedure,
    'public.control_native_push_unregister(uuid,uuid)'::regprocedure,
    'public.control_native_push_targets(uuid,text,integer)'::regprocedure,
    'public.control_native_push_forget(uuid,text)'::regprocedure);
select ok(not has_function_privilege(r, f, 'EXECUTE'), r || ' cannot execute ' || f)
  from (values ('anon'), ('authenticated')) roles(r),
    (values ('public.control_native_push_register(uuid,uuid,uuid,text,text,text)'),
      ('public.control_native_push_unregister(uuid,uuid)'), ('public.control_native_push_targets(uuid,text,integer)'),
      ('public.control_native_push_forget(uuid,text)'), ('control_private.client_revoke(uuid,uuid)')) funcs(f);
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.remote_client_push'::regclass,
  'public.remote_push_refs'::regclass)), 'push tables have RLS');
set local role authenticated;
select throws_ok('select * from public.remote_client_push', '42501', null, 'authenticated cannot read device tokens');
reset role;

set local role service_role;
-- Registration: the owner's own live native client, under a live session.
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000101', 'apns', repeat('ab', 32), 'production')->>'outcome', 'registered', 'a phone registers');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000101', 'apns', repeat('cd', 32), 'development')->>'outcome', 'registered', 'and rotates its token');
select is((select token || environment from public.remote_client_push where client_id = '00000000-0000-4000-8000-000000000011'),
  repeat('cd', 32) || 'development', 'one row per client, holding the newest token');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000201', 'fcm', repeat('F', 40), null)->>'outcome', 'not-found', 'another owner''s client is refused');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000101', 'fcm', repeat('F', 40), null)->>'outcome', 'not-found', 'a browser client is refused');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000999', 'fcm', repeat('F', 40), null)->>'outcome', 'not-found', 'a dead session is refused');
select throws_ok($$select public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000102', 'fcm', repeat('F', 40), 'production')$$, '23514', null, 'storage refuses an FCM gateway');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000102', 'fcm', repeat('F', 40), null)->>'outcome', 'registered', 'a second phone registers');
-- An account switch on the same phone: the token moves to the new account's client.
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000021',
  '00000000-0000-4000-8000-000000000201', 'fcm', repeat('F', 40), null)->>'outcome', 'registered', 'the same token registers elsewhere');
select is((select array_agg(client_id::text) from public.remote_client_push where token = repeat('F', 40)),
  array['00000000-0000-4000-8000-000000000021'], 'and leaves the former account');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000102', 'fcm', repeat('G', 40), null)->>'outcome', 'registered', 'the second phone registers again');

-- Delivery: once per reference, only live devices of the Host's owner.
select is(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('R', 22), 600),
  jsonb_build_object('outcome', 'targets', 'targets', jsonb_build_array(
    jsonb_build_object('clientId', '00000000-0000-4000-8000-000000000012', 'platform', 'fcm', 'token', repeat('G', 40)),
    jsonb_build_object('clientId', '00000000-0000-4000-8000-000000000011', 'platform', 'apns', 'token', repeat('cd', 32),
      'environment', 'development'))), 'the owner''s devices, newest first, nothing of the other account');
select is(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('R', 22), 600)->>'outcome',
  'duplicate', 'a retried reference sends nothing');
select throws_ok($$select public.control_native_push_targets('00000000-0000-4000-8000-000000000003', 'bad', 600)$$, '23514',
  null, 'a malformed reference is refused by storage');
reset role;
delete from auth.sessions where id = '00000000-0000-4000-8000-000000000102';
set local role service_role;
select is(jsonb_array_length(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('S', 22), 600)->'targets'),
  1, 'a device whose session ended is not a target');
select is((select count(*) from public.remote_client_push where client_id = '00000000-0000-4000-8000-000000000012'), 0::bigint,
  'and its token is dropped');
select is(public.control_client_revoke('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011')->>'outcome',
  'revoked', 'the phone is revoked');
select is((select count(*) from public.remote_client_push where client_id = '00000000-0000-4000-8000-000000000011'), 0::bigint,
  'revocation forgets its token at once');
select is(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('T', 22), 600)->'targets',
  '[]'::jsonb, 'nothing left to reach');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000101', 'apns', repeat('ab', 32), 'production')->>'outcome', 'not-found', 'a revoked client cannot register');
update public.remote_access_accounts set enabled = false where user_id = '00000000-0000-4000-8000-000000000001';
select is(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('U', 22), 600)->>'outcome',
  'account-disabled', 'a disabled account reaches nobody');
update public.remote_access_accounts set enabled = true where user_id = '00000000-0000-4000-8000-000000000001';
update public.remote_hosts set revoked_at = now() where id = '00000000-0000-4000-8000-000000000003';
select is(public.control_native_push_targets('00000000-0000-4000-8000-000000000003', repeat('V', 22), 600)->>'outcome',
  'gone', 'a revoked Host reaches nobody');

-- Provider rejection forgets exactly that token; unregistering is idempotent for the owner.
select is(public.control_native_push_forget('00000000-0000-4000-8000-000000000021', repeat('X', 40))->>'outcome',
  'not-found', 'a stale token never removes the fresh one');
select is(public.control_native_push_forget('00000000-0000-4000-8000-000000000021', repeat('F', 40))->>'outcome',
  'forgotten', 'the rejected token goes');
select is(public.control_native_push_unregister('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000021')->>'outcome',
  'removed', 'unregister answers removed without a token');
select is(public.control_native_push_unregister('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000011')->>'outcome',
  'not-found', 'another owner''s client is not theirs to clear');

-- Twenty devices per account.
insert into public.remote_clients(id, owner_id, label, kind)
  select ('00000000-0000-4000-8001-' || lpad(i::text, 12, '0'))::uuid, '00000000-0000-4000-8000-000000000002', 'Phone ' || i, 'desktop'
  from generate_series(1, 21) i;
select is((select count(*) from generate_series(1, 20) i where public.control_native_push_register('00000000-0000-4000-8000-000000000002',
  ('00000000-0000-4000-8001-' || lpad(i::text, 12, '0'))::uuid, '00000000-0000-4000-8000-000000000201', 'apns',
  lpad(to_hex(i), 64, '0'), 'production')->>'outcome' = 'registered'), 20::bigint, 'twenty devices register');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8001-000000000021',
  '00000000-0000-4000-8000-000000000201', 'apns', repeat('e', 64), 'production')->>'outcome', 'device-limit', 'a 21st is refused');
select is(public.control_native_push_register('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8001-000000000001',
  '00000000-0000-4000-8000-000000000201', 'apns', repeat('f', 64), 'production')->>'outcome', 'registered', 'a registered device still rotates');
select * from finish();
rollback;
