import { useState, useEffect, useRef, useCallback } from 'react';
import { getDbClient } from '../services/db/client';
import { mapProductRow } from '../services/supabaseService';
import type { Product } from '../types';

export function useAuditPages(store: string, sector: string, query: string, fallback: Product[]) {
  const key = JSON.stringify([store, sector]);
  const [page,setPage] = useState({key:'',items:[] as Product[], more:true, busy:false,error:''});
  const active = useRef<AbortController | null>(null);
  const cursor = useRef('');
  const accumulated = useRef<Product[]>([]);
  const finished = useRef(false);
  const running = useRef(false);
  const cached = useRef(fallback);
  cached.current = fallback;
  const load = useCallback(async (all = false) => {
    const controller = active.current;
    if (!controller || controller.signal.aborted || running.current) return;
    if (finished.current) return accumulated.current;
    running.current = true;
    setPage(prev=>({...prev,busy:true,error:''}));
    try {
      do {
        const db = getDbClient();
        let batch: Product[];
        if (db && navigator.onLine) {
          let request=db.from('produtos').select('id,loja_id,nome,codigo_barras,codigo_barras_secundario,plu,codigo_fornecedor,setor,departamento,quantidade,is_encrypted,catalog_brand').eq('loja_id',store).ilike('setor',sector).order('id').limit(100);
          if(cursor.current) request=request.gt('id',cursor.current);
          const {data,error}=await request.abortSignal(controller.signal);
          if(error) throw error;
          batch=(data||[]).map(row=>mapProductRow(row,store));
        } else {
          batch=cached.current.filter(p=>p.loja_id===store && p.category?.toUpperCase()===sector.toUpperCase() && p.id>cursor.current).sort((a,b)=>a.id<b.id?-1:1).slice(0,100);
        }
        if(controller.signal.aborted) return;
        accumulated.current=accumulated.current.concat(batch);
        if(batch.length) cursor.current=batch[batch.length-1].id;
        finished.current=batch.length<100;
        setPage({key,items:accumulated.current,busy:true,more:!finished.current,error:''});
      } while(all && !finished.current);
      return accumulated.current;
    } catch {
      if(!controller.signal.aborted) setPage(prev=>({...prev,error:'Falha ao carregar produtos. Tente novamente.'}));
    } finally {
      if(!controller.signal.aborted){running.current=false;setPage(prev=>({...prev,busy:false}));}
    }
  },[key,store,sector]);
  useEffect(()=>{
    const controller=new AbortController();active.current=controller;cursor.current='';accumulated.current=[];finished.current=false;running.current=false;
    setPage({key,items:[],more:true,busy:false,error:''});
    if(store && sector) void load();
    return ()=>controller.abort();
  },[load,key,store,sector]);
  useEffect(()=>{
    if(!sector || !query.trim() || page.key!==key || page.busy || !page.more || page.error)return;
    const timer=setTimeout(()=>void load(),250);
    return ()=>clearTimeout(timer);
  },[sector,query,page,key,load]);
  return {...page,items:page.key===key?page.items:[],load};
}
