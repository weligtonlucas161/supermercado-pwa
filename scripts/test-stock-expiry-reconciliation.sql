begin;
do $test$
declare s text; a uuid; prod text:=gen_random_uuid()::text; b uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); h text:='h1:'||repeat('a',64); r jsonb; v jsonb; rid uuid;
begin
 select loja_id,auth_user_id into s,a from public.usuarios where ativo and auth_user_id is not null and loja_id is not null and lower(btrim(cargo)) in ('gerente geral','gerente geral de loja','gerente de loja','gerente','sub-gerente de loja','subgerente de loja','sub-gerente','subgerente') limit 1;
 if s is null then raise exception 'No manager test context'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 insert into public.produtos(id,loja_id,nome,codigo_barras,setor,quantidade,ean_hash) values(prod,s,'Test rollback','test barcode','BAZAR',100,h);
 insert into public.validity_audit_counts(store_id,product_id,expires_on,quantity) values(s,prod,current_date-3,12);
 perform public.stock_import('begin',s,b,jsonb_build_object('filename','Test rollback','sector','BAZAR','complete',false,'mode','update','count',1));
 perform public.stock_import('stage',s,b,jsonb_build_array(jsonb_build_object('ean_hash',h,'quantity',96,'nome','test','codigo_barras','test','setor','BAZAR','ciphertext','test','iv','test')));
 r:=public.stock_import('preview',s,b); if (r->>'out')::int<>1 then raise exception 'preview wrong %',r;end if;
 perform public.stock_import('apply',s,b);
 select expiry_review into v from public.produtos where id=prod;
 if (v->>'reserved')::int<>8 then raise exception 'reservation wrong %',v;end if;
 rid:=(v->>'id')::uuid;
 perform public.stock_import('begin',s,b2,jsonb_build_object('filename','Test rollback','sector','BAZAR','complete',false,'mode','update','count',1));
 perform public.stock_import('stage',s,b2,jsonb_build_array(jsonb_build_object('ean_hash',h,'quantity',96,'nome','test','codigo_barras','test','setor','BAZAR','ciphertext','test','iv','test')));
 perform public.stock_import('preview',s,b2);perform public.stock_import('apply',s,b2);
 select expiry_review into v from public.produtos where id=prod;
 if (v->>'reserved')::int<>8 or (v->>'id')::uuid<>rid then raise exception 'repeat wrong %',v;end if;
 perform public.approve_stock_expiry(s,rid,96,4,false);
 if (select quantidade from public.produtos where id=prod)<>88 then raise exception 'approved stock wrong';end if;
 perform public.approve_stock_expiry(s,rid,96,4,false);
 if (select quantidade from public.produtos where id=prod)<>88 then raise exception 'duplicate deduction';end if;
 if (select count(*) from public.avarias_estoque where id=rid::text)<>1 then raise exception 'duplicate damages';end if;
 if exists(select 1 from public.validity_audit_counts where store_id=s and product_id=prod) then raise exception 'expiry not cleared';end if;
end $test$;
rollback;
