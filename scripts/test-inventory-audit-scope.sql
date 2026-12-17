-- Transactional smoke test; all temporary rows are rolled back.
begin;
do $test$
declare
 p record;
 excluded_id text;
 session_key text := 'inventory-scope-test-' || gen_random_uuid()::text;
 report_count int;
begin
 select id, loja_id, setor, quantidade into p from public.produtos x
 where setor is not null and exists (select 1 from public.produtos y where y.loja_id=x.loja_id and upper(btrim(y.setor))=upper(btrim(x.setor)) and y.id<>x.id) limit 1;
 if p.id is null then raise exception 'No catalog sample'; end if;
 select id into excluded_id from public.produtos where loja_id=p.loja_id and upper(btrim(setor))=upper(btrim(p.setor)) and id<>p.id limit 1;
 insert into public.auditoria_presenca_sessoes(id,loja_id,setor,tipo,iniciada_por_nome,iniciada_por_matricula,produto_ids,chave_auditoria,timestamp)
 values(session_key,p.loja_id,p.setor,'INVENTARIO','TESTE ROLLBACK','TESTE',array[p.id],session_key,(extract(epoch from now())*1000)::bigint-18000001);
 begin
  insert into public.auditoria_presenca_sessoes(id,loja_id,setor,tipo,iniciada_por_nome,iniciada_por_matricula,produto_ids,chave_auditoria)
  values(session_key||'-invalid',p.loja_id,p.setor,'INVENTARIO','TESTE','TESTE',array[]::text[],session_key||'-invalid');
  raise exception 'Empty scope incorrectly allowed';
 exception when check_violation then null; end;
 begin
  update public.auditoria_presenca_sessoes set produto_ids=array[excluded_id] where id=session_key;
  raise exception 'Scope modification incorrectly allowed';
 exception when check_violation then null; end;
 begin
  insert into public.auditoria_presenca_bips(id,sessao_id,loja_id,produto_id,codigo_barras,produto_nome,setor,operador_matricula,operador_nome,quantidade_fisica)
  values(session_key||'-excluded',session_key,p.loja_id,excluded_id,'123','TESTE',p.setor,'TESTE','TESTE',7);
  raise exception 'Out-of-scope scan incorrectly allowed';
 exception when check_violation then null; end;
 insert into public.auditoria_presenca_bips(id,sessao_id,loja_id,produto_id,codigo_barras,produto_nome,setor,operador_matricula,operador_nome,quantidade_fisica)
 values(session_key||'-valid',session_key,p.loja_id,p.id,'123','TESTE',p.setor,'TESTE','TESTE',7);
 update public.auditoria_presenca_sessoes set status='CONCLUIDA' where id=session_key;
 select count(*) into report_count from public.auditoria_produtos where sessao_id=session_key;
 if report_count <> 1 or not exists (select 1 from public.auditoria_produtos where sessao_id=session_key and produto_id=p.id
   and status_presenca='CONFIRMADO' and quantidade_fisica=7 and divergencia=7-coalesce(p.quantidade,0)) then
   raise exception 'Inventory scope or count mismatch: %',report_count;
 end if;
 if not exists(select 1 from public.auditorias_finalizadas where id=session_key and total_esperado=1 and total_auditado=1) then raise exception 'Report total incorrect'; end if;
end;
$test$;
rollback;
