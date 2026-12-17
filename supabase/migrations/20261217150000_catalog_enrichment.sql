alter table public.produtos add column if not exists catalog_brand text, add column if not exists catalog_original text, add column if not exists catalog_source_code text, add column if not exists catalog_reviewed boolean not null default false;
create or replace function private.apply_catalog_metadata() returns trigger language plpgsql set search_path='' as $$
declare store text;
begin
 select store_id into store from private.stock_imports where id=old.import_id and applied_at is not null;
 if store is null or not(old.payload ? 'catalog_original') then return old; end if;
 update public.produtos set catalog_original=coalesce(catalog_original,old.payload->>'catalog_original'),
 catalog_source_code=coalesce(catalog_source_code,left(old.payload->>'catalog_source_code',12)),
 catalog_brand=coalesce(catalog_brand,old.payload->>'catalog_brand'),
 catalog_reviewed=catalog_reviewed or coalesce((old.payload->>'catalog_reviewed')::boolean,false),
 nome=case when nome=old.payload->>'prior_name' then old.payload->>'nome' else nome end,
 departamento=case when departamento is null or departamento='Outros' then old.payload->>'departamento' else departamento end
 where loja_id=store and ean_hash=old.ean_hash and (catalog_original is null or not catalog_reviewed);
 return old;
end $$;
revoke all on function private.apply_catalog_metadata() from public,anon,authenticated;
drop trigger if exists apply_catalog_metadata on private.stock_import_rows;
create trigger apply_catalog_metadata before delete on private.stock_import_rows for each row execute function private.apply_catalog_metadata();
