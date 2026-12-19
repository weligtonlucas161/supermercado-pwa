alter table public.lojas alter column limite_usuarios set default 50;
update public.lojas set limite_usuarios=50 where limite_usuarios<50;
create function private.enforce_operator_capacity() returns trigger language plpgsql security definer set search_path='' as $$
declare capacity integer;
begin
 if not new.ativo or lower(trim(new.cargo))<>'operador' or new.loja_id is null then return new; end if;
 if tg_op='UPDATE' then
 if old.ativo and lower(trim(old.cargo))='operador' and old.loja_id=new.loja_id then return new; end if;
 end if;
 select limite_usuarios into capacity from public.lojas where id=new.loja_id for update;
 if (select count(*) from public.usuarios where loja_id=new.loja_id and ativo and lower(trim(cargo))='operador' and id<>new.id)>=capacity then raise exception 'Limite de operadores ativos atingido. Solicite ampliação ao administrador SaaS.';end if;
 return new;
end $$;
create trigger enforce_operator_capacity before insert or update of loja_id,ativo,cargo on public.usuarios for each row execute function private.enforce_operator_capacity();
create function private.guard_capacity_change() returns trigger language plpgsql set search_path='' as $$
begin
 if new.limite_usuarios is distinct from old.limite_usuarios and current_user in ('authenticated','anon') and not private.is_saas_admin() then raise exception 'Somente o administrador SaaS pode alterar a cota.';end if;
 return new;
end $$;
create trigger guard_capacity_change before update of limite_usuarios on public.lojas for each row execute function private.guard_capacity_change();
