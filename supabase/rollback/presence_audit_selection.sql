-- Do not revert while scoped audits are active; retain historical selection column.
DO $$ begin if exists (select 1 from public.auditoria_presenca_sessoes where status='ATIVA' and produto_ids is not null) then raise exception 'Scoped audits still active'; end if; end; $$;
drop trigger if exists validate_presence_audit_report_scope on public.auditoria_produtos;
drop trigger if exists validate_presence_audit_bip_scope on public.auditoria_presenca_bips;
drop trigger if exists validate_presence_audit_scope on public.auditoria_presenca_sessoes;
drop function if exists private.validate_presence_audit_bip_scope();
drop function if exists private.validate_presence_audit_scope();
CREATE OR REPLACE FUNCTION private.archive_expired_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.status <> 'ATIVA' or new.status <> 'CONCLUIDA'
     or old.tipo not in ('PRESENCA','INVENTARIO')
     or old.timestamp + 18000000 > (extract(epoch from now()) * 1000)::bigint then
    return new;
  end if;

  insert into public.auditorias_finalizadas (
    id,loja_id,setor,tipo,iniciada_por_nome,iniciada_por_matricula,finalizada_por_nome,
    finalizada_por_matricula,iniciada_em,finalizada_em,data_auditoria,hora_auditoria,chave_auditoria,
    encerrada_por_tempo
  ) values (old.id,old.loja_id,old.setor,old.tipo,old.iniciada_por_nome,old.iniciada_por_matricula,
    'Encerramento automático',old.iniciada_por_matricula,old.timestamp,old.timestamp+18000000,
    old.data_auditoria,old.hora_auditoria,old.chave_auditoria,true)
  on conflict (id) do nothing;

  insert into public.auditoria_produtos (
    id, sessao_id, loja_id, produto_id, codigo_barras, plu, nome, setor,
    quantidade_sistema, quantidade_fisica, divergencia, status_presenca,
    data_auditoria, hora_auditoria, chave_auditoria, operador_nome, operador_matricula, auditado_em
  )
  select old.id || ':timeout:' || coalesce(p.id,b.produto_id), old.id, old.loja_id,
    coalesce(p.id,b.produto_id), coalesce(b.codigo_barras,p.codigo_barras), p.plu,
    coalesce(b.produto_nome,p.nome), old.setor, coalesce(p.quantidade,0), b.quantidade_fisica,
    case when old.tipo='INVENTARIO' and b.quantidade_fisica is not null then b.quantidade_fisica-coalesce(p.quantidade,0) end,
    case when b.id is null then 'PENDENTE' else 'CONFIRMADO' end,
    old.data_auditoria, old.hora_auditoria, old.chave_auditoria, b.operador_nome, b.operador_matricula,
    coalesce(b.timestamp,old.timestamp + 18000000)
  from (
    select id,codigo_barras,nome,plu,quantidade
    from public.produtos where loja_id=old.loja_id and upper(btrim(setor))=upper(btrim(old.setor))
  ) p full join (
    select distinct on (produto_id) * from public.auditoria_presenca_bips
    where sessao_id=old.id and loja_id=old.loja_id
    order by produto_id,timestamp desc,id desc
  ) b on b.produto_id=p.id
  where not exists (select 1 from public.auditoria_produtos existing
    where existing.sessao_id=old.id and existing.loja_id=old.loja_id)
  on conflict (id) do nothing;

  -- For a reopened session, merge additional scans into the saved snapshot.
  update public.auditoria_produtos item
    set status_presenca='CONFIRMADO', quantidade_fisica=b.quantidade_fisica,
        divergencia=case when old.tipo='INVENTARIO' and b.quantidade_fisica is not null
          then b.quantidade_fisica-item.quantidade_sistema end,
        operador_nome=b.operador_nome, operador_matricula=b.operador_matricula, auditado_em=b.timestamp
  from public.auditoria_presenca_bips b
  where item.sessao_id=old.id and item.loja_id=old.loja_id and b.sessao_id=old.id
    and b.loja_id=old.loja_id and b.produto_id=item.produto_id
    and item.status_presenca <> 'CONFIRMADO';

  insert into public.auditorias_finalizadas (
    id,loja_id,setor,tipo,iniciada_por_nome,iniciada_por_matricula,finalizada_por_nome,
    finalizada_por_matricula,total_esperado,total_auditado,total_divergentes,iniciada_em,finalizada_em,
    data_auditoria,hora_auditoria,chave_auditoria,duracao_label,camera_scans_count,encerrada_por_tempo
  )
  select old.id,old.loja_id,old.setor,old.tipo,old.iniciada_por_nome,old.iniciada_por_matricula,
    'Encerramento automático',old.iniciada_por_matricula,count(*),
    count(*) filter(where status_presenca='CONFIRMADO'),count(*) filter(where status_presenca<>'CONFIRMADO'),
    old.timestamp,old.timestamp+18000000,old.data_auditoria,old.hora_auditoria,old.chave_auditoria,
    '5h',count(*) filter(where status_presenca='CONFIRMADO'),true
  from public.auditoria_produtos where sessao_id=old.id and loja_id=old.loja_id
  on conflict(id) do update set
    total_esperado=excluded.total_esperado,total_auditado=excluded.total_auditado,
    total_divergentes=excluded.total_divergentes,finalizada_em=excluded.finalizada_em,
    finalizada_por_nome=excluded.finalizada_por_nome,camera_scans_count=excluded.camera_scans_count,
    duracao_label=excluded.duracao_label,encerrada_por_tempo=true;
  return new;
end;
$function$
;
