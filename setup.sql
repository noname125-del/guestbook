begin;

create schema if not exists doran_private;
revoke all on schema doran_private from public, anon, authenticated;
grant usage on schema doran_private to service_role;

create table if not exists doran_private.jerseys (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 24),
  prompt text not null default '' check (char_length(prompt) <= 8000),
  salt text not null,
  pass_hash text not null
);
alter table doran_private.jerseys add column if not exists prompt text not null default '';
alter table doran_private.jerseys drop constraint if exists jerseys_prompt_check;
alter table doran_private.jerseys add constraint jerseys_prompt_check check (char_length(prompt) <= 8000);
create table if not exists doran_private.notes (
  jersey uuid not null references doran_private.jerseys(id) on delete cascade,
  slot integer not null check (slot between 1 and 2147483640),
  signature text not null check (char_length(signature) between 1 and 12),
  question text not null default '' check (char_length(question) <= 60),
  body text not null check (char_length(body) between 1 and 1000),
  submission_id uuid not null,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (jersey, slot),
  unique (jersey, submission_id)
);
alter table doran_private.notes add column if not exists question text not null default '';
alter table doran_private.notes drop constraint if exists notes_body_check;
alter table doran_private.notes add constraint notes_body_check check (char_length(body) between 1 and 1000);
create table if not exists doran_private.rate_log (
  fingerprint text not null,
  created_at timestamptz not null default now()
);
create index if not exists doran_rate_time on doran_private.rate_log (created_at);
create index if not exists doran_rate_fingerprint on doran_private.rate_log (fingerprint, created_at);
grant select, insert on doran_private.jerseys, doran_private.notes to service_role;
grant select, insert, delete on doran_private.rate_log to service_role;
alter table doran_private.jerseys enable row level security;
alter table doran_private.notes enable row level security;
alter table doran_private.rate_log enable row level security;

create or replace function doran_private.allow_request(rate_key text, max_attempts integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(53843, pg_catalog.hashtext(rate_key));
  delete from doran_private.rate_log where created_at < clock_timestamp() - interval '10 minutes';
  if exists (
    select 1 from doran_private.rate_log where fingerprint = rate_key offset (max_attempts - 1)
  ) then
    return false;
  end if;
  insert into doran_private.rate_log(fingerprint) values (rate_key);
  return true;
end;
$$;

create or replace function public.doran_jersey_create(
  room_id uuid, room_name text, room_prompt text, password_salt text, password_hash text, rate_key text
)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not doran_private.allow_request(rate_key, 4) then return false; end if;
  insert into doran_private.jerseys(id, name, prompt, salt, pass_hash)
    values (room_id, room_name, coalesce(room_prompt, ''), password_salt, password_hash);
  return true;
end;
$$;

create or replace function public.doran_jersey_unlock(room_id uuid, rate_key text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  credentials jsonb;
begin
  select jsonb_build_object('salt', salt, 'hash', pass_hash) into credentials
  from doran_private.jerseys where id = room_id;
  if credentials is null then return jsonb_build_object('error', 'missing'); end if;
  if not doran_private.allow_request(rate_key, 8) then return jsonb_build_object('error', 'rate'); end if;
  return credentials;
end;
$$;

create or replace function public.doran_jersey_board(room_id uuid, requested_page integer, can_read boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with last_board as (
    select (coalesce(max(slot), 1) - 1) / 12 + 1 as n
    from doran_private.notes where jersey = room_id
  ), bounds as (
    select n + case when n < 178956970 and (
      select count(*) from doran_private.notes where jersey = room_id and slot between (n-1)*12+1 and n*12
    ) = 12 then 1 else 0 end as pages
    from last_board
  ), current_board as (
    select least(greatest(coalesce(requested_page, pages), 1), pages) as page, pages from bounds
  )
  select jsonb_build_object(
    'name', jerseys.name, 'prompt', jerseys.prompt, 'owner', can_read, 'page', page, 'pages', pages,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slot', slot, 'hidden', hidden,
        'signature', case when not hidden then signature end,
        'question', case when not hidden then question end,
        'body', case when can_read and not hidden then body end
      ) order by slot)
      from doran_private.notes where jersey = room_id and slot between (page-1)*12+1 and page*12
    ), '[]'::jsonb)
  ) from current_board cross join doran_private.jerseys where jerseys.id = room_id
$$;

create or replace function public.doran_jersey_write(
  room_id uuid, signer text, question_text text, note_text text, preferred_slot integer, submission_key uuid, rate_key text
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  chosen_slot integer;
  target_page integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(53842, pg_catalog.hashtext(room_id::text));
  if not exists (select 1 from doran_private.jerseys where id = room_id) then
    return jsonb_build_object('error', 'missing');
  end if;
  select slot into chosen_slot from doran_private.notes where jersey = room_id and submission_id = submission_key;
  if chosen_slot is not null then return jsonb_build_object('slot', chosen_slot); end if;

  target_page := (public.doran_jersey_board(room_id, null, false)->>'pages')::integer;
  if preferred_slot is not null then
    if preferred_slot < 1 or preferred_slot > target_page * 12 or exists (
      select 1 from doran_private.notes where jersey = room_id and slot = preferred_slot
    ) then
      return jsonb_build_object('error', 'taken');
    end if;
    chosen_slot := preferred_slot;
  else
    select candidate.slot into chosen_slot
    from pg_catalog.generate_series((target_page-1)*12+1, target_page*12) as candidate(slot)
    where not exists (select 1 from doran_private.notes where jersey = room_id and slot = candidate.slot)
    order by candidate.slot limit 1;
  end if;
  if chosen_slot is null then return jsonb_build_object('error', 'taken'); end if;
  if not doran_private.allow_request(rate_key, 4) then return jsonb_build_object('error', 'rate'); end if;

  insert into doran_private.notes(jersey, slot, signature, question, body, submission_id)
    values (room_id, chosen_slot, signer, coalesce(question_text, ''), note_text, submission_key);
  return jsonb_build_object('slot', chosen_slot);
end;
$$;

revoke all on function
  doran_private.allow_request(text, integer),
  public.doran_jersey_create(uuid, text, text, text, text, text),
  public.doran_jersey_unlock(uuid, text),
  public.doran_jersey_board(uuid, integer, boolean),
  public.doran_jersey_write(uuid, text, text, text, integer, uuid, text)
  from public, anon, authenticated;
grant execute on function
  doran_private.allow_request(text, integer),
  public.doran_jersey_create(uuid, text, text, text, text, text),
  public.doran_jersey_unlock(uuid, text),
  public.doran_jersey_board(uuid, integer, boolean),
  public.doran_jersey_write(uuid, text, text, text, integer, uuid, text)
  to service_role;
commit;
