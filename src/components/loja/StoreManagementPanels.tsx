import React from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDownUp, BarChart3, Bell, Boxes, CalendarDays, ChevronRight, ClipboardCheck, Clock, Package, ShoppingCart, TrendingUp, Users, UserRoundCheck, UserRoundX, ShieldCheck, Building2, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { StoreEmployee, TabId } from '../../types';

export type SectorStats = {sector:string;products:number;units:number;zero_stock:number;low_stock:number;expired_units:number;expiring_units:number;pending_reviews:number;damage_units:number};
export type Sales = {items:{product_id:string;sold:number|null;coverage:number;frequency:number;zero10:number}[];trend:{day:string;units:number}[]};
export const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900';
export const num = (n:number) => Number(n).toLocaleString('pt-BR');
export function PanelTitle({icon:Icon,title,subtitle}:{icon:LucideIcon;title:string;subtitle?:string}) {
  return <div className="flex items-center gap-2.5 mb-3"><span className="shrink-0 rounded-full bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300"><Icon className="h-5 w-5" aria-hidden="true"/></span><div className="min-w-0"><h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white">{title}</h3>{subtitle&&<p className="text-xs text-slate-500">{subtitle}</p>}</div></div>;
}
const tones = {
 green:'from-white to-emerald-50 border-emerald-200 text-emerald-600 dark:from-slate-900 dark:to-emerald-950',
 orange:'from-white to-orange-50 border-orange-200 text-orange-600 dark:from-slate-900 dark:to-orange-950',
 red:'from-white to-rose-50 border-rose-200 text-rose-600 dark:from-slate-900 dark:to-rose-950',
 purple:'from-white to-violet-50 border-violet-200 text-violet-600 dark:from-slate-900 dark:to-violet-950',
 blue:'from-white to-sky-50 border-sky-200 text-sky-600 dark:from-slate-900 dark:to-sky-950',
};
export function Metric({icon:Icon,label,value,detail,tone='green'}:{icon:LucideIcon;label:string;value:string;detail?:string;tone?:keyof typeof tones}) {
 return <article className={'min-w-0 rounded-2xl border bg-gradient-to-br p-3 shadow-sm '+tones[tone]}><div className="flex items-start gap-2"><span className="rounded-full bg-current/10 p-2 shrink-0"><Icon className="w-5 h-5" aria-hidden="true"/></span><div className="min-w-0"><p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</p><strong className="block text-xl sm:text-2xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white break-words">{value}</strong></div></div>{detail&&<p className="mt-1 text-[11px] font-semibold text-slate-500">{detail}</p>}</article>;
}
export function Unavailable({children}:{children:React.ReactNode}) {return <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 p-4 text-center text-xs text-slate-500 flex min-h-24 items-center justify-center">{children}</div>;}
const palette=['#059669','#84cc16','#fbbf24','#f43f5e','#38bdf8','#a78bfa','#94a3b8'];
export function Donut({data,caption}:{data:{name:string;value:number;color?:string}[];caption:string}) {
 const total=data.reduce((s,x)=>s+x.value,0);let offset=0;
 const gradient= data.map((x,i)=>{const start=offset;offset+=total?x.value/total*100:0;return (x.color||palette[i%palette.length])+' '+start+'% '+offset+'%';}).join(', ');
 return total===0?<Unavailable>Nenhum dado disponível.</Unavailable>:<div className="flex flex-wrap items-center justify-center gap-4 py-1"><div className="w-32 h-32 sm:w-36 sm:h-36 shrink-0 rounded-full grid place-items-center" role="img" aria-label={num(total)+' '+caption} style={{background:'conic-gradient('+gradient+')'}}><div className="w-[63%] h-[63%] rounded-full bg-white dark:bg-slate-900 grid place-content-center text-center"><strong className="text-xl font-black tabular-nums">{num(total)}</strong><span className="text-[10px] text-slate-500">{caption}</span></div></div><ul className="flex-1 min-w-32 space-y-1.5 text-xs">{data.map((x,i)=><li key={x.name} className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 min-w-0"><i className="w-3 h-3 rounded-sm shrink-0" style={{background:x.color||palette[i%palette.length]}}/>{x.name}</span><strong className="tabular-nums whitespace-nowrap">{num(x.value)} <span className="font-normal text-slate-500">({(100*x.value/total).toLocaleString('pt-BR',{maximumFractionDigits:1})}%)</span></strong></li>)}</ul></div>;
}
export function StoreOverview({rows,state,sales,salesState,refresh,navigate}:{rows:SectorStats[];state:string;sales:Sales;salesState:string;refresh:()=>void;navigate:(tab:TabId)=>void}) {
 const ready=state==='ready';
 const sum=(key:Exclude<keyof SectorStats,'sector'>)=>rows.reduce((s,x)=>s+Number(x[key]||0),0);
 const val=(n:number)=>ready?num(n):'—';
 const complete=sales.items.filter(x=>Number(x.coverage)===10);
 const positive=complete.filter(x=>Number(x.sold)>0).sort((a,b)=>Number(b.sold)-Number(a.sold));
 const threshold=Number(positive[Math.max(0,Math.ceil(positive.length*.1)-1)]?.sold??Infinity);
 const leaders=positive.filter(x=>Number(x.sold)>=threshold).length;
 const high=positive.filter(x=>Number(x.sold)<threshold&&Number(x.frequency)>=5).length;
 const low=positive.length-leaders-high;
 const noSales=complete.length-positive.length;
 const salesAvailable=salesState==='ready'&&sales.trend.length>0;
 const giro=complete.length?Math.round(positive.length*100/complete.length):null;
 const alerts=[
 {icon:AlertTriangle,label:'Produtos zerados · verificar reposição',count:sum('zero_stock'),tab:'estoque',color:'text-rose-600'},
 {icon:Clock,label:'Unidades vencem em até 7 dias',count:sum('expiring_units'),tab:'validade',color:'text-orange-600'},
 {icon:Package,label:'Produtos com estoque de 1–10 un.',count:sum('low_stock'),tab:'estoque',color:'text-amber-600'},
 {icon:CalendarDays,label:'Unidades vencidas',count:sum('expired_units'),tab:'validade',color:'text-violet-600'},
 {icon:ClipboardCheck,label:'Produtos com descarte pendente',count:sum('pending_reviews'),tab:'estoque',color:'text-sky-600'},
 ] as const;
 return <div className="space-y-3.5">
  <div className="flex items-center justify-between gap-2"><span className="text-xs text-slate-500">Estoque atual · vendas importadas em 10 dias · avarias em 30 dias</span><button type="button" disabled={state==='loading'||salesState==='loading'} onClick={refresh} className="shrink-0 text-xs font-bold text-emerald-700 disabled:opacity-50">Atualizar indicadores</button></div>
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
   <Metric icon={ShoppingCart} label="Vendas (10 dias)" value={salesAvailable?num(sales.trend.reduce((s,x)=>s+Number(x.units),0)):'—'} detail="Unidades importadas"/>
   <Metric icon={ArrowDownUp} label="Taxa de giro" value={giro===null?'—':giro+'%'} detail="Com venda · histórico completo"/>
   <Metric icon={AlertTriangle} label="Rupturas" value={val(sum('zero_stock'))} detail="Itens zerados" tone="orange"/>
   <Metric icon={Package} label="Avarias" value={val(sum('damage_units'))} detail="Unidades · últimos 30 dias" tone="red"/>
   <Metric icon={CalendarDays} label="Vencem em 7 dias" value={val(sum('expiring_units'))} detail="Unidades conferidas" tone="purple"/>
   <Metric icon={Boxes} label="Estoque total" value={val(sum('units'))} detail={ready?num(sum('products'))+' produtos':'Unidades'} tone="blue"/>
  </div>
  <div className="grid gap-3 lg:grid-cols-[1.25fr_1fr]">
   <section className={panel}><PanelTitle icon={BarChart3} title="Evolução das vendas" subtitle="Últimos 10 dias · unidades importadas"/>
     {salesAvailable?<div className="h-44 min-w-0"><ResponsiveContainer width="100%" height="100%"><AreaChart data={sales.trend} margin={{top:8,right:8,left:-10,bottom:0}}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dbe4e9"/><XAxis dataKey="day" tickFormatter={v=>v.slice(8,10)+'/'+v.slice(5,7)} tick={{fontSize:10}}/><YAxis tick={{fontSize:10}}/><Tooltip formatter={v=>[num(Number(v)),'Unidades']}/><Area type="linear" dataKey="units" stroke="#059669" strokeWidth={2.5} fill="#a7f3d0" dot={{r:3,fill:'#059669',stroke:'#fff'}} isAnimationActive={false}/></AreaChart></ResponsiveContainer></div>:<Unavailable>{salesState==='loading'?'Carregando vendas…':salesState==='error'?'Não foi possível consultar vendas.':'Aguardando importação de vendas.'}</Unavailable>}
   </section>
   <section className={panel}><PanelTitle icon={Clock} title="Giro dos produtos" subtitle="Classificação dos produtos com vendas importadas"/>{salesAvailable?<Donut caption="produtos" data={[{name:'Carro-chefe',value:leaders},{name:'Alto giro',value:high},{name:'Baixo giro',value:low},{name:'Sem vendas (10 dias)',value:noSales},{name:'Histórico incompleto',value:sales.items.length-complete.length,color:'#94a3b8'}]}/>:<Unavailable>Histórico de vendas indisponível.</Unavailable>}</section>
  </div>
  <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr]">
   <section className={panel}><PanelTitle icon={ClipboardCheck} title="Desempenho por setor" subtitle="Disponibilidade, validade e perdas"/>
    {!ready?<Unavailable>{state==='loading'?'Carregando indicadores…':'Não foi possível consultar os indicadores.'}</Unavailable>:!rows.length?<Unavailable>Nenhum setor com dados.</Unavailable>:<div className="overflow-x-auto"><table className="w-full text-xs text-left whitespace-nowrap"><thead className="bg-slate-100 text-slate-600"><tr>{['Setor','Produtos','Estoque','Ruptura','1–10 un.','Vencidos','7 dias','Descarte','Avarias'].map(t=><th key={t} className="px-2 py-2 font-semibold">{t}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.sector} className="border-b border-slate-100 last:border-0"><th className="px-2 py-2.5 font-bold">{row.sector}</th>{(['products','units','zero_stock','low_stock','expired_units','expiring_units','pending_reviews','damage_units'] as const).map(k=><td key={k} className={'px-2 py-2 text-right tabular-nums '+(['zero_stock','expired_units','pending_reviews'].includes(k)&&Number(row[k])>0?'font-bold text-rose-600':'')}>{num(row[k])}</td>)}</tr>)}</tbody></table></div>}
   </section>
   <section className={panel}><PanelTitle icon={Bell} title="Alertas prioritários" subtitle={ready?alerts.filter(a=>a.count>0).length+' tipos de alerta com ocorrências':undefined}/><div className="divide-y divide-slate-100">{alerts.map(({icon:Icon,label,count,tab,color})=><button key={label} type="button" onClick={()=>navigate(tab)} className="w-full flex items-center gap-2 text-left py-2.5 text-xs hover:bg-slate-50"><Icon className={'w-5 h-5 shrink-0 '+color}/><span className="flex-1 font-semibold">{label}</span><b className={'rounded-full bg-slate-100 px-2 py-1 '+color}>{val(count)}</b><ChevronRight className="h-4 w-4 text-slate-400"/></button>)}</div></section>
  </div>
  <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 flex flex-wrap items-center gap-3 dark:bg-emerald-950/40"><div className="flex items-center gap-2 min-w-36"><span className="rounded-full bg-emerald-600 p-2.5 text-white"><Zap className="w-5 h-5"/></span><div><h3 className="font-extrabold text-sm">Ações recomendadas</h3><p className="text-xs text-slate-500">Priorize a operação</p></div></div>{([{label:'Revisar rupturas',tab:'estoque',icon:Boxes},{label:'Ver inteligência de produtos',tab:'estoque',icon:TrendingUp},{label:'Auditar validade',tab:'auditoria',icon:ClipboardCheck},{label:'Analisar perdas',tab:'estoque',icon:Package}] as const).map(({label,tab,icon:Icon})=><button key={label} onClick={()=>navigate(tab)} className="flex-1 min-w-32 flex items-center gap-2 rounded-xl border border-emerald-200 bg-white dark:bg-slate-900 p-3 text-xs font-bold text-left shadow-sm hover:border-emerald-500"><Icon className="w-5 h-5 text-emerald-600 shrink-0"/><span className="flex-1">{label}</span><ChevronRight className="w-4 h-4"/></button>)}</section>
 </div>;
}
export function PeopleMetrics({employees,limit,operators}:{employees:StoreEmployee[];limit:number;operators:number}){
 const active=employees.filter(e=>e.ativo), groups=new Map<string,number>();
 active.forEach(e=>{const sector=e.setor_restrito?.trim()||'Não informado';const name=sector==='TODOS'?'Acesso geral':sector;groups.set(name,(groups.get(name)||0)+1);});
 return <div className="space-y-3"><div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2">
 <Metric icon={UserRoundCheck} label="Funcionários ativos" value={num(active.length)}/><Metric icon={UserRoundX} label="Funcionários inativos" value={num(employees.length-active.length)} tone="red"/><Metric icon={Users} label="Total de colaboradores" value={num(employees.length)} tone="blue"/><Metric icon={Building2} label="Limite de operadores" value={num(limit)} detail={operators+' / '+limit+' ativos'}/><Metric icon={ShieldCheck} label="Taxa de produtividade" value="—" detail="Sem dados de produtividade" tone="purple"/>
 </div><div className="grid gap-3 md:grid-cols-3"><section className={panel}><PanelTitle icon={BarChart3} title="Distribuição por setor" subtitle="Colaboradores ativos"/><Donut caption="ativos" data={[...groups.entries()].map(([name,value])=>({name,value}))}/></section><section className={panel}><PanelTitle icon={TrendingUp} title="Produtividade da equipe"/><Unavailable>Indicador ainda não disponível.</Unavailable></section><section className={panel}><PanelTitle icon={ClipboardCheck} title="Status de tarefas da equipe"/><Unavailable>Gestão de tarefas ainda não disponível.</Unavailable></section></div></div>
}
