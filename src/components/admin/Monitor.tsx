import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  Store as Shop,
  Users,
  ChartColumn,
  ChartNoAxesCombined,
  Server,
  Shield,
  ScrollText,
  Settings,
  RefreshCw,
} from 'lucide-react';
import { getDbClient } from '../../services/db/client';
import type { Store } from '../../types';

const sections = {
  home: ['Visão geral', LayoutDashboard],
  lojas: ['Lojas', Shop],
  gerentes: ['Usuários', Users],
  general: ['Telemetria geral', ChartColumn],
  unit: ['Telemetria por loja', ChartNoAxesCombined],
  infra: ['Infraestrutura', Server],
  security: ['Segurança', Shield],
  logs: ['Logs', ScrollText],
  settings: ['Configurações', Settings],
} as const;
export type Section = keyof typeof sections;
const panel =
  'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900';
const field =
  'min-w-0 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-sm';
const action =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50';
export function Menu({ current, change }: { current: Section; change: (s: Section) => void }) {
  const keys = Object.keys(sections) as Section[];
  return (
    <nav aria-label="Administração" className={panel + ' lg:sticky lg:top-24'}>
      <select
        aria-label="Seção"
        className={field + ' lg:hidden'}
        value={current}
        onChange={(e) => change(e.target.value as Section)}
      >
        {keys.map((k) => (
          <option key={k} value={k}>
            {sections[k][0]}
          </option>
        ))}
      </select>
      <div className="hidden lg:grid gap-1">
        {keys.map((k) => {
          const [title, Icon] = sections[k];
          return (
            <button
              key={k}
              aria-current={current === k ? 'page' : undefined}
              className={
                'flex items-center gap-2 rounded-xl p-3 text-left text-xs font-bold ' +
                (current === k ? 'bg-rose-600 text-white' : 'hover:bg-rose-500/10')
              }
              onClick={() => change(k)}
            >
              <Icon size={16} />
              {title}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
type Stat = { metric: string; n: number; ms: number; bad: number; recent: boolean };
type Group = {
  code: number;
  sector: string;
  job: string;
  screen: string;
  device: string;
  h: number;
  views: number;
  latency: number;
  duration: number;
};
type Report = {
  comparable: boolean;
  stats: Stat[];
  series: { t: string; n: number }[];
  groups: Group[];
  jobs: string[];
  sectors: string[];
  users: number;
  products: number;
  stores: number;
  enabled: number;
  capacity: number;
  near: number;
  active: number;
  live: number;
  online: number;
  imports: number;
  completed: number;
  bytes: number;
  yesterday: number;
  connections: number;
  storage: number;
  logs: { ts: string; shop: string; metric: string; n: number; bad: number; screen: string }[];
};
type Values = Record<string, string | number | undefined | null>;
const fmt = (n?: number | null) =>
  n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const date = (t: string) =>
  new Date(t).toLocaleString('pt-BR', {
    timeZone: 'America/Recife',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
function Cards({ values }: { values: Values }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      {Object.entries(values).map(([k, v]) => (
        <div className={panel + ' break-words'} key={k}>
          <div className="text-xs font-semibold opacity-75">{k}</div>
          <div className="mt-1 text-lg font-black">{typeof v === 'string' ? v : fmt(v)}</div>
        </div>
      ))}
    </div>
  );
}
const labels: Record<string, string> = {
  validity: 'Validade concluída',
  auth: 'HTTP 401',
  denied: 'HTTP 403',
  access: 'Acesso',
  offline: 'Conexão',
  sync: 'Sincronização',
  api: 'API',
  error: 'Execução',
  started: 'Início de auditoria',
  interrupted: 'Interrupção',
};
const periods = [
  ['1', 'Última hora'],
  ['24', 'Últimas 24 horas'],
  ['168', '7 dias'],
  ['720', '30 dias'],
  ['2160', '90 dias'],
  ['', 'Personalizado'],
];
const empty = { sector: '', job: '', screen: '', device: '' };
function status(ms: number) {
  return ms < 0 ? 'Indisponível' : (ms > 1500 ? 'Degradado' : 'Operacional') + ' · ' + fmt(ms) + ' ms';
}
async function probe() {
  const start = performance.now();
  try {
    const res = await fetch('/publication.json?health=' + Date.now(), {
      cache: 'no-store',
      signal: AbortSignal.timeout?.(8000),
    });
    const info = await res.json();
    if (!res.ok || !Date.parse(info.built)) throw Error();
    return {ms:performance.now()-start, release:(info.revision||'Build')+' · '+date(info.built)};
  } catch {
    return {ms:-1,release:'Não monitorado'};
  }
}
export function Monitor({
  section,
  stores,
  initial,
}: {
  section: Section;
  stores: Store[];
  initial: string;
}) {
  const [shop, setShop] = useState(initial),
    [hours, setHours] = useState('168'),
    [grain, setGrain] = useState('day');
  const [from, start] = useState(''),
    [to, end] = useState(''),
    [filters, setFilters] = useState(empty);
  const [page, setPage] = useState(0),
    [revision, refresh] = useState(0);
  const infra = section === 'infra',
    logs = section === 'security' || section === 'logs',
    unit = section === 'unit',
    home = section === 'home';
  const valid =
    (!unit || shop) &&
    (hours || (from && to && to > from && Date.parse(to) - Date.parse(from) <= 366 * 86400000));
  const req = JSON.stringify({
    section,
    shop,
    page,
    ...filters,
    grain: hours === '1' || hours === '24' ? 'hour' : grain,
    ...(hours ? { hours } : { start: from + ':00-03:00', end: to + ':00-03:00' }),
  });
  type Snapshot = { key: string; data?: Report; ms: number; web: {ms:number,release:string}; time: number };
  const cache = useRef(new Map<string, Snapshot>());
  const [state, set] = useState<Snapshot>();
  useEffect(() => {
    if (!infra && !home) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh((v) => v + 1);
    }, 60000);
    return () => clearInterval(timer);
  }, [infra, home]);
  useEffect(() => {
    if (!valid) return;
    let alive = true;
    const hit = cache.current.get(req);
    if (hit && Date.now() - hit.time < 30000) {
      set(hit);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    async function load() {
      const begin = performance.now();
      const web = infra ? probe() : Promise.resolve({ms:-1,release:""});
      let data: Report | undefined;
      try {
        const result = await getDbClient()
          ?.rpc('saas_report', { f: JSON.parse(req) })
          .abortSignal(controller.signal);
        if (result && !result.error) data = result.data;
      } catch {}
      const row = {
        key: req,
        data,
        ms: data ? performance.now() - begin : -1,
        web: await web,
        time: Date.now(),
      };
      if (!alive) return;
      if (data) {
        if (cache.current.size >= 12) cache.current.clear();
        cache.current.set(req, row);
      }
      set(row);
    }
    void load();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [req, valid, revision, infra]);
  const snap = state?.key === req ? state : undefined,
    d = snap?.data;
  const select = (name: string, value: string, options: string[][], update: (v: string) => void) => (
    <label key={name} className="min-w-0 text-xs font-semibold">
      {name}
      <select
        aria-label={name}
        className={field + ' mt-1'}
        value={value}
        onChange={(e) => {
          setPage(0);
          update(e.target.value);
        }}
      >
        {options.map(([v, t]) => (
          <option value={v} key={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
  const reset = () => {
    setFilters(empty);
    setPage(0);
  };
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-black">{sections[section][0]}</h2>
        <button
          className={action}
          onClick={() => {
            cache.current.clear();
            set(undefined);
            refresh((v) => v + 1);
          }}
        >
          <RefreshCw size={14} />
          Atualizar
        </button>
      </div>
      {!infra && (
        <div className={panel + ' grid gap-3 sm:grid-cols-2 xl:grid-cols-3'}>
          {!home &&
            section !== 'general' &&
            select(
              'Loja',
              shop,
              [['', unit ? 'Selecione uma unidade' : 'Todas'], ...stores.map((s) => [s.id, s.nome_loja])],
              (v) => {
                setShop(v);
                reset();
              },
            )}
          {select('Período', hours, periods, (v) => {
            setHours(v);
            reset();
          })}
          {!hours &&
            ['Início', 'Fim'].map((name, i) => (
              <label className="text-xs" key={name}>
                {name} · Recife
                <input
                  className={field}
                  type="datetime-local"
                  value={i ? to : from}
                  onChange={(e) => {
                    (i ? end : start)(e.target.value);
                    reset();
                  }}
                />
              </label>
            ))}
          {!logs && !home && (!unit || shop) && (
            <>
              {!['1', '24'].includes(hours) &&
                select(
                  'Evolução',
                  grain,
                  [
                    ['day', 'Diária'],
                    ['week', 'Semanal'],
                    ['month', 'Mensal'],
                  ],
                  setGrain,
                )}
              {Object.entries({
                sector: ['Setor', d?.sectors],
                job: ['Cargo', d?.jobs],
                device: ['Dispositivo', ['desktop', 'mobile']],
                screen: [
                  'Funcionalidade',
                  ['inicio', 'estoque', 'validade', 'auditoria', 'equipe', 'loja', 'configuracoes'],
                ],
              } as Record<string, [string, string[] | undefined]>).map(([key, [name, opts]]) => {
                const v = filters[key as keyof typeof filters];
                return select(
                  name,
                  v,
                  [
                    ['', 'Todos'],
                    ...Array.from(new Set([...(opts || []), v]))
                      .filter(Boolean)
                      .map((x) => [x, x]),
                  ],
                  (x) => setFilters({ ...filters, [key]: x }),
                );
              })}
            </>
          )}
        </div>
      )}
      {!valid ? (
        <p role="status">
          {unit && !shop
            ? 'Selecione uma loja para consultar seus dados.'
            : 'Informe um intervalo válido de até 366 dias.'}
        </p>
      ) : !snap ? (
        <p role="status">Consultando…</p>
      ) : infra ? (
        <>
          <Cards
            values={{
              'Supabase · consulta': snap.ms < 0 ? 'Consulta indisponível' : status(snap.ms),
              'Vercel · publicação': status(snap.web.ms),
              'Banco (MiB)': d?.bytes ? d.bytes / 1048576 : null,
              Conexões: d?.connections,
              'Arquivos (MiB)': d?.storage == null ? null : d.storage / 1048576,
              CPU: 'Não monitorado',
              Memória: 'Não monitorado',
              'Versão servida': snap.web.release,
            }}
          />
          {(snap.ms < 0 || snap.web.ms < 0) && (
            <p role="alert">Falha de disponibilidade nesta conexão. Verifique o serviço indicado.</p>
          )}
          <p>Verificação desta conexão. Uma falha local também pode impedir a consulta.</p>
          {d?.yesterday && d.bytes > d.yesterday * 1.2 && (
            <p role="alert">Banco cresceu mais de 20% em 24 horas.</p>
          )}
        </>
      ) : !d ? (
        <p role="alert">Consulta indisponível. Verifique a conexão e a permissão administrativa.</p>
      ) : logs ? (
        <>
          <p>
            Últimos 30 dias disponíveis · horário de Recife. HTTP 401 e 403 são respostas da API em sessões
            autenticadas.
          </p>
          <div className={panel + ' overflow-auto'}>
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  {['Data', 'Loja', 'Evento', 'Tela', 'Total', 'Falhas'].map((t) => (
                    <th className="p-2" key={t}>
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.logs?.slice(0, 20).map((l, i) => (
                  <tr className="border-t border-slate-500/20" key={i}>
                    {[
                      date(l.ts),
                      stores.find((x) => x.id === l.shop)?.nome_loja || l.shop,
                      labels[l.metric] || l.metric,
                      l.screen,
                      l.n,
                      l.bad,
                    ].map((x, j) => (
                      <td className="p-2" key={j}>
                        {x ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!d.logs?.length && <p>Sem registros no período.</p>}
          </div>
          <div className="flex justify-between">
            <button className={action} disabled={!page} onClick={() => setPage(page - 1)}>
              Anterior
            </button>
            {page + 1}
            <button
              className={action}
              disabled={!(d.logs?.length > 20) || page >= 500}
              onClick={() => setPage(page + 1)}
            >
              Próxima
            </button>
          </div>
        </>
      ) : (
        <Indicators d={d} home={home} />
      )}
    </section>
  );
}
function Indicators({ d, home }: { d: Report; home: boolean }) {
  const stat = (m: string, current = true) => d.stats?.find((x) => x.metric === m && x.recent === current);
  const n = (m: string) => stat(m)?.n;
  const api = stat('api'),
    prior = stat('api', false),
    views = n('navigation'),
    old = stat('navigation', false);
  const warnings = [
    d.near && d.near + ' loja(s) com pelo menos 90% das vagas ocupadas',
    api && api.n >= 20 && api.ms / api.n > 1500 && 'Tempo médio da API acima de 1,5 s',
    api &&
      api.bad >= 5 &&
      api.bad / api.n > Math.max(0.05, prior ? (prior.bad / prior.n) * 2 : 0) &&
      'Taxa elevada de falhas na API',
    (stat('sync')?.bad || 0) >= 3 && 'Falhas recorrentes de sincronização',
    (n('denied') || 0) + (n('auth') || 0) >= 5 && 'Revise as recusas de acesso em Segurança',
  ].filter(Boolean);
  const series = d.series || [],
    max = Math.max(1, ...series.map((x) => x.n));
  return (
    <>
      {!!warnings.length && (
        <div role="alert" className="rounded-xl bg-amber-500/15 p-4">
          {warnings.map((w) => (
            <p key={String(w)}>{w}</p>
          ))}
        </div>
      )}
      <h3 className="font-bold">Cadastro atual · {d.stores === 1 ? 'unidade' : 'plataforma'}</h3>
      <Cards
        values={{ Lojas: d.stores, Ativas: d.enabled, Inativas: d.stores - d.enabled, Produtos: d.products }}
      />
      <div className={panel}>
        Contas em uso · {fmt(d.users)} de {fmt(d.capacity)} vagas{' '}
        {d.capacity > 0 && (
          <progress className="mt-2 w-full accent-rose-600" value={d.users} max={d.capacity} />
        )}
      </div>
      <h3 className="font-bold">Registros da operação no período · todos os setores e dispositivos</h3>
      <Cards values={{ 'Auditorias concluídas': d.completed, 'Importações registradas': d.imports }} />
      <h3 className="font-bold">Uso observado · período selecionado</h3>
      <Cards
        values={{
          Acessos: n('access'),
          'Usuários ativos': d.active,
          'Online · 2 min': d.online,
          'Sessões · 2 min': d.live,
          'Telas abertas': views,
          'Aberturas por usuário': views && d.active ? views / d.active : null,
          'Auditorias iniciadas': n('started'),
          'Pausas e interrupções': n('interrupted'),
          'Validades concluídas': n('validity'),
        }}
      />
      <p className="text-xs opacity-75">
        — indica medição indisponível. Usuários únicos até 30 dias. Presença atual da loja ou plataforma,
        independente dos filtros históricos. Acessos contam aberturas autenticadas.
      </p>
      {series.length > 0 && (
        <div className={panel}>
          <h3 className="font-bold">Aberturas por intervalo · Recife</h3>
          {d.comparable && views && old?.n && <p>{fmt(100 * (views / old.n - 1))}% em relação ao período anterior</p>}
          <div className="mt-3 overflow-x-auto">
            <div style={{ minWidth: Math.max(230, series.length * 58) }}>
              <svg className="h-28 w-full" viewBox="0 0 1000 110" preserveAspectRatio="none" aria-hidden>
                <polyline
                  stroke="#e11d48"
                  strokeWidth="3"
                  fill="none"
                  points={series
                    .map((x, i) => [((i + 0.5) * 1000) / series.length, 105 - (x.n / max) * 100].join(','))
                    .join(' ')}
                />
              </svg>
              <div className="flex">
                {series.map((x) => (
                  <div key={x.t} className="flex-1 text-center text-xs">
                    {fmt(x.n)}
                    <br />
                    {date(x.t)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {!home && (
        <>
          <h3 className="font-bold">Desempenho e estabilidade</h3>
          <Cards
            values={{
              'Requisições REST': api?.n,
              'Resposta média (ms)': api ? api.ms / api.n : null,
              'Falhas REST (%)': api ? (100 * api.bad) / api.n : null,
              'Erros de execução': n('error'),
              'Falhas de conexão': n('offline'),
              Sincronizações: n('sync'),
              'Falhas de sincronização': stat('sync')?.bad,
              'Recusas HTTP 403': n('denied'),
            }}
          />
          <div className="grid gap-4 md:grid-cols-2">
            {['Interface', 'Dispositivo', 'Hora local', 'Setor', 'Cargo'].map((title, i) => {
              const rows = (d.groups || [])
                .filter((x) => x.code === [29, 27, 30, 15, 23][i])
                .sort((a, b) => b.views - a.views);
              if (!rows.length) return null;
              return (
                <div key={title} className={panel + ' max-h-80 overflow-auto'}>
                  <h4 className="font-bold">{title} · aberturas</h4>
                  {i === 0 && <p className="text-xs">Tempo visível e resposta visual inicial média</p>}
                  {rows.map((x, j) => (
                    <div className="mt-3 text-xs" key={j}>
                      <div className="flex justify-between gap-2">
                        <span className="break-all">
                          {x.screen ||
                            x.device ||
                            x.sector ||
                            x.job ||
                            (x.h != null ? x.h + 'h' : 'Sem classificação')}
                        </span>
                        <b>{fmt(x.views)}</b>
                      </div>
                      <div className="my-1 h-1 rounded bg-slate-500/10">
                        <div
                          className="h-full rounded bg-rose-600"
                          style={{ width: (100 * x.views) / Math.max(1, rows[0].views) + '%' }}
                        />
                      </div>
                      {i === 0 && (
                        <span>
                          {fmt(x.duration == null ? null : x.duration / 60000)} min · {fmt(x.latency)} ms
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
