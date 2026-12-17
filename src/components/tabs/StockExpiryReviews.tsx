import React,{useCallback,useEffect,useState} from 'react';
import {useApp} from '../../context/AppContext';
import {getDbClient} from '../../services/db/client';
import {mapProductRow} from '../../services/supabaseService';
import type {Product} from '../../types';

export function StockExpiryReviews() {
  const {operator,refreshAvarias,refreshProductsFromDatabase}=useApp();
  const [rows,setRows]=useState<Product[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const [edits,setEdits]=useState<Record<string,string>>({});
  const [recorded,setRecorded]=useState<Record<string,boolean>>({});
  const store=operator.loja_id||'';
  const manager=['gerente','saas_admin','adm','subgerente'].includes(operator.role);
  const load=useCallback(async()=>{
    const db=getDbClient(); if(!db||!store)return;
    setError('');
    const all:Product[]=[];
    for(let offset=0;;offset+=500){
      const {data,error}=await db.from('produtos').select('id,nome,codigo_barras,setor,quantidade,loja_id,expiry_review').eq('loja_id',store).not('expiry_review','is',null).order('id').range(offset,offset+499);
      if(error){setError(error.message);return;}
      all.push(...(data||[]).map(row=>mapProductRow(row,store)));
      if(!data||data.length<500)break;
    }
    setRows(all);
  },[store]);
  useEffect(()=>{setRows([]);setEdits({});setRecorded({});void load();},[load]);
  const approve=async(p:Product)=>{
    const r=p.expiryReview;const db=getDbClient();if(!r||!db||busy)return;
    const raw=edits[r.id]??String(r.covered);const covered=recorded[r.id]?r.expired:Number(raw);
    if(!/^\d+$/.test(raw)&&!recorded[r.id]||!Number.isInteger(covered)||covered<0||covered>r.expired){setError('Informe uma quantidade já baixada válida.');return;}
    if(!window.confirm('Confirma a conferência física, o registro da avaria e a autorização para descarte? Baixa adicional: '+(r.expired-covered)+' unidade(s).'))return;
    setBusy(r.id);setError('');
    try{
      const res=await db.rpc('approve_stock_expiry',{p_store:store,p_id:r.id,p_expected:p.stock,p_covered:covered,p_already_registered:!!recorded[r.id]});
      if(res.error)throw new Error(res.error.message);
      await Promise.all([load(),refreshAvarias(),refreshProductsFromDatabase()]);
    }catch(e){setError(e instanceof Error?e.message:'Falha na aprovação.');}
    finally{setBusy('');}
  };
  if(!rows.length&&!error)return null;
  return <section className="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 space-y-3">
    <div className="flex justify-between items-center"><h3 className="text-sm font-bold text-rose-600 dark:text-rose-300">Vencidos aguardando conciliação ({rows.length})</h3><button className="text-xs underline" onClick={()=>void load()}>Atualizar</button></div>
    {error&&<p className="text-xs text-rose-600">{error}</p>}
    {rows.map(p=>{const r=p.expiryReview;if(!r)return null;return <div key={r.id} className="p-3 border rounded-xl border-slate-200 dark:border-slate-700 space-y-2 text-xs">
      <p className="font-bold">{p.name} · {p.ean}</p>
      <p>Saldo contábil: {p.stock} · Vencidos: {r.expired} · Reserva estimada: {r.reserved} · Disponível estimado: {Math.max(0,p.stock-r.reserved)}</p>
      <p>{Object.entries(r.lots).map(([date,q])=>date+': '+q+' un').join(' · ')}</p>
      {manager?<><label className="flex gap-2 items-center"><input type="checkbox" checked={!!recorded[r.id]} onChange={e=>setRecorded(v=>({...v,[r.id]:e.target.checked}))}/> Avaria já registrada e totalmente baixada no sistema</label>
      <label className="flex gap-2 items-center">Quantidade já baixada <input type="number" min={0} max={r.expired} disabled={!!recorded[r.id]} value={recorded[r.id]?r.expired:edits[r.id]??r.covered} onChange={e=>setEdits(v=>({...v,[r.id]:e.target.value}))} className="w-20 border rounded p-1 dark:bg-slate-800"/></label>
      <button disabled={!!busy} onClick={()=>void approve(p)} className="px-3 py-2 rounded-xl text-white bg-rose-600 disabled:opacity-50 font-bold">Aprovar descarte e baixa restante</button></>:<p>Aguardando conferência da gerência.</p>}
    </div>})}
  </section>;
}
