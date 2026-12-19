import {useState,useEffect,useMemo} from 'react';
import {AreaChart,Area,XAxis,YAxis,Tooltip,ResponsiveContainer,PieChart,Pie,Cell} from 'recharts';
import {useApp} from '../../context/AppContext';
import {getDbClient} from '../../services/db/client';
import {requestRadarAudit} from '../../services/radarAudit';
import type {Product} from '../../types';
type Stat={product_id:string;sold:number|null;coverage:number;frequency:number;zero10:number;zero7:number;prior:number;prior_coverage:number};
const groups=['Carro-chefe','Alto giro','Baixo giro','Sem saída','Em alerta','Outros'];
const colors=['#059669','#65a30d','#f59e0b','#e11d48','#ea580c','#94a3b8'];
const panel='rounded-2xl border border-slate-200 bg-white p-4 dark:bg-slate-900 dark:border-slate-700';
const control='rounded-xl border border-slate-300 px-3 py-2 text-xs dark:bg-slate-800';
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
 return <section className="space-y-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-black text-base">Resumo do Desempenho</h3><div className="flex gap-2">
 {['adm','master','gerente','saas_admin'].includes(operator.role)&&<label className={control+' cursor-pointer text-emerald-700'}>Importar vendas<input className="sr-only" type="file" accept=".xlsx,.xls,.csv" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;try{const X=await import('xlsx');const w=X.read(await f.arrayBuffer(),{type:'array',dateNF:'yyyy-mm-dd'});const rows=X.utils.sheet_to_json<string[]>(w.Sheets[w.SheetNames[0]],{header:1,raw:false,defval:''});if(rows.length<2)throw Error();setSheet(rows);setMessage('');}catch{setMessage('Planilha inválida.');}}}/></label>}
 <select className={control} value={days} onChange={e=>setDays(+e.target.value)}>{[1,7,10,30].map(n=><option key={n} value={n}>{n===1?'Hoje':'Últimos '+n+' dias'}</option>)}</select></div></div>
 {sheet.length>0&&<div className={panel}><p>Associe as colunas do total diário por produto. Registre zero para confirmar um dia sem vendas. Reimportar substitui o total do mesmo EAN e dia.</p><div className="flex flex-wrap gap-3 mt-2">{['Data','EAN','Unidades vendidas'].map((label,i)=><label key={label}>{label} <select className={control} value={cols[i]} onChange={e=>map(cols.map((v,j)=>j===i?+e.target.value:v))}>{sheet[0].map((h,j)=><option key={j} value={j}>{h}</option>)}</select></label>)}<button disabled={busy} onClick={importSales}>Confirmar importação</button><button disabled={busy} onClick={()=>setSheet([])}>Cancelar</button></div></div>}
 {(message||status)&&<p role="status">{message||status}</p>}
 <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{groups.slice(0,4).map((label,i)=><button key={label} className="rounded-2xl border p-4 text-left" style={{background:colors[i]+'12',borderColor:colors[i]+'50'}} onClick={()=>filter(group===label?'':label)}>{label}<strong className="block text-2xl">{data.items.length?counts[i]:'—'}</strong>{['Líderes em volume','Vendas frequentes','Poucos dias de venda','10 dias sem vendas'][i]}</button>)}<div className={panel}>Taxa de giro geral<strong className="block text-2xl text-emerald-600">{complete.length?Math.round(complete.filter(x=>Number(x.r?.sold)>0).length*100/complete.length)+'%':'—'}</strong>Produtos com venda no período{delta!==null && <small className="block">{delta>0?'+':''}{delta.toFixed(1)} p.p. sobre o período anterior comparável</small>}</div></div>
 <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr_1fr]"><div className={panel}><b>Evolução das vendas · setores autorizados</b>{data.trend.length?<ResponsiveContainer width="100%" height={150}><AreaChart data={data.trend}><XAxis dataKey="day" tickFormatter={v=>v.slice(5)}/><YAxis width={40}/><Tooltip/><Area dataKey="units" name="Unidades" stroke="#059669" fill="#a7f3d0"/></AreaChart></ResponsiveContainer>:<p className="py-10">Sem vendas importadas no período.</p>}</div>
 <div className={panel}><b>Distribuição por desempenho</b><div className="flex items-center"><ResponsiveContainer width="48%" height={140}><PieChart><Pie data={groups.map((name,i)=>({name,value:counts[i]}))} dataKey="value" innerRadius="58%" outerRadius="90%">{colors.map(c=><Cell key={c} fill={c}/>)}</Pie></PieChart></ResponsiveContainer><ul>{groups.map((s,i)=><li key={s}><span style={{color:colors[i]}}>●</span> {s} · {counts[i]}</li>)}</ul></div></div>
 <div className={panel}><b>Ações recomendadas</b>{[3,4,2,0].map(i=><button className="block w-full border-b py-2 text-left" key={i} onClick={()=>filter(groups[i])}>{counts[i]} · {['Manter abastecimento','', 'Revisar exposição','Auditar presença','Verificar baixo giro'][i]} ›</button>)}<button className="block w-full py-2 text-left" onClick={()=>filter('Queda de vendas')}>{declined.length} · Investigar queda de vendas ›</button></div></div>
 <div className="flex flex-wrap gap-2"><input className={control+' flex-1'} placeholder="Buscar nome, EAN, código ou fornecedor" value={term} onChange={e=>search(e.target.value)}/>{[[sector,setSector,'Todos os setores',products.map(p=>p.category)],[brand,setBrand,'Todas as marcas',products.map(p=>p.brand||'')],[group,filter,'Todos os status',[...groups,'Queda de vendas']]].map(([value,setter,label,options]:any)=><select className={control} key={label} value={value} onChange={e=>setter(e.target.value)}><option value="">{label}</option>{Array.from(new Set<string>(options)).filter(Boolean).sort().map(v=><option key={v}>{v}</option>)}</select>)}<button className={control} onClick={()=>openScanner(search)}>Bipar</button></div>
 <div className={panel+' overflow-x-auto'}><table className="w-full text-left"><thead><tr>{['Produto','Setor','Estoque'].map(s=><th key={s}>{s}</th>)}<th><button onClick={()=>sort(!asc)}>Vendas {asc?'↑':'↓'}</button></th><th>Status</th><th>Ação</th></tr></thead><tbody>{visible.slice(0,limit).map(({p,r,g})=><tr key={p.id} className="border-t"><td className="py-2 font-bold">{p.name}<small className="block font-normal">{p.ean}</small></td><td>{p.category}</td><td>{p.stock} un</td><td>{r?.sold??'—'}</td><td style={{color:colors[g]}}>{g===5&&r?.coverage!==days?'Histórico incompleto':groups[g]}</td><td><button onClick={()=>audit(p,false)}>Presença</button> · <button onClick={()=>audit(p,true)}>Inventário</button></td></tr>)}</tbody></table>{visible.length>limit&&<button onClick={()=>more(limit+100)}>Carregar mais 100</button>}</div></section>
}
