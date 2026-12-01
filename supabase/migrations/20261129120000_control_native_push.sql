-- Native push (APNs / FCM) relayed by control. One device token per native client, bound to
-- the Supabase session that registered it. Nothing here names a lane: a Host's notify call
-- carries an opaque per-event reference, and delivery reads only the owner's live devices.

-- A token moves with the app install: registering it again under another client or account
-- takes it over, so a phone never receives a former account's alerts. FCM tokens are about
-- 160 characters; the cap keeps the unique index well inside a btree page.
create table public.remote_client_push (
  client_id uuid primary key references public.remote_clients(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  sid uuid not null,
  platform text not null,
  token text not null,
  environment text,
  updated_at timestamptz not null default pg_catalog.now(),
  unique (platform, token),
  check ((platform = 'apns' and token ~ '^[0-9a-f]{64,200}$'
      and environment in ('production', 'development'))
    or (platform = 'fcm' and token ~ '^[A-Za-z0-9:_-]+$'
      and pg_catalog.char_length(token) between 32 and 1024 and environment is null))
);
create index remote_client_push_owner_idx on public.remote_client_push(owner_id);

-- A notify reference, held while a Host's retry of the same event could still arrive.
create table public.remote_push_refs (
  host_id uuid not null references public.remote_hosts(id) on delete cascade,
  ref text not null check (ref ~ '^[A-Za-z0-9_-]{22}$'),
  expires_at timestamptz not null,
  primary key (host_id, ref)
);
create index remote_push_refs_expiry_idx on public.remote_push_refs(expires_at);

alter table public.remote_client_push enable row level security;
alter table public.remote_push_refs enable row level security;
revoke all on public.remote_client_push, public.remote_push_refs from public, anon, authenticated;
grant select, insert, update, delete on public.remote_client_push, public.remote_push_refs to service_role;

-- Revoking a client also forgets its device token at once: delivery checks the client too,
-- but nothing revoked should keep a token at rest. Otherwise as in 20261124120000.
create or replace function control_private.client_revoke(p_owner uuid, p_client uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare v_since timestamptz; v_sid uuid;
begin
  select greatest(pg_catalog.now() - interval '10 minutes', coalesce(revocations_reset_at, '-infinity'))
    into v_since from public.remote_access_accounts where user_id = p_owner for update;
  if not exists (select 1 from public.remote_clients where id = p_client and owner_id = p_owner
      and revoked_at is null) then
    return false;
  end if;
  if (select pg_catalog.count(*) from public.remote_clients where owner_id = p_owner
      and revoked_at >= v_since) >= 100 then
    perform control_private.revocations_reset(p_owner);
  end if;
  update public.remote_clients set revoked_at = pg_catalog.clock_timestamp() where id = p_client;
  delete from public.remote_client_push where client_id = p_client;
  delete from public.remote_web_sessions where client_id = p_client returning sid into v_sid;
  if v_sid is not null then perform control_private.auth_session_end(p_owner, v_sid); end if;
  return true;
end;
$$;

-- Registers this install's token for its own live native client. Browsers use Web Push and
-- never reach here (control refuses a web session before calling).
create function public.control_native_push_register(p_user uuid, p_client uuid, p_sid uuid,
  p_platform text, p_token text, p_environment text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_enabled boolean;
begin
  -- The account lock serializes one owner's registrations against the device cap.
  select enabled into v_enabled from public.remote_access_accounts where user_id = p_user for update;
  if v_enabled is distinct from true then return '{"outcome":"account-disabled"}'::jsonb; end if;
  if not exists (select 1 from public.remote_clients where id = p_client and owner_id = p_user
      and kind = 'desktop' and revoked_at is null)
      or not control_private.auth_session_alive(p_user, p_sid) then
    return '{"outcome":"not-found"}'::jsonb;
  end if;
  delete from public.remote_client_push where platform = p_platform and token = p_token
    and client_id <> p_client;
  if (select pg_catalog.count(*) from public.remote_client_push where owner_id = p_user
      and client_id <> p_client) >= 20 then
    return '{"outcome":"device-limit"}'::jsonb;
  end if;
  -- Wall clock, so devices registered in one transaction still order newest first.
  insert into public.remote_client_push(client_id, owner_id, sid, platform, token, environment, updated_at)
    values (p_client, p_user, p_sid, p_platform, p_token, p_environment, pg_catalog.clock_timestamp())
    on conflict (client_id) do update set sid = excluded.sid, platform = excluded.platform,
      token = excluded.token, environment = excluded.environment, updated_at = excluded.updated_at;
  return '{"outcome":"registered"}'::jsonb;
end;
$$;

-- Idempotent for the owner's own client, revoked or not.
create function public.control_native_push_unregister(p_user uuid, p_client uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.remote_clients where id = p_client and owner_id = p_user) then
    return '{"outcome":"not-found"}'::jsonb;
  end if;
  delete from public.remote_client_push where client_id = p_client;
  return '{"outcome":"removed"}'::jsonb;
end;
$$;

-- A Host's notify: its owner's live devices, once per reference. Every check happens here,
-- at delivery: the Host is not revoked, the account is enabled, each device's client is
-- live and the session that registered it still exists. Tokens failing those are dropped.
create function public.control_native_push_targets(p_host uuid, p_ref text, p_ttl_sec int) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_owner uuid; v_enabled boolean;
begin
  if p_ttl_sec is null or p_ttl_sec not between 1 and 3600 then raise exception 'invalid ref ttl'; end if;
  select h.owner_id, a.enabled into v_owner, v_enabled from public.remote_hosts h
    join public.remote_access_accounts a on a.user_id = h.owner_id
    where h.id = p_host and h.revoked_at is null;
  if v_owner is null then return '{"outcome":"gone"}'::jsonb; end if;
  if v_enabled is distinct from true then return '{"outcome":"account-disabled"}'::jsonb; end if;
  delete from public.remote_push_refs where ctid in (select ctid from public.remote_push_refs
    where expires_at < pg_catalog.now() limit 100);
  insert into public.remote_push_refs(host_id, ref, expires_at)
    values (p_host, p_ref, pg_catalog.now() + pg_catalog.make_interval(secs => p_ttl_sec))
    on conflict do nothing;
  if not found then return '{"outcome":"duplicate"}'::jsonb; end if;
  delete from public.remote_client_push p where p.owner_id = v_owner and (
    not exists (select 1 from public.remote_clients c where c.id = p.client_id
      and c.owner_id = v_owner and c.revoked_at is null)
    or not control_private.auth_session_alive(v_owner, p.sid));
  return pg_catalog.jsonb_build_object('outcome', 'targets', 'targets', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'clientId', t.client_id, 'platform', t.platform, 'token', t.token,
      'environment', t.environment)) order by t.updated_at desc, t.client_id)
    from (select client_id, platform, token, environment, updated_at from public.remote_client_push
      where owner_id = v_owner order by updated_at desc, client_id limit 20) t), '[]'::jsonb));
end;
$$;

-- A provider said the token is no longer valid. Only that exact token goes: a phone that
-- registered a fresh one meanwhile keeps it.
create function public.control_native_push_forget(p_client uuid, p_token text) returns jsonb
language sql security invoker set search_path = '' as $$
  with gone as (delete from public.remote_client_push where client_id = p_client and token = p_token
    returning 1)
  select case when exists (select 1 from gone) then '{"outcome":"forgotten"}'::jsonb
    else '{"outcome":"not-found"}'::jsonb end;
$$;

-- Same ACL for every RPC and helper: only the server's service role may execute them.
do $$
declare v_function text;
begin
  for v_function in select pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
    pg_catalog.pg_get_function_identity_arguments(p.oid)) from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'control_private' or (n.nspname = 'public' and p.proname like 'control\_%' escape '\')
  loop
    execute 'revoke all on function ' || v_function || ' from public, anon, authenticated';
    execute 'grant execute on function ' || v_function || ' to service_role';
  end loop;
end;
$$;
