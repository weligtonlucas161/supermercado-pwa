alter table private.stock_imports add column if not exists sector text, add column if not exists complete_snapshot boolean not null default true;
alter table public.produtos add column if not exists expiry_review jsonb;
create table if not exists private.stock_expiry_reviews(
 id uuid primary key default gen_random_uuid(),
 store_id text not null, product_id text not null,
 import_id uuid not null references private.stock_imports(id),
 lots jsonb not null, expired integer not null, covered integer not null,
 imported integer not null, previous integer, status text not null default 'pending' check(status in ('pending','approved')),
 approved_by uuid, approved_at timestamptz, additional integer, already_registered boolean
);
create unique index if not exists expiry_one_pending on private.stock_expiry_reviews(store_id,product_id) where status='pending';
alter table private.stock_expiry_reviews enable row level security;
revoke all on private.stock_expiry_reviews from public,anon,authenticated;
create or replace function private.expired_stock_lots(p_store text,p_product text) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(expires_on::text,quantity),'{}'::jsonb)
 from public.validity_audit_counts where store_id=p_store and product_id=p_product
 and expires_on < (now() at time zone 'America/Sao_Paulo')::date
$$;
create or replace function private.reconcile_stock_expiry(p_id uuid,p_store text,p_mode text) returns void
language plpgsql set search_path='' as $$
declare m record; v_lots jsonb; n integer; v_covered integer; old_review private.stock_expiry_reviews%rowtype; review_id uuid;
begin
 for m in select sm.* from private.stock_import_movements sm where sm.import_id=p_id and
 (exists(select 1 from public.validity_audit_counts v where v.store_id=p_store and v.product_id=sm.product_id and v.expires_on < (now() at time zone 'America/Sao_Paulo')::date)
 or exists(select 1 from private.stock_expiry_reviews e where e.store_id=p_store and e.product_id=sm.product_id and e.status='pending'))
 loop
  v_lots:=private.expired_stock_lots(p_store,m.product_id);
  select coalesce(sum(value::integer),0) into n from jsonb_each_text(v_lots);
  select * into old_review from private.stock_expiry_reviews where store_id=p_store and product_id=m.product_id and status='pending' for update;
  -- An absent count may be a correction; never silently clear a pending review.
  if n=0 then continue; end if;
  v_covered:=case when p_mode='baseline' then 0 else least(n,greatest(0,coalesce(m.previous,m.current)-m.current)) end;
  if old_review.id is not null and old_review.lots=v_lots then v_covered:=greatest(v_covered,old_review.covered); end if;
  if old_review.id is null then
    insert into private.stock_expiry_reviews(store_id,product_id,import_id,lots,expired,covered,imported,previous)
    values(p_store,m.product_id,p_id,v_lots,n,v_covered,m.current,m.previous) returning id into review_id;
  else
    update private.stock_expiry_reviews set import_id=p_id,lots=v_lots,expired=n,covered=v_covered,imported=m.current,previous=m.previous
    where id=old_review.id returning id into review_id;
  end if;
  update public.produtos set expiry_review=jsonb_build_object('id',review_id,'expired',n,'covered',v_covered,'reserved',n-v_covered,'lots',v_lots)
  where loja_id=p_store and id=m.product_id;
 end loop;
end $$;
revoke all on function private.expired_stock_lots(text,text) from public,anon,authenticated;
revoke all on function private.reconcile_stock_expiry(uuid,text,text) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.compare_stock_import(p_id uuid, p_store text, p_mode text)
 RETURNS TABLE(product_id text, ean_hash text, previous integer, current integer, movement text, absent boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p.id, coalesce(r.ean_hash, p.ean_hash), p.quantidade, coalesce(r.quantity, 0),
    case
      when p_mode = 'baseline' then 'baseline'
      when p.id is null then 'new'
      when coalesce(r.quantity, 0) = 0 and coalesce(p.quantidade, 0) > 0 then 'zeroed'
      when coalesce(r.quantity, 0) = 0 then 'still_zero'
      when coalesce(p.quantidade, 0) = 0 then 'restocked'
      when r.quantity < p.quantidade then 'out'
      when r.quantity > p.quantidade then 'in'
      else 'unchanged'
    end, r.ean_hash is null
  from (select id, ean_hash, quantidade from public.produtos where loja_id = p_store and (select sector is null or upper(setor) = sector from private.stock_imports where id=p_id)) p
  full join (select ean_hash, quantity from private.stock_import_rows where import_id = p_id) r
    on p.ean_hash = r.ean_hash
  where r.ean_hash is not null or (select complete_snapshot from private.stock_imports where id=p_id)
$function$;

CREATE OR REPLACE FUNCTION public.stock_import(p_action text, p_store text, p_id uuid DEFAULT NULL::uuid, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '45s'
AS $function$
declare
  batch private.stock_imports%rowtype;
  version text;
  comparison_summary jsonb;
  actor uuid := auth.uid();
begin
  if actor is null or not private.is_store_manager(p_store) then
    raise exception 'A importação integral é restrita à gerência da loja.' using errcode = '42501';
  end if;

  if p_action = 'history' then
    return coalesce((
      select jsonb_agg(to_jsonb(h) order by h.applied_at desc) from (
        select id, filename, mode, applied_at, reverted_at, summary
        from private.stock_imports
        where store_id = p_store and applied_at is not null
        order by applied_at desc limit 30
      ) h
    ), '[]'::jsonb);
  end if;

  if p_action = 'product_history' then
    return coalesce((
      select jsonb_agg(to_jsonb(h) order by h.applied_at desc) from (
        select i.id, i.filename, i.applied_at, i.reverted_at, m.previous, m.current, m.movement,
          (select min(last_change.applied_at) from private.stock_imports last_change
            join private.stock_import_movements lm on lm.import_id = last_change.id
            where lm.product_id = m.product_id and last_change.store_id = p_store
              and last_change.reverted_at is null
              and last_change.applied_at > coalesce((
                select max(ch.applied_at) from private.stock_imports ch
                join private.stock_import_movements cm on cm.import_id = ch.id
                where cm.product_id = m.product_id and ch.store_id = p_store
                  and ch.reverted_at is null and ch.applied_at <= i.applied_at
                  and (cm.movement = 'baseline' or cm.previous is distinct from cm.current)
              ), '-infinity'::timestamptz)
              and last_change.applied_at <= i.applied_at) as unchanged_since
        from private.stock_import_movements m join private.stock_imports i on i.id = m.import_id
        where m.product_id = p_data->>'product_id' and i.store_id = p_store
        order by i.applied_at desc limit 30
      ) h
    ), '[]'::jsonb);
  end if;

  if p_action = 'begin' then
    if p_data->>'sector' is null or p_data->>'sector' not in ('FRIOS','AÇOUGUE','PEIXARIA','MERCEARIA','PADARIA','BAZAR') then raise exception 'Setor inválido.'; end if;
    delete from private.stock_imports where store_id = p_store and actor_id = actor
      and applied_at is null and created_at < now() - interval '1 day';
    insert into private.stock_imports (id, store_id, actor_id, filename, mode, expected, sector, complete_snapshot)
      values (p_id, p_store, actor, left(p_data->>'filename', 255), p_data->>'mode', (p_data->>'count')::integer, p_data->>'sector', coalesce((p_data->>'complete')::boolean,false))
      on conflict (id) do nothing;
  end if;

  select * into batch from private.stock_imports where id = p_id and store_id = p_store for update;
  if not found or (p_action <> 'revert' and batch.actor_id <> actor) then
    raise exception 'Importação indisponível.' using errcode = '42501';
  end if;

  if p_action = 'begin' then return '{}'::jsonb; end if;

  if p_action = 'stage' then
    if batch.applied_at is not null or batch.preview_version is not null
      or jsonb_typeof(p_data) is distinct from 'array' or jsonb_array_length(p_data) not between 1 and 400 then
      raise exception 'Lote inválido ou já revisado.';
    end if;
    insert into private.stock_import_rows (import_id, ean_hash, quantity, payload)
      select p_id, r->>'ean_hash', (r->>'quantity')::integer, r - 'ean_hash' - 'quantity'
      from jsonb_array_elements(p_data) r
      where length(r->>'nome') between 1 and 2000 and length(r->>'codigo_barras') between 1 and 1000
        and r->>'setor' = batch.sector and length(r->>'ciphertext') between 1 and 12000
        and length(r->>'iv') between 1 and 100;
    if (select count(*) from private.stock_import_rows where import_id = p_id) > batch.expected then
      raise exception 'Quantidade de linhas diverge da planilha.';
    end if;
    return '{}'::jsonb;
  end if;

  if p_action = 'apply' and batch.applied_at is not null and batch.reverted_at is null then
    return batch.summary;
  end if;

  if p_action in ('apply', 'revert') then
    if not pg_try_advisory_xact_lock(hashtextextended(p_store, 16802)) then
      raise exception 'Já há uma importação sendo processada nesta loja.';
    end if;
    -- A FK dos produtos toma KEY SHARE na loja para novos cadastros.
    -- Trave a loja e os produtos existentes para impedir alterações após a prévia.
    perform id from public.lojas where id = p_store for update nowait;
    perform id from public.produtos where loja_id = p_store order by id for update nowait;
  end if;

  if p_action = 'revert' then
    if batch.sector is not null then raise exception 'Reversão de importação conciliada requer revisão do histórico.'; end if;
    if batch.reverted_at is not null then return batch.summary; end if;
    if batch.applied_at is null or batch.applied_version is distinct from private.stock_import_version(p_store)
      or exists (select 1 from private.stock_imports i
        where i.store_id = p_store and i.applied_at > batch.applied_at) then
      raise exception 'O estoque já mudou após esta importação. A reversão foi bloqueada.';
    end if;
    update public.produtos p set quantidade = coalesce(m.previous, 0), last_stock_import = null, updated_at = now()
      from private.stock_import_movements m
      where m.import_id = p_id and p.id = m.product_id and p.loja_id = p_store
        and (p.last_stock_import is not null or p.quantidade is distinct from coalesce(m.previous, 0));
    update private.stock_imports set reverted_at = clock_timestamp() where id = p_id;
    return batch.summary;
  end if;

  if p_action not in ('preview', 'apply') or batch.applied_at is not null then
    raise exception 'Ação de importação inválida.';
  end if;

  if (select count(*) from private.stock_import_rows where import_id = p_id) <> batch.expected then
    raise exception 'A planilha contém dados inválidos ou incompletos.';
  end if;
  if exists (select 1 from public.produtos where loja_id = p_store and upper(setor)=batch.sector and ean_hash is null) then
    raise exception 'Há produtos sem código indexado na loja. Corrija o cadastro antes de importar.';
  end if;
  if exists (
    select distinct left(ean_hash, 3) from public.produtos where loja_id = p_store and upper(setor)=batch.sector
    except
    select distinct left(ean_hash, 3) from private.stock_import_rows where import_id = p_id
  ) then
    raise exception 'O formato dos códigos da planilha não é compatível com o índice da loja.';
  end if;

  if exists (select 1 from public.produtos p join private.stock_import_rows r on r.ean_hash=p.ean_hash and r.import_id=p_id where p.loja_id=p_store and upper(p.setor) is distinct from batch.sector) then raise exception 'A planilha contém produto cadastrado em outro setor.'; end if;
  version := private.stock_import_version(p_store);

  if p_action = 'preview' then
    select jsonb_build_object(
      'total', count(*), 'new', count(*) filter (where product_id is null),
      'out', count(*) filter (where movement = 'out'),
      'in', count(*) filter (where movement = 'in'),
      'restocked', count(*) filter (where movement = 'restocked'),
      'unchanged', count(*) filter (where movement = 'unchanged'),
      'zeroed', count(*) filter (where previous > 0 and current = 0),
      'still_zero', count(*) filter (where product_id is not null and previous = 0 and current = 0),
      'absent', count(*) filter (where absent),
      'large_reduction', coalesce(sum(previous), 0) > 0
        and coalesce(sum(current), 0) < sum(previous) * 0.7
    ) into comparison_summary from private.compare_stock_import(p_id, p_store, batch.mode);
    if version is distinct from private.stock_import_version(p_store) then
      raise exception 'O estoque mudou durante a comparação. Recarregue a prévia.';
    end if;
    update private.stock_imports set preview_version = version, summary = comparison_summary where id = p_id;
    return comparison_summary;
  end if;

  if batch.preview_version is distinct from version then
    raise exception 'O estoque mudou desde a prévia. Gere uma nova comparação.';
  end if;

  with comparison as materialized (select * from private.compare_stock_import(p_id, p_store, batch.mode)),
  inserted as (
    insert into public.produtos (loja_id, ean_hash, nome, codigo_barras, plu, codigo_fornecedor,
      setor, departamento, quantidade, is_encrypted, ciphertext, iv, last_stock_import)
    select p_store, r.ean_hash, r.payload->>'nome', r.payload->>'codigo_barras',
      r.payload->>'plu', r.payload->>'codigo_fornecedor', r.payload->>'setor', r.payload->>'departamento',
      r.quantity, true, r.payload->>'ciphertext', r.payload->>'iv',
      jsonb_build_object('movement', c.movement, 'previous', c.previous, 'current', c.current)
    from comparison c join private.stock_import_rows r on r.import_id = p_id and r.ean_hash = c.ean_hash
    where c.product_id is null returning id, ean_hash
  )
  insert into private.stock_import_movements (import_id, product_id, previous, current, movement)
    select p_id, coalesce(c.product_id, i.id), c.previous, c.current, c.movement
    from comparison c left join inserted i on i.ean_hash = c.ean_hash;

  with details as (
    select product_id, current, jsonb_build_object('movement', movement, 'previous', previous, 'current', current) as badge
    from private.stock_import_movements where import_id = p_id
  )
  update public.produtos p set quantidade = m.current, last_stock_import = m.badge, updated_at = now()
    from details m where m.product_id = p.id and p.loja_id = p_store
      and (p.quantidade is distinct from m.current or p.last_stock_import is distinct from m.badge);

  insert into public.produtos_catalogo_universal (codigo_barras, nome, ean_hash, criado_em, atualizado_em)
    select p.codigo_barras, p.nome, p.ean_hash, now(), now()
    from private.stock_import_movements m
    join public.produtos p on p.id = m.product_id
    where m.import_id = p_id and m.previous is null
      and not exists (select 1 from public.produtos_catalogo_universal c where c.ean_hash = p.ean_hash)
    on conflict do nothing;

  perform private.reconcile_stock_expiry(p_id,p_store,batch.mode);
  update private.stock_imports set applied_at = clock_timestamp(), applied_version = private.stock_import_version(p_store)
    where id = p_id;
  delete from private.stock_import_rows where import_id = p_id;
  return batch.summary;
end
$function$;

create or replace function public.approve_stock_expiry(p_store text,p_id uuid,p_expected integer,p_covered integer,p_already_registered boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.stock_expiry_reviews%rowtype; p public.produtos%rowtype; u public.usuarios%rowtype; adjustment integer;
begin
 if auth.uid() is null or not private.is_store_manager(p_store) then raise exception 'Aprovação restrita à gerência.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_store,16802));
 select * into r from private.stock_expiry_reviews where store_id=p_store and id=p_id for update;
 if not found then raise exception 'Pendência indisponível.'; end if;
 if r.status='approved' then return jsonb_build_object('additional',r.additional); end if;
 select * into p from public.produtos where loja_id=p_store and id=r.product_id for update;
 if not found or p.quantidade is distinct from p_expected then raise exception 'Saldo mudou. Atualize a tela.'; end if;
 perform 1 from public.validity_audit_counts where store_id=p_store and product_id=r.product_id for update;
 if r.lots is distinct from private.expired_stock_lots(p_store,r.product_id) then raise exception 'Validade mudou. Reimporte a planilha para conciliar.'; end if;
 if p_covered is null or p_covered<0 or p_covered>r.expired or (p_already_registered and p_covered<>r.expired) then raise exception 'Quantidade já baixada inválida.'; end if;
 adjustment:=r.expired-p_covered;
 if adjustment>p.quantidade then raise exception 'A baixa excede o saldo. Confira o estoque e a quantidade já baixada.'; end if;
 select * into u from public.usuarios where auth_user_id=auth.uid() and ativo and (loja_id=p_store or cargo='saas_admin') limit 1;
 if not found then raise exception 'Operador não identificado.'; end if;
 if not p_already_registered then
 insert into public.avarias_estoque(id,loja_id,codigo_barras,codigo_reduzido,produto_nome,quantidade,tipo_avaria,para_troca,setor,registrado_por_nome,registrado_por_matricula)
 values(r.id::text,p_store,p.codigo_barras,p.plu,p.nome,r.expired,'Prazo de validade expirado',false,p.setor,u.nome,u.matricula);
 end if;
 update public.produtos set quantidade=quantidade-adjustment,expiry_review=null,updated_at=now() where id=p.id and loja_id=p_store;
 delete from public.validity_audit_counts where store_id=p_store and product_id=r.product_id and r.lots ? expires_on::text;
 update private.stock_expiry_reviews set status='approved',approved_by=auth.uid(),approved_at=now(),additional=adjustment,covered=p_covered,already_registered=p_already_registered where id=r.id;
 return jsonb_build_object('additional',adjustment);
end $$;
revoke all on function public.approve_stock_expiry(text,uuid,integer,integer,boolean) from public,anon;
grant execute on function public.approve_stock_expiry(text,uuid,integer,integer,boolean) to authenticated;
