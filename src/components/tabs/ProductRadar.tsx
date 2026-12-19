import {useState,useEffect,useMemo} from 'react';
import {AlertTriangle, Barcode, Boxes, ChartNoAxesCombined, ChevronRight, ClipboardCheck, Crown, Package, Search, TrendingDown, TrendingUp, Upload, Clock, CircleHelp} from 'lucide-react';
import {AreaChart,Area,XAxis,YAxis,Tooltip,ResponsiveContainer,PieChart,Pie,Cell} from 'recharts';
import {useApp} from '../../context/AppContext';
import {getDbClient} from '../../services/db/client';
import {requestRadarAudit} from '../../services/radarAudit';
import type {Product} from '../../types';
type Stat={product_id:string;sold:number|null;coverage:number;frequency:number;zero10:number;zero7:number;prior:number;prior_coverage:number};
const groups=['Carro-chefe','Alto giro','Baixo giro','Sem saída','Em alerta','Outros'];
const colors=['#059669','#65a30d','#f59e0b','#e11d48','#ea580c','#94a3b8'];
const panel='rounded-2xl border border-slate-200 bg-white p-4 dark:bg-slate-900 dark:border-slate-700';
const control='rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/40';
const themes=[
 {icon:Crown,card:'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10',text:'text-emerald-700 dark:text-emerald-300',solid:'bg-emerald-600 text-white'},
 {icon:TrendingUp,card:'border-lime-500/40 bg-lime-50 dark:bg-lime-500/10',text:'text-lime-800 dark:text-lime-300',solid:'bg-lime-700 text-white'},
 {icon:TrendingDown,card:'border-amber-500/40 bg-amber-50 dark:bg-amber-500/10',text:'text-amber-800 dark:text-amber-300',solid:'bg-amber-700 text-white'},
 {icon:Clock,card:'border-rose-500/40 bg-rose-50 dark:bg-rose-500/10',text:'text-rose-700 dark:text-rose-300',solid:'bg-rose-600 text-white'},
 {icon:AlertTriangle,card:'border-orange-500/40 bg-orange-50 dark:bg-orange-500/10',text:'text-orange-800 dark:text-orange-300',solid:'bg-orange-700 text-white'},
 {icon:CircleHelp,card:'border-slate-200 bg-white dark:bg-slate-800 dark:border-slate-700',text:'text-slate-600 dark:text-slate-300',solid:'bg-slate-600 text-white'},
];
export function ProductRadar({products,store}:{products:Product[];store:string}){
 const {operator,setActiveTab,openScanner}=useApp();
 const [days,setDays]=useState(10),[refresh,reload]=useState(0),[data,setData]=useState<{items:Stat[];trend:{day:string;units:number}[]}>({items:[],trend:[]});
 const [status,setStatus]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [sector,setSector]=useState(''),[brand,setBrand]=useState(''),[term,search]=useState(''),[group,filter]=useState(''),[asc,sort]=useState(false),[limit,more]=useState(100);
 const [sheet,setSheet]=useState<string[][]>([]),[cols,map]=useState([0,1,2]);
 useEffect(()=>{let live=true;setData({items:[],trend:[]});setStatus('Carregando vendas…');const db=getDbClient();
 if(db&&store)void db.rpc('read_radar_sales',{p_store:store,p_days:days}).then(({data,error})=>{if(live){setStatus(error?'Falha ao consultar vendas.':!data?.items?.length?'Aguardando histórico de vendas.':'');if(!error)setData(data);}});
 return()=>{live=false};},[store,days,refresh,operator.code]);
 const stats=useMemo(()=>new Map(data.items.map(r=>[r.product_id,r])),[data]);
 const ranked=useMemo(()=>{
 const list=products.filter(p=>(!sector||p.category===sector)&&(!brand||p.brand===brand)).map(p=>({p,r:stats.get(p.id)})).sort((a,b)=>(b.r?.sold??-1)-(a.r?.sold??-1));
 const complete=list.filter(x=>x.r?.coverage===days && Number(x.r?.sold)>0);
 const threshold=complete[Math.max(0,Math.ceil(complete.length*.1)-1)]?.r?.sold??Infinity;
 return list.map(({p,r})=>({p,r,g:!r?5:p.stock>0&&r.zero10===10?3:p.stock>0&&r.zero7===7?4:r.coverage!==days||!r.sold?5:r.sold>=threshold?0:r.frequency>=Math.ceil(days/2)?1:2}));
 },[products,stats,sector,brand,days]);
 const counts=groups.map((_,i)=>ranked.filter(x=>x.g===i).length);
 const complete=ranked.filter(x=>x.r?.coverage===days);
 const comparable=complete.filter(x=>x.r?.prior_coverage===days);
 const delta=comparable.length?100*comparable.reduce((n,x)=>n+Number(Number(x.r?.sold)>0)-Number(Number(x.r?.prior)>0),0)/comparable.length:null;
 const declined=comparable.filter(x=>Number(x.r?.sold)<Number(x.r?.prior));
 const visible=ranked.filter(({p,g,r})=>(!group||groups[g]===group||(group==='Queda de vendas'&&r?.coverage===days&&r.prior_coverage===days&&Number(r.sold)<r.prior))&&[p.name,p.ean,p.reducedCode,p.supplierCode].some(x=>x?.toLowerCase().includes(term.toLowerCase())));
 if(asc)visible.sort((a,b)=>(a.r?.sold??Infinity)-(b.r?.sold??Infinity));
 async function importSales(){
 setBusy(true);setMessage('');
 try{const rows=[];const byCode=new Map(products.map(p=>[p.ean,p.id]));const seen=new Set<string>();
 for(const [i,row] of sheet.slice(1).entries()){if(!row.some(Boolean))continue;
 const [date,ean,qty]=cols.map(c=>String(row[c]??'').trim());const day=date.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,'$3-$2-$1');const id=byCode.get(ean);
 if(!id||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d+$/.test(qty)||seen.has(id+day))throw Error('Confira data, EAN, unidades e duplicidade na linha '+(i+2));
 seen.add(id+day);rows.push({id,day,units:Number(qty)});}
 const db=getDbClient();if(!db)throw Error('Conexão indisponível.');
 const {error}=await db.rpc('import_radar_sales',{p_store:store,p_rows:rows});if(error)throw Error(error.message);
 setSheet([]);setMessage(rows.length+' totais diários importados.');reload(v=>v+1);
 }catch(e){setMessage(e instanceof Error?e.message:'Falha na importação.');}finally{setBusy(false);}
 }
 function audit(p:Product,inventory:boolean){requestRadarAudit({product:p,inventory,actor:operator.code});setActiveTab('auditoria');}
 return (
 <section className="space-y-4 text-xs">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="font-black text-base text-slate-900 dark:text-white">Resumo do Desempenho</h3>
   <div className="flex flex-wrap items-center gap-2">
    {['adm','master','gerente','saas_admin'].includes(operator.role)&&
     <label className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 font-bold text-white cursor-pointer hover:bg-emerald-700 focus-within:ring-2 focus-within:ring-emerald-500">
      <Upload className="w-4 h-4"/> Importar vendas
      <input className="sr-only" type="file" accept=".xlsx,.xls,.csv" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;try{const X=await import('xlsx');const w=X.read(await f.arrayBuffer(),{type:'array',dateNF:'yyyy-mm-dd'});const rows=X.utils.sheet_to_json<string[]>(w.Sheets[w.SheetNames[0]],{header:1,raw:false,defval:''});if(rows.length<2)throw Error();setSheet(rows);setMessage('');}catch{setMessage('Planilha inválida.');}}}/>
     </label>}
    <select aria-label="Período de vendas" className={control} value={days} onChange={e=>setDays(+e.target.value)}>{[1,7,10,30].map(n=><option key={n} value={n}>{n===1?'Hoje':'Últimos '+n+' dias'}</option>)}</select>
   </div>
  </div>
  {sheet.length>0&&<div className={panel+' space-y-3'}>
   <p className="text-slate-600 dark:text-slate-300">Associe as colunas do total diário por produto. Registre zero para confirmar um dia sem vendas. Reimportar substitui o total do mesmo EAN e dia.</p>
   <div className="flex flex-wrap gap-3 items-end">
    {['Data','EAN','Unidades vendidas'].map((label,i)=><label className="flex flex-col gap-1 font-bold min-w-0" key={label}>{label}<select className={control} value={cols[i]} onChange={e=>map(cols.map((v,j)=>j===i?+e.target.value:v))}>{sheet[0].map((h,j)=><option key={j} value={j}>{h}</option>)}</select></label>)}
    <button className="rounded-xl bg-emerald-600 text-white px-3 py-2.5 font-bold disabled:opacity-50" disabled={busy} onClick={importSales}>Confirmar importação</button>
    <button className={control+' disabled:opacity-50'} disabled={busy} onClick={()=>setSheet([])}>Cancelar</button>
   </div>
  </div>}
  {(message||status)&&<p role="status" className="rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-600 dark:text-slate-300">{message||status}</p>}
  <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
   {groups.slice(0,4).map((label,i)=>{const theme=themes[i],Icon=theme.icon;return <button key={label} aria-pressed={group===label} className={'rounded-2xl border p-3.5 text-left shadow-sm transition-all hover:shadow-md '+theme.card+' '+theme.text+(group===label?' ring-2 ring-current':'')} onClick={()=>filter(group===label?'':label)}>
    <div className="flex items-center gap-2"><span className={'p-2 rounded-xl shrink-0 '+theme.solid}><Icon className="w-4 h-4"/></span><span className="font-black">{label}</span></div>
    <strong className="block mt-2 text-2xl font-black tabular-nums">{data.items.length?counts[i]:'—'}</strong>
    <span className="text-[10px] font-bold">{['Líderes em volume','Vendas frequentes','Poucos dias de venda','10 dias sem vendas'][i]}</span>
   </button>})}
   <div className={panel+' col-span-2 lg:col-span-1 shadow-sm'}>
    <div className="flex items-center gap-2"><span className="p-2 rounded-xl bg-emerald-600 text-white shrink-0"><ChartNoAxesCombined className="w-4 h-4"/></span><b>Taxa de giro geral</b></div>
    <strong className="block mt-2 text-2xl font-black text-emerald-600 dark:text-emerald-400">{complete.length?Math.round(complete.filter(x=>Number(x.r?.sold)>0).length*100/complete.length)+'%':'—'}</strong>
    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">Produtos com venda no período</span>
    {delta!==null && <small className="block mt-1 text-slate-500 dark:text-slate-400">{delta>0?'+':''}{delta.toFixed(1)} p.p. sobre o período anterior comparável</small>}
   </div>
  </div>
  <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr_1fr]">
   <div className={panel+' min-w-0'}><b>Evolução das vendas · setores autorizados</b>{data.trend.length?<ResponsiveContainer width="100%" height={150}><AreaChart data={data.trend}><XAxis dataKey="day" tickFormatter={v=>v.slice(5)}/><YAxis width={40}/><Tooltip/><Area dataKey="units" name="Unidades" stroke="#059669" fill="#a7f3d0"/></AreaChart></ResponsiveContainer>:<p className="py-10 text-slate-500 dark:text-slate-400">Sem vendas importadas no período.</p>}</div>
   <div className={panel+' min-w-0'}><b>Distribuição por desempenho</b><div className="flex flex-wrap items-center gap-2"><ResponsiveContainer width="45%" height={140}><PieChart><Pie data={groups.map((name,i)=>({name,value:counts[i]}))} dataKey="value" innerRadius="58%" outerRadius="90%">{colors.map(c=><Cell key={c} fill={c}/>)}</Pie></PieChart></ResponsiveContainer><ul className="space-y-1">{groups.map((s,i)=><li className="flex gap-1.5 items-center" key={s}><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{backgroundColor:colors[i]}}/>{s} · <b>{counts[i]}</b></li>)}</ul></div></div>
   <div className={panel+' space-y-2'}><b>Ações recomendadas</b>
    {[3,4,2,0].map(i=><button className={'flex items-center gap-2 w-full rounded-xl border px-2 py-2 text-left font-bold '+themes[i].card+' '+themes[i].text} key={i} onClick={()=>filter(groups[i])}><span className={'rounded-lg min-w-6 text-center px-1.5 py-1 '+themes[i].solid}>{counts[i]}</span><span className="flex-1">{['Manter abastecimento','', 'Revisar exposição','Auditar presença','Verificar baixo giro'][i]}</span><ChevronRight className="w-3.5 h-3.5 shrink-0"/></button>)}
    <button className="flex items-center gap-2 w-full rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-left font-bold" onClick={()=>filter('Queda de vendas')}><span className="rounded-lg bg-slate-600 text-white px-1.5 py-1 min-w-6 text-center">{declined.length}</span><span className="flex-1">Investigar queda de vendas</span><ChevronRight className="w-3.5 h-3.5 shrink-0"/></button>
   </div>
  </div>
  <div className="space-y-2">
   <div className="flex items-center gap-2">
    <h3 className="font-black text-base text-slate-900 dark:text-white">Produtos</h3>
    <span className="rounded-full px-2 py-0.5 bg-slate-100 dark:bg-slate-800 font-bold text-slate-500 dark:text-slate-300">{visible.length} {visible.length===1?'item':'itens'}</span>
   </div>
   <div className="flex flex-wrap gap-2">
    <div className="relative flex-1 min-w-[180px]"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400"/><input aria-label="Buscar produto" className={control+' w-full pl-9 font-normal'} placeholder="Buscar nome, EAN, código ou fornecedor" value={term} onChange={e=>search(e.target.value)}/></div>
    <button className={control+' inline-flex items-center gap-1.5'} onClick={()=>openScanner(search)}><Barcode className="w-4 h-4"/> Bipar</button>
   </div>
   <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
    {[[sector,setSector,'Todos os setores',products.map(p=>p.category)],[brand,setBrand,'Todas as marcas',products.map(p=>p.brand||'')],[group,filter,'Todos os status',[...groups,'Queda de vendas']]].map(([value,setter,label,options]:any)=><select aria-label={label} className={control+' min-w-0'} key={label} value={value} onChange={e=>setter(e.target.value)}><option value="">{label}</option>{Array.from(new Set<string>(options)).filter(Boolean).sort().map(v=><option key={v}>{v}</option>)}</select>)}
    <select aria-label="Ordenar vendas" className={control+' min-w-0'} value={asc?'asc':'desc'} onChange={e=>sort(e.target.value==='asc')}><option value="desc">Mais vendidos</option><option value="asc">Menos vendidos</option></select>
   </div>
  </div>
  <div className="space-y-2">
   {visible.slice(0,limit).map(({p,r,g})=>{const theme=themes[g],Icon=theme.icon;return (
    <article key={p.id} className={'rounded-2xl border p-3.5 space-y-3 shadow-sm '+theme.card}>
     <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex-1 min-w-[150px] space-y-1.5">
       <span className={'inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-wide '+theme.solid}><Icon className="w-3 h-3"/>{g===5&&r?.coverage!==days?'Histórico incompleto':groups[g]}</span>
       <h4 className="text-sm font-bold text-slate-900 dark:text-white break-words">{p.name}</h4>
       <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        {p.ean&&<span className="inline-flex items-center gap-1 font-mono"><Barcode className="w-3.5 h-3.5"/>{p.ean}</span>}
        {p.reducedCode&&<span className="font-mono">Cód. {p.reducedCode}</span>}
        {p.category&&<span className="font-bold">{p.category}</span>}
        {p.brand&&<span>{p.brand}</span>}
       </div>
      </div>
      <div className="flex gap-4 shrink-0">
       <div className="text-right"><span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Estoque</span><strong className="block text-xl font-black text-slate-900 dark:text-white tabular-nums">{p.stock} <span className="text-[10px]">un</span></strong></div>
       <div className="text-right"><span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Vendas · {days===1?'hoje':days+' dias'}</span><strong className={'block text-xl font-black tabular-nums '+theme.text}>{r?.sold??'—'} {r?.sold!=null&&<span className="text-[10px]">un</span>}</strong></div>
      </div>
     </div>
     <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 border-t border-slate-300/60 dark:border-slate-600/60">
      <button className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold" onClick={()=>audit(p,false)}><ClipboardCheck className="w-3.5 h-3.5"/> Presença</button>
      <button className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 dark:bg-slate-600 dark:hover:bg-slate-500 text-white text-[11px] font-bold" onClick={()=>audit(p,true)}><Boxes className="w-3.5 h-3.5"/> Inventário</button>
     </div>
    </article>
   )})}
   {!visible.length&&<div className={panel+' text-center py-8 text-slate-500 dark:text-slate-400'}><Package className="w-8 h-8 mx-auto mb-2 opacity-60"/>Nenhum produto encontrado.</div>}
   {visible.length>limit&&<button className={control+' w-full'} onClick={()=>more(limit+100)}>Carregar mais 100</button>}
  </div>
 </section>
 );
}
