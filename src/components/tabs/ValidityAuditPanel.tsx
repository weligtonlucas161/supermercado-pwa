import { useAuditPages } from '../../hooks/useAuditPages';
import {usage} from '../../services/usage';
import { readAuditParticipation, writeAuditParticipation } from '../../services/auditParticipation';
import { fetchProductsByIdsFromSupabase, AUDIT_SESSION_MAX_INACTIVITY_MS } from '../../services/supabaseService';
import { ValidityModalFrame } from '../modals/ValidityModalFrame';
import { OperationsPanelHeader } from '../common/OperationsPanelHeader';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Barcode,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  FileDown,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SETORES_DISPONIVEIS, type AuditItem, type Product } from '../../types';
import { formatValidityDate, readValidityCounts, saveValidityCount, type ValidityCount } from '../../services/validityAudit';
import { filterAndSortProductsBySearch, matchesExactProductCode } from '../../utils/productSearch';
import { exportAuditReportToPDF } from '../../utils/pdfExport';
import { triggerScanBeep } from '../../utils/haptics';

const field =
  'w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
const primary =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-black text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700 disabled:opacity-50 cursor-pointer';
const primaryAmber =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-slate-950 shadow-md shadow-amber-500/25 transition hover:bg-amber-600 disabled:opacity-50 cursor-pointer';
const secondary =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800';

export function ValidityAuditPanel({
  auditKey,
  hasHostedAudit,
}: {
  auditKey: string;
  hasHostedAudit: boolean;
}) {
  const {
    products,
    currentUser,
    operator,
    openScanner,
    setActiveTab,
    isScannerOpen,
    dashboardSummary,
    storeName,
    storeColor,
  } = useApp();

  const store = currentUser?.loja_id || '';
  const input = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  const [selectedSector, setSelectedSector] = useState('');
  const [loadingSector, setLoadingSector] = useState(false);
  const [restored] = useState(() => {
    const entry = readAuditParticipation(auditKey);
    return entry?.type === 'VALIDADE' && entry.store === store ? entry : null;
  });

  const [activeSector, setActiveSector] = useState(restored?.sector || '');
  const [startedMs, setStartedMs] = useState(restored?.startedAt ?? 0);
  const [selectionSector, setSelectionSector] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(restored?.selected));
  const [query, setQuery] = useState('');
  const [selectionLimit, setSelectionLimit] = useState(30);

  const startedAt = startedMs
    ? new Date(startedMs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : '';

  const [confirmed, setConfirmed] = useState<Set<string>>(() => new Set(restored?.confirmed));
  const [list, setList] = useState<'pending' | 'confirmed'>('pending');
  const [visibleCount, setVisibleCount] = useState(30);
  const [code, setCode] = useState('');
  const [listFilter, setListFilter] = useState('');

  const [product, setProduct] = useState<Product | null>(null);
  const [counts, setCounts] = useState<ValidityCount[] | null>(null);
  const [date, setDate] = useState('');
  const [quantity, setQuantity] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [flashBorder, setFlashBorder] = useState<'green' | 'yellow' | 'red' | null>(null);

  const triggerBorderFlash = (type: 'green' | 'yellow' | 'red') => {
    setFlashBorder(type);
    window.setTimeout(() => setFlashBorder(null), 700);
  };

  // Contagem de produtos por setor (resumo do servidor + cache local)
  const sectorProductCounts = new Map<string, number>();
  for (const [sec, count] of Object.entries(dashboardSummary.sectorCounts)) {
    if (count > 0) sectorProductCounts.set(sec.trim().toUpperCase(), count);
  }
  const localSectorCounts = new Map<string, number>();
  for (const item of products) {
    if (item.loja_id !== store) continue;
    const sec = item.category?.trim().toUpperCase();
    if (sec) localSectorCounts.set(sec, (localSectorCounts.get(sec) ?? 0) + 1);
  }
  for (const [sec, count] of localSectorCounts.entries()) {
    sectorProductCounts.set(sec, Math.max(sectorProductCounts.get(sec) ?? 0, count));
  }

  const restriction = operator.setor_restrito?.trim().toUpperCase();
  const canUseAllSectors =
    ['gerente', 'adm', 'saas_admin', 'master'].includes(operator.role || '') ||
    !restriction ||
    restriction === 'TODOS' ||
    restriction === 'GERAL';

  const sectors = [...new Set([...SETORES_DISPONIVEIS, ...sectorProductCounts.keys()])].filter(
    sectorName => !['TODOS', 'GERAL'].includes(sectorName) && (canUseAllSectors || sectorName === restriction)
  );
  if (restriction && !canUseAllSectors && !sectors.includes(restriction)) sectors.push(restriction);

  const sector = sectors.includes(selectedSector)
    ? selectedSector
    : sectors.find(name => sectorProductCounts.has(name)) ?? sectors[0];
  const sectorCount = sectorProductCounts.get(sector) ?? 0;

  // Produtos candidatos na tela de seleção
  const pages = useAuditPages(store || '', selectionSector || '', query, products);
  const candidates = pages.items;
  const chosen = useMemo(() => candidates.filter(item => selectedIds.has(item.id)), [candidates, selectedIds]);

  const results = useMemo(
    () => filterAndSortProductsBySearch(candidates, query),
    [candidates, query]
  );

  // Produtos da auditoria ativa
  const [sessionProducts,setSessionProducts]=useState<Product[]>([]);
  const activeProducts = useMemo(
    () =>
      activeSector
        ? (sessionProducts.length ? sessionProducts : products).filter(
            item =>
              selectedIds.has(item.id) &&
              item.loja_id === store &&
              item.category?.trim().toUpperCase() === activeSector
          )
        : [],
    [activeSector, products, sessionProducts, selectedIds, store]
  );

  const confirmedCount = activeProducts.filter(item => confirmed.has(item.id)).length;
  const pendingCount = activeProducts.length - confirmedCount;
  const progress = activeProducts.length ? Math.round((confirmedCount / activeProducts.length) * 100) : 0;

  const combinedFilter = (listFilter || code).trim();
  const visibleProducts = useMemo(() => {
    const bucket = activeProducts.filter(item => confirmed.has(item.id) === (list === 'confirmed'));
    return combinedFilter ? filterAndSortProductsBySearch(bucket, combinedFilter) : bucket;
  }, [activeProducts, confirmed, list, combinedFilter]);

  const previous = counts?.find(count => count.expires_on === date)?.quantity ?? 0;

  // Expiração automática de 5h
  useEffect(() => {
    if (!startedMs || !activeSector) return;
    const timer = window.setTimeout(() => {
      const entry = readAuditParticipation(auditKey);
      if (!entry || entry.startedAt === startedMs) writeAuditParticipation(auditKey, null);
      setActiveSector('');
      setProduct(null);
      setCode('');
      usage('interrupted');
      setMessage('A auditoria atingiu o limite de 5 horas.');
    }, Math.max(0, startedMs + AUDIT_SESSION_MAX_INACTIVITY_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [activeSector, auditKey, startedMs]);

  useEffect(() => {
    if (activeSector && !product && !isScannerOpen) input.current?.focus();
  }, [activeSector, product, isScannerOpen]);

  useEffect(() => {
    if (!activeSector || !store || sessionProducts.length || !selectedIds.size) return;
    const controller=new AbortController();
    void fetchProductsByIdsFromSupabase(store,[...selectedIds],controller.signal).then(rows=>{
      if(!controller.signal.aborted)setSessionProducts(rows);
    }).catch(()=>{if(!controller.signal.aborted)setError('Falha ao recuperar os itens da sessão.');});
    return ()=>controller.abort();
  }, [activeSector, store, selectedIds, sessionProducts.length]);

  // Consulta lotes já registrados do produto no modal
  useEffect(() => {
    if (!product) return;
    let active = true;
    readValidityCounts(store, product.id)
      .then(rows => {
        if (active) setCounts(rows);
      })
      .catch(() => {
        if (active) setError('Não foi possível consultar as validades do produto. Feche e bipe novamente.');
      });
    return () => {
      active = false;
    };
  }, [product, store]);

  const identify = (value: string, selectedProduct?: Product) => {
    const trimmed = value.trim();
    if (!activeSector || (!trimmed && !selectedProduct)) return;

    const exactMatches = selectedProduct
      ? [selectedProduct]
      : activeProducts.filter(item => matchesExactProductCode(item, trimmed));

    const matches =
      exactMatches.length > 0
        ? exactMatches
        : filterAndSortProductsBySearch(activeProducts, trimmed);

    setError('');
    setMessage('');

    if (matches.length !== 1) {
      triggerScanBeep(false);
      triggerBorderFlash(matches.length > 1 ? 'yellow' : 'red');
      setError(
        matches.length > 1
          ? 'Mais de um produto corresponde a esta busca. Selecione o item desejado na lista abaixo ou informe o código exato.'
          : 'Produto não está entre os selecionados para esta auditoria de validade.'
      );
      return;
    }

    triggerScanBeep(true);
    triggerBorderFlash('green');
    setCode('');
    setDate('');
    setQuantity('');
    setCounts(null);
    setProduct(matches[0]);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!product || !counts || savingRef.current) return;
    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount < 1 || amount > 10000000 || !date) return;
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    const mode = form.get('mode');
    if (previous && mode !== 'add' && mode !== 'replace') {
      setError('Escolha se deseja somar unidades ou corrigir o total desta data.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await saveValidityCount(store, product.id, date, amount, previous, mode === 'add');
      if (!saved) {
        setCounts(null);
        const latest = await readValidityCounts(store, product.id);
        setCounts(latest);
        triggerScanBeep(false);
        triggerBorderFlash('yellow');
        setError('A quantidade mudou durante a conferência. Confira o novo total antes de salvar.');
        return;
      }
      const entry = readAuditParticipation(auditKey);
      if (entry?.type === 'VALIDADE' && entry.startedAt === startedMs) {
        const next = [...new Set([...(entry.confirmed ?? []), product.id])];
        writeAuditParticipation(auditKey, { ...entry, confirmed: next });
        setConfirmed(new Set(next));
      }
      triggerScanBeep(true);
      triggerBorderFlash('green');
      setMessage(`Validade de "${product.name}" salva com sucesso (${formatValidityDate(date)}).`);
      setProduct(null);
    } catch {
      triggerScanBeep(false);
      triggerBorderFlash('red');
      setError('Não foi possível confirmar o salvamento. Confira a conexão e o total registrado antes de tentar novamente.');
      try {
        setCounts(await readValidityCounts(store, product.id));
      } catch {
        setCounts(null);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleExportValidityPdf = async () => {
    if (!activeSector || exportingPdf) return;
    setExportingPdf(true);
    setError('');
    try {
      let allCounts: ValidityCount[] = [];
      try {
        allCounts = await readValidityCounts(store);
      } catch {
        allCounts = [];
      }

      const countsByProduct = new Map<string, ValidityCount[]>();
      for (const row of allCounts) {
        const arr = countsByProduct.get(row.product_id) || [];
        arr.push(row);
        countsByProduct.set(row.product_id, arr);
      }

      const confirmedList = activeProducts
        .filter(item => confirmed.has(item.id))
        .map(item => {
          const lots = countsByProduct.get(item.id) || [];
          const totalQty = lots.reduce((sum, l) => sum + (l.quantity || 0), 0);
          const summary =
            lots.length > 0
              ? lots.map(l => `${formatValidityDate(l.expires_on)} (${l.quantity} un)`).join(' • ')
              : 'Conferido na sessão';
          return {
            productId: item.id,
            name: item.name,
            ean: item.ean || '-',
            reducedCode: item.reducedCode,
            supplierCode: item.supplierCode,
            scannedAt: startedAt || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            scannedBy: operator.name || 'Operador',
            validitySummary: summary,
            totalValidityQuantity: totalQty || undefined,
          };
        });

      const pendingList = activeProducts
        .filter(item => !confirmed.has(item.id))
        .map(item => ({
          productId: item.id,
          name: item.name,
          ean: item.ean || '-',
          reducedCode: item.reducedCode,
          supplierCode: item.supplierCode,
          stock: item.stock,
        }));

      const dateIso = startedMs
        ? new Date(startedMs).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);

      const report: AuditItem = {
        id: `VAL-${startedMs || Date.now()}`,
        lojaId: store,
        title: `Auditoria de Validade - Setor ${activeSector}`,
        date: dateIso,
        dataAuditoria: dateIso.split('-').reverse().join('/'),
        horaAuditoria: startedAt,
        itemsCount: activeProducts.length,
        status: pendingList.length === 0 ? 'Concluída' : 'Em Andamento',
        auditor: operator.name || 'Operador',
        startedBy: operator.name || 'Operador',
        department: activeSector,
        type: 'VALIDADE',
        totalItems: activeProducts.length,
        confirmedItems: confirmedList.length,
        pendingItems: pendingList.length,
        presenceRate: `${progress}%`,
        participants: [operator.name || 'Operador'],
        confirmedList,
        pendingList,
      };

      exportAuditReportToPDF(report, {
        storeName,
        storeColor,
        showSystemStock: true,
      });
    } finally {
      setExportingPdf(false);
    }
  };

  // =========================================================================
  // TELA 2: SELEÇÃO DE PRODUTOS DO SETOR
  // =========================================================================
  if (!activeSector && selectionSector) {
    return (
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6 dark:border-slate-800 dark:bg-slate-900 animate-in fade-in duration-200">
        <OperationsPanelHeader
          icon={CalendarClock}
          title="Selecionar Produtos para Auditoria de Validade"
          description={`Setor ${selectionSector} • ${chosen.length} de ${candidates.length} selecionado(s)`}
        />

        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="relative flex-1">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            <input
              value={query}
              onChange={event => {
                setQuery(event.target.value);
                setSelectionLimit(100);
              }}
              type="search"
              placeholder="Buscar por nome, marca, EAN, reduzido ou fornecedor..."
              className={field + ' pl-9 pr-8'}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              disabled={pages.busy || (!pages.more && !results.length)}
              onClick={async () => {
                const all=await pages.load(true);
                if(all)setSelectedIds(current=>new Set([...current,...filterAndSortProductsBySearch(all,query).map(p=>p.id)]));
              }}
              className={secondary}
            >
              {query?'Selecionar filtrados':'Selecionar todo o estoque'}
            </button>
            {chosen.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className={secondary}
              >
                Limpar
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          {results.slice(0, selectionLimit).map(item => {
            const selected = selectedIds.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  setSelectedIds(current => {
                    const next = new Set(current);
                    if (next.has(item.id)) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  })
                }
                className={`flex min-w-0 items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                  selected
                    ? 'border-amber-500 bg-amber-500/10 ring-2 ring-amber-400/40'
                    : 'border-slate-200 bg-slate-50/70 hover:border-amber-500/50 dark:border-slate-700 dark:bg-slate-800/80'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="break-words text-sm font-bold text-slate-900 dark:text-white">
                      {item.name}
                    </span>
                    {item.brand && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                        {item.brand}
                      </span>
                    )}
                  </div>
                  <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                    Saldo em estoque: {item.stock} un.
                  </span>
                  <span className="block break-words font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    EAN: {item.ean || '—'}
                    {item.secondaryEan && ` • 2º EAN: ${item.secondaryEan}`}
                    {item.reducedCode && ` • Reduzido: ${item.reducedCode}`}
                    {item.supplierCode && ` • Forn.: ${item.supplierCode}`}
                  </span>
                </div>
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition ${
                    selected
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
                  }`}
                >
                  {selected && <Check size={15} />}
                </span>
              </button>
            );
          })}
        </div>

        {results.length === 0 && (
          <div className="p-8 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-400 text-xs">
            Nenhum produto encontrado para o filtro aplicado no setor {selectionSector}.
          </div>
        )}

        {pages.error && <p role="alert">{pages.error}</p>}
        {(pages.more || selectionLimit < results.length) && (
          <div className="text-center">
            <button
              type="button"
              className={secondary}
              disabled={pages.busy} onClick={async()=>{if(selectionLimit>=results.length)await pages.load();setSelectionLimit(n=>n+100);}}
            >
              {pages.busy?'Carregando…':'Carregar mais 100'}
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="sticky bottom-2 z-10 flex flex-wrap justify-end gap-2 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-sm p-3 shadow-md dark:border-slate-800 dark:bg-slate-900/95">
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setError('');
              setSelectionSector('');
            }}
          >
            Voltar aos Setores
          </button>
          <button
            type="button"
            className={primaryAmber}
            disabled={chosen.length === 0}
            onClick={() => {
              if (!auditKey || readAuditParticipation(auditKey) || hasHostedAudit) {
                setError('Você já participa de uma auditoria. Finalize a sessão ativa antes de iniciar outra.');
                return;
              }
              const nowMs = Date.now();
              usage('started');
              const selected = chosen.map(item => item.id);
              writeAuditParticipation(auditKey, {
                type: 'VALIDADE',
                startedAt: nowMs,
                store,
                sector: selectionSector,
                selected,
                confirmed: [],
              });
              setError('');
              setMessage('');
              setSelectedIds(new Set(selected));
              setConfirmed(new Set());
              setList('pending');
              setListFilter('');
              setVisibleCount(30);
              setStartedMs(nowMs);
              setSessionProducts(chosen);
              setActiveSector(selectionSector);
              setSelectionSector('');
            }}
          >
            <Play size={16} /> Iniciar Auditoria ({chosen.length})
          </button>
        </div>
      </section>
    );
  }

  // =========================================================================
  // TELA 1: CONFIGURAÇÃO DE SETOR (PARIDADE VISUAL COM PRESENÇA / INVENTÁRIO)
  // =========================================================================
  if (!activeSector) {
    return (
      <section className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-5 animate-in fade-in duration-200">
        <OperationsPanelHeader
          icon={CalendarClock}
          title="Iniciar Auditoria de Validade"
          description="Selecione o setor da loja para conferir datas de validade via bipagem ou pesquisa rápida."
        />

        {message && (
          <div role="status" className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-amber-500" />
              1. Selecione o Setor para Auditar:
            </label>
            {sector && (
              <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                Setor Escolhido: {sector} ({sectorCount} {sectorCount === 1 ? 'produto' : 'produtos'})
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            {sectors.map(name => {
              const isSelected = sector === name;
              const countInSetor = sectorProductCounts.get(name) ?? 0;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedSector(name)}
                  className={`p-3 rounded-2xl text-xs font-black transition-all flex flex-col items-center justify-center gap-1 border cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-md ring-2 ring-amber-400/40'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-amber-500/50'
                  }`}
                >
                  <span>{name}</span>
                  <span
                    className={`text-[10px] font-semibold tabular-nums ${
                      isSelected ? 'text-slate-900' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {countInSetor} {countInSetor === 1 ? 'item' : 'itens'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Regra de Auditoria de Validade:</span>
            </h4>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {sectorCount
                ? `Escolha os produtos do setor ${sector} que serão auditados. Depois, bipe pela câmera/coletor ou pesquise pelo código/nome para registrar a data de vencimento e a quantidade encontrada.`
                : 'O setor precisa ter produtos cadastrados para iniciar a auditoria de validade.'}
            </p>
          </div>

          <button
            type="button"
            disabled={!store || !sectorCount || loadingSector}
            onClick={async () => {
              setError('');
              setLoadingSector(true);
              try {
                setQuery('');
                setSelectionLimit(100);
                setSelectedIds(new Set());
                setSelectionSector(sector);
              } catch {
                setError('Não foi possível carregar os produtos do setor. Verifique sua conexão.');
              } finally {
                setLoadingSector(false);
              }
            }}
            className="min-h-[44px] px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 disabled:opacity-50 text-slate-950 text-xs font-black shadow-lg shadow-amber-500/25 transition flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{loadingSector ? 'Carregando setor...' : 'Iniciar Auditoria de Validade'}</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // TELA 3: SESSÃO ATIVA DE AUDITORIA DE VALIDADE
  // =========================================================================
  return (
    <div className="space-y-4 animate-in fade-in duration-200 relative">
      {/* Feedback visual de bordas ao bipar / salvar */}
      {flashBorder && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 pointer-events-none z-50 border-[10px] transition-all duration-150 ${
            flashBorder === 'green'
              ? 'border-emerald-500/80 bg-emerald-500/10'
              : flashBorder === 'yellow'
                ? 'border-amber-400/80 bg-amber-400/10'
                : 'border-rose-500/80 bg-rose-500/10'
          }`}
        />
      )}

      {/* Barra de Status, KPIs, Progresso e Painel de Scanner */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="w-3 h-3 rounded-full bg-amber-500 motion-safe:animate-ping shrink-0" />
            <div>
              <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>Auditoria de Validade Ativa: Setor {activeSector}</span>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full border bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30">
                  Ao Vivo
                </span>
                <button
                  type="button"
                  onClick={() => input.current?.focus()}
                  className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1 hover:border-amber-500 transition cursor-pointer"
                  title="Clique para focar no campo do coletor/leitor"
                >
                  <Barcode className="w-3 h-3 text-amber-500" />
                  <span>Coletor Pronto</span>
                </button>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Início: {startedAt || 'Agora'} • Auditor: {operator.name || 'Operador'}
                {operator.code ? ` (${operator.code})` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportValidityPdf()}
              className={secondary}
              title="Gerar relatório em PDF com os lotes conferidos e pendentes"
            >
              <FileDown size={15} className="text-emerald-600 dark:text-emerald-400" />
              <span>{exportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}</span>
            </button>
            <button
              type="button"
              className={primaryAmber}
              onClick={() => {
                if (readAuditParticipation(auditKey)?.startedAt === startedMs) {
                  usage(activeProducts.length && pendingCount===0?'validity':'interrupted');
                  writeAuditParticipation(auditKey, null);
                }
                setActiveSector('');
                setCode('');
                setListFilter('');
                setMessage('');
                setError('');
              }}
            >
              <Check size={16} />
              <span>Concluir Conferência</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <dt className="text-[10px] font-bold text-slate-400 uppercase block">Selecionados</dt>
            <dd className="text-xl font-black text-slate-800 dark:text-white tabular-nums">
              {activeProducts.length}
            </dd>
          </div>
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
            <dt className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase block">
              Conferidos
            </dt>
            <dd className="text-xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              {confirmedCount}
            </dd>
          </div>
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30">
            <dt className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase block">
              Pendentes
            </dt>
            <dd className="text-xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {pendingCount}
            </dd>
          </div>
        </dl>

        {/* Barra de Progresso */}
        <div className="space-y-1">
          <div className="flex justify-between text-xs font-bold">
            <span className="text-slate-500">Progresso da conferência</span>
            <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">{progress}% auditado</span>
          </div>
          <div
            role="progressbar"
            aria-label="Progresso da conferência"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden p-0.5"
          >
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* Painel de Leitura & Busca por Código / Nome */}
        <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-amber-500/10 via-orange-500/5 to-slate-900/10 border border-amber-500/30 space-y-3.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25">
                <Zap className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                  <span>Leitor Contínuo (Câmera, Coletor & Busca)</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-extrabold tracking-wide uppercase">
                    Bipe Ativo
                  </span>
                </h4>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Bipe o EAN, digite código reduzido, código do fornecedor ou nome do produto para registrar a validade.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('validade')}
              className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Abrir aba Validade
            </button>
          </div>

          <form
            className="space-y-2"
            onSubmit={event => {
              event.preventDefault();
              identify(code);
            }}
          >
            <label htmlFor="validity-scan" className="sr-only">
              Código ou nome do produto
            </label>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <div className="relative col-span-2 sm:flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="validity-scan"
                  ref={input}
                  value={code}
                  onChange={event => {
                    setCode(event.target.value);
                    setVisibleCount(30);
                  }}
                  onKeyDown={event => {
                    if (event.key !== 'Tab' || event.shiftKey || !code.trim()) return;
                    if (!activeProducts.some(item => matchesExactProductCode(item, code))) return;
                    event.preventDefault();
                    identify(code);
                  }}
                  autoComplete="off"
                  placeholder="Bipe ou digite nome, EAN, reduzido ou fornecedor..."
                  className={field + ' pl-9 pr-8'}
                />
                {code && (
                  <button
                    type="button"
                    onClick={() => setCode('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Limpar código"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button type="submit" className={primary}>
                <Barcode size={16} /> Identificar
              </button>
              <button
                type="button"
                onClick={() => openScanner(value => identify(value), { cameraOnly: true })}
                className={secondary}
              >
                <Camera size={16} /> Câmera
              </button>
            </div>
          </form>

          {message && (
            <div
              role="status"
              className="p-3 rounded-xl border bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {error && !product && (
            <div
              role="alert"
              className="p-3 rounded-xl border bg-rose-500/15 border-rose-500/40 text-rose-800 dark:text-rose-300 text-xs font-medium flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {/* Card de Listas: Pendentes vs Conferidos (Paridade visual com AuditoriaTab) */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
          <div className="flex flex-wrap text-xs gap-2">
            <button
              type="button"
              aria-pressed={list === 'pending'}
              onClick={() => {
                setList('pending');
                setVisibleCount(30);
              }}
              className={`py-2 px-3.5 font-bold border-b-2 flex items-center gap-1.5 transition cursor-pointer ${
                list === 'pending'
                  ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                  : 'border-transparent text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
              }`}
            >
              <Clock className="w-4 h-4 text-amber-500" />
              <span>Lista de Pendentes ({pendingCount})</span>
            </button>
            <button
              type="button"
              aria-pressed={list === 'confirmed'}
              onClick={() => {
                setList('confirmed');
                setVisibleCount(30);
              }}
              className={`py-2 px-3.5 font-bold border-b-2 flex items-center gap-1.5 transition cursor-pointer ${
                list === 'confirmed'
                  ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                  : 'border-transparent text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              <span>Itens Conferidos ({confirmedCount})</span>
            </button>
          </div>

          <div className="relative min-w-[190px] sm:max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={listFilter}
              onChange={e => {
                setListFilter(e.target.value);
                setVisibleCount(30);
              }}
              placeholder="Filtrar lista por nome ou código..."
              className="w-full text-xs pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            {listFilter && (
              <button
                type="button"
                onClick={() => setListFilter('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 cursor-pointer"
                aria-label="Limpar filtro"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
          {visibleProducts.length === 0 ? (
            <div className="p-8 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-400 text-xs">
              {combinedFilter
                ? 'Nenhum produto encontrado nesta lista para o filtro informado.'
                : list === 'pending'
                  ? 'Todos os produtos selecionados já foram conferidos!'
                  : 'Nenhum produto conferido ainda. Bipe ou clique em um item pendente para lançar a validade.'}
            </div>
          ) : (
            <>
              {visibleProducts.slice(0, visibleCount).map(item => {
                const isConfirmedItem = confirmed.has(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => identify(item.ean || item.reducedCode || item.name, item)}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs text-left transition cursor-pointer ${
                      isConfirmedItem
                        ? 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-500 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 hover:border-amber-500/60 dark:bg-slate-800/60'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <h5 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                        {isConfirmedItem && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        <span className="truncate">{item.name}</span>
                        {item.brand && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                            {item.brand}
                          </span>
                        )}
                      </h5>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono flex-wrap">
                        <span>EAN: {item.ean || '—'}</span>
                        {item.secondaryEan && <span>• 2º EAN: {item.secondaryEan}</span>}
                        {item.reducedCode && <span>• Reduzido: {item.reducedCode}</span>}
                        {item.supplierCode && <span>• Forn.: {item.supplierCode}</span>}
                      </div>
                    </div>

                    <div className="shrink-0 text-right space-y-1">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-1 rounded-full border inline-flex items-center gap-1 ${
                          isConfirmedItem
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                        }`}
                      >
                        {isConfirmedItem ? 'Conferido • Editar' : 'Lançar Validade'}
                      </span>
                      <span className="block text-[10px] text-slate-400 font-semibold tabular-nums">
                        Estoque: {item.stock} un.
                      </span>
                    </div>
                  </button>
                );
              })}

              {visibleCount < visibleProducts.length && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    className={secondary}
                    onClick={() => setVisibleCount(count => count + 30)}
                  >
                    Carregar mais (+30) • Restam {visibleProducts.length - visibleCount} itens
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal de Registro de Lote de Validade */}
      {product && (
        <ValidityModalFrame
          title="Lançar Novo Lote"
          description="Conferência de validade"
          busy={saving}
          onClose={() => {
            setProduct(null);
            setError('');
          }}
        >
          <form
            onSubmit={save}
            onKeyDown={event => {
              if (previous > 0 && event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
                event.preventDefault();
              }
            }}
            className="mt-4 space-y-3.5"
          >
            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Produto</span>
              <p className={field + ' font-bold'}>{product.name}</p>
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Código de barras</dt>
                <dd className="break-all font-mono font-bold">{product.ean || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Código reduzido</dt>
                <dd className="break-all font-mono font-bold">{product.reducedCode || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Cód. fornecedor</dt>
                <dd className="break-all font-mono font-bold">{product.supplierCode || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Quantidade em estoque</dt>
                <dd className="font-bold tabular-nums">{product.stock} un.</dd>
              </div>
            </dl>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block text-[11px] font-bold uppercase text-slate-500">
                Data de Vencimento
                <input
                  autoFocus
                  type="date"
                  required
                  value={date}
                  onChange={event => setDate(event.target.value)}
                  className={field + ' mt-1'}
                />
              </label>
              <label className="block text-[11px] font-bold uppercase text-slate-500">
                Quantidade encontrada
                <input
                  type="number"
                  min={1}
                  max={10000000}
                  required
                  value={quantity}
                  onChange={event => setQuantity(event.target.value)}
                  className={field + ' mt-1'}
                />
              </label>
            </div>

            {previous > 0 && (
              <p className="text-xs rounded-xl bg-amber-500/10 border border-amber-500/20 p-2.5 text-amber-800 dark:text-amber-300">
                Já registradas nesta data: <strong>{previous} unidades</strong>.
              </p>
            )}
            {previous > 0 && Number(quantity) === previous && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Essa mesma quantidade já está registrada. Escolha somar somente se forem unidades adicionais.
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                className={secondary + ' flex-1'}
                onClick={() => {
                  setProduct(null);
                  setError('');
                }}
              >
                Cancelar
              </button>
              {previous > 0 ? (
                <>
                  <button disabled={saving || !counts} name="mode" value="replace" className={secondary}>
                    Corrigir total
                  </button>
                  <button disabled={saving || !counts} name="mode" value="add" className={primary}>
                    Somar unidades
                  </button>
                </>
              ) : (
                <button disabled={saving || !counts} name="mode" value="save" className={primary + ' flex-1'}>
                  <Plus size={16} />
                  {saving ? 'Salvando…' : 'Registrar Lote'}
                </button>
              )}
            </div>
          </form>
        </ValidityModalFrame>
      )}
    </div>
  );
}
