-- Apply on the G Squad hub before deploying the matching squad edge function.
-- Older automatic clients can resume a signed member row. Only an explicit Join may
-- create a row, and only in the existing G Squad. The one-time invite RPC is separate.
-- Rolling back only the web client keeps these rules in force. Restoring the previous
-- edge function restores background enrollment too, so only do that intentionally.
-- The previous edge works with the additive schema and the decline tombstones.

do $$ begin
  if to_regprocedure('public.auto_join_account(text,text,text)') is null then
    raise exception 'Apply invite_002_every_ps_user before invite_003_explicit_enrollment';
  end if;
end $$;

create or replace function public.auto_enroll(p_sign_pub text, p_box_pub text, p_who text, p_mode text)
returns jsonb language plpgsql set search_path = '' as $$
declare sid uuid; sq public.squads; old public.squad_members;
begin
  if p_mode is null or p_mode not in ('resume', 'account', 'request') then
    raise exception 'explicit' using errcode = 'P0001';
  end if;
  -- Use the same lock order as auto_squad and the admission functions. Existing
  -- RPCs can now only find the listed squad, never create or recreate one.
  select listed_squad into sid from public.dir_config where id for update;
  if sid is null then raise exception 'unlisted' using errcode = 'P0001'; end if;
  select * into sq from public.squads where id = sid for update;
  if not found then raise exception 'unlisted' using errcode = 'P0001'; end if;

  if exists (select 1 from public.squad_blocked where squad_id = sid and who = p_who)
     or exists (select 1 from public.squad_members where squad_id = sid and left_at is not null and sign_pub = p_sign_pub) then
    raise exception 'removed' using errcode = 'P0001';
  end if;
  select * into old from public.squad_members where squad_id = sid and sign_pub = p_sign_pub and left_at is null;
  if found and (old.box_pub is distinct from p_box_pub or (old.who is not null and old.who is distinct from p_who)) then
    raise exception 'explicit' using errcode = 'P0001';
  end if;
  if p_mode = 'resume' then
    if old.id is null then raise exception 'explicit' using errcode = 'P0001'; end if;
    return jsonb_build_object('squad', sid, 'member', old.id, 'gen', sq.gen, 'key', old.has_key,
      'start', old.admitted and sq.meta_ct is null and not old.has_key, 'admitted', old.admitted);
  end if;
  if p_mode = 'account' then return public.auto_join_account(p_sign_pub, p_box_pub, p_who); end if;
  return public.auto_join(p_sign_pub, p_box_pub, p_who);
end $$;

-- Keep the declined key as a tombstone through the normal 30-day row retention.
-- The stable join-id block remains after row cleanup. Explicit fresh invites still work.
-- Legacy retired rows have no reason attached. Only an explicit admin decline writes a new stable block.
create or replace function public.invite_turn_away(p_admin uuid, p_target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare me public.squad_members; sq public.squads; t public.squad_members;
begin
  select * into me from public.squad_members where id = p_admin and left_at is null and admitted;
  if not found then raise exception 'member' using errcode = 'P0001'; end if;
  select * into sq from public.squads where id = me.squad_id for update;
  if sq.created_by is distinct from me.id then raise exception 'admin' using errcode = 'P0001'; end if;
  select * into t from public.squad_members where id = p_target and squad_id = sq.id for update;
  if not found or t.admitted then raise exception 'request' using errcode = 'P0001'; end if;
  update public.squad_members set left_at = coalesce(t.left_at, now()), ask_ct = null, updated_at = now() where id = t.id;
  if t.who is not null then insert into public.squad_blocked (squad_id, who) values (sq.id, t.who) on conflict do nothing; end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.auto_enroll(text, text, text, text) from public, anon, authenticated;
grant execute on function public.auto_enroll(text, text, text, text) to service_role;
