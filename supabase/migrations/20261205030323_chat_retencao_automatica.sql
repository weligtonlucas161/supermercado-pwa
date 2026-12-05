create schema if not exists chat_retention;
revoke all on schema chat_retention from public, anon, authenticated;

create table chat_retention.cycles (
  store_id text primary key references public.lojas(id) on delete cascade,
  next_cleanup_at timestamptz not null,
  message_count bigint not null check (message_count >= 0)
);
alter table chat_retention.cycles enable row level security;
create index on chat_retention.cycles (next_cleanup_at);

-- Keep the initial count and trigger installation consistent with incoming writes.
lock table public.chat_mensagens in share row exclusive mode;
insert into chat_retention.cycles (store_id, next_cleanup_at, message_count)
select loja_id, statement_timestamp() + interval '168 hours', count(*)
from public.chat_mensagens
group by loja_id;

create function chat_retention.after_message_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted record;
  cycle chat_retention.cycles%rowtype;
  checked_at timestamptz;
begin
  -- The transition table contains only rows accepted by the INSERT and RLS.
  for inserted in
    select loja_id, count(*) as total
    from inserted_chat_messages group by loja_id order by loja_id
  loop
    insert into chat_retention.cycles (store_id, next_cleanup_at, message_count)
    values (inserted.loja_id, clock_timestamp() + interval '168 hours', 0)
    on conflict (store_id) do nothing;

    select * into strict cycle from chat_retention.cycles
    where store_id = inserted.loja_id for update;
    checked_at := clock_timestamp();

    if cycle.next_cleanup_at <= checked_at then
      delete from public.chat_mensagens as message where loja_id = inserted.loja_id
      and not exists (
        select 1 from inserted_chat_messages as pending where pending.id = message.id
      );
      cycle.message_count := 0;
      cycle.next_cleanup_at := checked_at + interval '168 hours';
    end if;

    cycle.message_count := cycle.message_count + inserted.total;
    if cycle.message_count >= 1000 then
      delete from public.chat_mensagens where loja_id = inserted.loja_id;
      cycle.message_count := 0;
      cycle.next_cleanup_at := checked_at + interval '168 hours';
    end if;

    update chat_retention.cycles
    set message_count = cycle.message_count, next_cleanup_at = cycle.next_cleanup_at
    where store_id = inserted.loja_id;
  end loop;
  return null;
end;
$$;
revoke all on function chat_retention.after_message_insert() from public, anon, authenticated;

create trigger chat_retention_after_insert
after insert on public.chat_mensagens
referencing new table as inserted_chat_messages
for each statement execute function chat_retention.after_message_insert();

create function chat_retention.clear_due_cycles()
returns void
language plpgsql
set search_path = ''
as $$
declare
  due_store_id text;
begin
  for due_store_id in
    select store_id from chat_retention.cycles
    where next_cleanup_at <= statement_timestamp()
    order by next_cleanup_at
    for update skip locked
  loop
    delete from public.chat_mensagens where loja_id = due_store_id;
    update chat_retention.cycles
    set message_count = 0, next_cleanup_at = clock_timestamp() + interval '168 hours'
    where store_id = due_store_id;
  end loop;
end;
$$;
revoke all on function chat_retention.clear_due_cycles() from public, anon, authenticated;

select cron.schedule(
  'superpwa-chat-retention',
  '* * * * *',
  'select chat_retention.clear_due_cycles()'
);
