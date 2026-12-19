create table private.radar_sales(store_id text not null,product_id text not null,day date not null,units integer not null check(units>=0),primary key(store_id,day,product_id));
revoke all on private.radar_sales from public,anon,authenticated;
alter table private.radar_sales enable row level security;
create function public.import_radar_sales(p_store text,p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if auth.uid() is null or not private.is_store_manager(p_store) then raise exception 'Importação restrita à gerência.';end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 100000 then raise exception 'Quantidade de linhas inválida.';end if;
 insert into private.radar_sales(store_id,product_id,day,units)
 select p_store,r.id,r.day,r.units from jsonb_to_recordset(p_rows) r(id text,day date,units int) join public.produtos p on p.id=r.id and p.loja_id=p_store
 where r.day<=(now() at time zone 'America/Sao_Paulo')::date
 on conflict(store_id,day,product_id) do update set units=excluded.units;
 get diagnostics n=row_count;
 if n<>jsonb_array_length(p_rows) then raise exception 'Produto ou data inválida.';end if;
 return n;
end $$;
create function public.read_radar_sales(p_store text,p_days integer)
returns jsonb language sql stable security definer set search_path='' as $$
 with dates as(select (now() at time zone 'America/Sao_Paulo')::date as today),
 scoped as(select s.* from private.radar_sales s join public.produtos p on p.id=s.product_id and p.loja_id=s.store_id cross join dates d
 where s.store_id=p_store and p_days in(1,7,10,30) and s.day between d.today-greatest(10,2*p_days)+1 and d.today
 and (private.is_store_manager(p_store) or exists(select 1 from public.usuarios u where u.ativo and u.auth_user_id=auth.uid() and u.loja_id=p_store and lower(u.cargo)<>'promotor' and (upper(trim(u.setor)) in ('TODOS','GERAL') or upper(trim(u.setor))=upper(trim(p.setor)))))),
 stats as(select product_id,sum(units) filter(where day>today-p_days) sold,sum(units) filter(where day<=today-p_days and day>today-2*p_days) prior,count(*) filter(where day<=today-p_days and day>today-2*p_days) prior_coverage,count(*) filter(where day>today-p_days) coverage,count(*) filter(where day>today-p_days and units>0) frequency,
 count(*) filter(where day>today-10 and units=0) zero10,count(*) filter(where day>today-7 and units=0) zero7 from scoped cross join dates group by product_id),
 trend as(select day,sum(units) units from scoped cross join dates where day>today-p_days group by day)
 select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(stats)) from stats),'[]'),'trend',coalesce((select jsonb_agg(to_jsonb(trend) order by day) from trend),'[]'));
$$;
revoke all on function public.import_radar_sales(text,jsonb),public.read_radar_sales(text,integer) from public,anon;
grant execute on function public.import_radar_sales(text,jsonb),public.read_radar_sales(text,integer) to authenticated;
