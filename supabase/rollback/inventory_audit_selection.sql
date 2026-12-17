-- Preserve existing selected inventory sessions and reports.
DO $$ begin if exists (select 1 from public.auditoria_presenca_sessoes where status='ATIVA' and tipo='INVENTARIO' and produto_ids is not null) then raise exception 'Scoped inventories still active'; end if; end; $$;
CREATE OR REPLACE FUNCTION private.validate_presence_audit_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    if new.produto_ids is distinct from old.produto_ids
       or (old.produto_ids is not null and (new.loja_id is distinct from old.loja_id
           or new.setor is distinct from old.setor or new.tipo is distinct from old.tipo)) then
      raise exception 'O escopo da auditoria não pode ser alterado' using errcode='23514';
    end if;
    return new;
  end if;
  if new.produto_ids is null then return new; end if;
  if new.tipo is distinct from 'PRESENCA' or cardinality(new.produto_ids) = 0
    or cardinality(new.produto_ids) <> (
      select count(*) from public.produtos p
      where p.id = any(new.produto_ids) and p.loja_id = new.loja_id
        and upper(btrim(p.setor)) = upper(btrim(new.setor))
    ) then
    raise exception 'Seleção de produtos inválida para a loja ou setor' using errcode='23514';
  end if;
  return new;
end;
$function$
;

