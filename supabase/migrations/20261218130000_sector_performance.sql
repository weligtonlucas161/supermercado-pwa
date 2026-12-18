create or replace function public.store_sector_performance(p_store text)
returns table(sector text, products bigint, units bigint, zero_stock bigint, low_stock bigint,
              expired_units bigint, expiring_units bigint, pending_reviews bigint, damage_units bigint)
language sql stable security invoker set search_path='' as $$
with inventory as (
 select id,upper(trim(setor)) as sector,quantidade,expiry_review
 from public.produtos where loja_id=p_store
), stock as (
 select sector,count(*) as products,sum(quantidade) as units,
 count(*) filter(where quantidade<=0) as zero_stock,
 count(*) filter(where quantidade between 1 and 10) as low_stock,
 count(*) filter(where expiry_review is not null) as pending_reviews
 from inventory group by sector
), expiry as (
 select p.sector,sum(v.quantity) filter(where v.expires_on < (now() at time zone 'America/Sao_Paulo')::date) as expired_units,
 sum(v.quantity) filter(where v.expires_on between (now() at time zone 'America/Sao_Paulo')::date and (now() at time zone 'America/Sao_Paulo')::date+7) as expiring_units
 from public.validity_audit_counts v join inventory p on p.id=v.product_id where v.store_id=p_store group by p.sector
), damage as (
 select upper(trim(coalesce(nullif(setor,''),'Setor não informado'))) as sector,sum(quantidade) as damage_units
 from public.avarias_estoque where loja_id=p_store and timestamp >= extract(epoch from now()-interval '30 days')*1000 group by 1
), names as (
 select sector from stock union select sector from damage union select upper(trim(nome)) from public.setores_loja where loja_id=p_store
)
select n.sector,coalesce(s.products,0),coalesce(s.units,0),coalesce(s.zero_stock,0),coalesce(s.low_stock,0),
 coalesce(e.expired_units,0),coalesce(e.expiring_units,0),coalesce(s.pending_reviews,0),coalesce(d.damage_units,0)
from names n left join stock s using(sector) left join expiry e using(sector) left join damage d using(sector)
where n.sector is not null order by n.sector
$$;
revoke all on function public.store_sector_performance(text) from public,anon;
grant execute on function public.store_sector_performance(text) to authenticated;
