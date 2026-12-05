-- Rollback of invite_002_every_ps_user.sql (PS 1.68). Deploy an earlier squad function
-- that uses neither auto_enroll nor auto_join_account. If invite_003 is present, drop
-- public.auto_enroll(text, text, text, text) afterward and keep the decline blocks.
-- People already let in keep their membership.
do $$ begin
  if to_regprocedure('public.auto_enroll(text,text,text,text)') is not null then
    raise exception 'Remove auto_enroll before rolling back auto_join_account';
  end if;
end $$;

drop function if exists public.auto_join_account(text, text, text);
