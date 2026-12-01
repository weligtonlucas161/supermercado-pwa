import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Calendar,
  Tag,
  Barcode,
  ChevronRight,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatValidityDate, readValidityCounts, type ValidityCount } from '../../services/validityAudit';
import { Product, ValidityItem } from '../../types';
import { NewValidityModal } from '../modals/NewValidityModal';
import { ValidityDetailModal } from '../modals/ValidityDetailModal';
import { ProductDetailModal } from '../modals/ProductDetailModal';

interface SelectedValidityContext {
  productId: string;
  snapshotProduct: Product | null;
  conferredRows: ValidityCount[];
  manualValidities: ValidityItem[];
}

const getDaysDiff = (isoDate: string): number => {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 999;
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((parsed - todayUtc) / 86400000);
};

const formatDateLabel = (isoDate: string): string => {
  if (!isoDate) return '—';
  return isoDate.includes('-') ? formatValidityDate(isoDate.slice(0, 10)) : isoDate;
};

export const ValidadeTab: React.FC = () => {
  const {
    validities,
    darkMode,
    applyDiscount,
    storeColor,
    products,
    currentUser,
    hydrateProductsByIds,
    openScanner,
  } = useApp();

  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<'all' | 'urgent' | 'warning' | 'ok'>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedValidity, setSelectedValidity] = useState<SelectedValidityContext | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const store = currentUser?.loja_id || '';
  const auditScope = JSON.stringify([store, currentUser?.id, currentUser?.setor, currentUser?.cargo]);
  const [auditResults, setAuditResults] = useState<{ scope: string; rows: ValidityCount[]; error?: boolean } | null>(null);
  const [isHydratingProducts, setIsHydratingProducts] = useState(false);
  const attemptedHydrationIds = useRef<Set<string>>(new Set());

  const loadConferredValidities = useCallback(() => {
    if (!store) return () => {};
    let active = true;
    readValidityCounts(store)
      .then(rows => {
        if (active) setAuditResults({ scope: auditScope, rows });
      })
      .catch(() => {
        if (active) setAuditResults({ scope: auditScope, rows: [], error: true });
      });
    return () => {
      active = false;
    };
  }, [store, auditScope]);

  useEffect(() => {
    attemptedHydrationIds.current = new Set();
    return loadConferredValidities();
  }, [loadConferredValidities]);

  // Hidrata sob demanda apenas os produtos referenciados nas validades conferidas ou manuais
  useEffect(() => {
    if (!store) return;
    const loadedIds = new Set(products.map(p => p.id));
    const neededIds = new Set<string>();

    if (auditResults && auditResults.scope === auditScope) {
      for (const row of auditResults.rows) {
        if (row.product_id && !loadedIds.has(row.product_id) && !attemptedHydrationIds.current.has(row.product_id)) {
          neededIds.add(row.product_id);
        }
      }
    }
    for (const v of validities) {
      if (v.productId && !loadedIds.has(v.productId) && !attemptedHydrationIds.current.has(v.productId)) {
        neededIds.add(v.productId);
      }
    }

    if (neededIds.size === 0) return;

    const idsToFetch = Array.from(neededIds);
    idsToFetch.forEach(id => attemptedHydrationIds.current.add(id));

    let active = true;
    setIsHydratingProducts(true);
    hydrateProductsByIds(idsToFetch)
      .catch(err => console.warn('Falha ao hidratar produtos de validade sob demanda:', err))
      .finally(() => {
        if (active) setIsHydratingProducts(false);
      });

    return () => {
      active = false;
    };
  }, [store, auditResults, auditScope, products, validities, hydrateProductsByIds]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (!store || p.loja_id === store) {
        map.set(p.id, p);
      }
    }
    return map;
  }, [products, store]);

  const manualValiditiesByProductId = useMemo(() => {
    const map = new Map<string, ValidityItem[]>();
    for (const v of validities) {
      if (!v.productId) continue;
      const list = map.get(v.productId);
      if (list) list.push(v);
      else map.set(v.productId, [v]);
    }
    return map;
  }, [validities]);

  const conferredRowsByProductId = useMemo(() => {
    const map = new Map<string, ValidityCount[]>();
    if (!auditResults || auditResults.scope !== auditScope) return map;
    for (const count of auditResults.rows) {
      const list = map.get(count.product_id);
      if (list) list.push(count);
      else map.set(count.product_id, [count]);
    }
    return map;
  }, [auditResults, auditScope]);

  const auditCards = useMemo(() => {
    if (!auditResults || auditResults.scope !== auditScope) return [];
    const term = searchTerm.trim().toLowerCase();

    return Array.from(conferredRowsByProductId.entries())
      .flatMap(([productId, rows]) => {
        const product = productById.get(productId);
        if (!product) return [];
        const days = getDaysDiff(rows[0].expires_on);
        const status: 'urgent' | 'warning' | 'ok' = days < 5 ? 'urgent' : days < 15 ? 'warning' : 'ok';
        if (filter !== 'all' && filter !== status) return [];
        if (
          term &&
          ![
            product.name,
            product.ean,
            product.secondaryEan ?? '',
            product.reducedCode ?? '',
            product.supplierCode ?? '',
            product.category ?? '',
          ].some(value => value.toLowerCase().includes(term))
        ) {
          return [];
        }
        return [
          {
            product,
            rows,
            days,
            status,
            total: rows.reduce((sum, row) => sum + row.quantity, 0),
          },
        ];
      })
      .sort((a, b) => a.days - b.days);
  }, [auditResults, auditScope, conferredRowsByProductId, productById, filter, searchTerm]);

  const filteredManual = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return validities.filter(item => {
      const linked = item.productId ? productById.get(item.productId) : undefined;
      const matchesSearch =
        !term ||
        item.name.toLowerCase().includes(term) ||
        item.batch.toLowerCase().includes(term) ||
        (linked?.ean || '').toLowerCase().includes(term) ||
        (linked?.reducedCode || '').toLowerCase().includes(term);

      if (filter === 'urgent') return matchesSearch && item.status === 'urgent';
      if (filter === 'warning') return matchesSearch && item.status === 'warning';
      if (filter === 'ok') return matchesSearch && item.status === 'ok';
      return matchesSearch;
    });
  }, [validities, productById, searchTerm, filter]);

  const liveSelectedProduct = selectedValidity
    ? productById.get(selectedValidity.productId) || selectedValidity.snapshotProduct
    : null;

  const liveEditingProduct = editingProduct
    ? productById.get(editingProduct.id) || editingProduct
    : null;

  const isLoadingList = Boolean(store && auditResults?.scope !== auditScope) || isHydratingProducts;

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: storeColor }}
              aria-hidden="true"
            />
            Controle de Validades
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitore lotes e validades conferidas ({auditCards.length + filteredManual.length}{' '}
            {auditCards.length + filteredManual.length === 1 ? 'item' : 'itens'}). Toque em um produto para ver detalhes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadConferredValidities()}
            disabled={isLoadingList}
            className="border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-200 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            title="Atualizar lista de validades"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${isLoadingList ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Lote</span>
          </button>
        </div>
      </div>

      {/* Busca, Filtro e Scanner */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por produto, EAN, cód. reduzido ou lote..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className={`w-full pl-9 pr-4 py-2.5 rounded-2xl text-xs border focus:outline-none focus:ring-2 focus:ring-emerald-500 transition ${
              darkMode
                ? 'bg-slate-800/80 border-slate-700 text-slate-100 placeholder:text-slate-500'
                : 'bg-white dark:bg-slate-900 border-slate-200 text-slate-800 placeholder:text-slate-400'
            }`}
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={e => setFilter(e.target.value as typeof filter)}
            className={`flex-1 sm:flex-initial px-3.5 py-2.5 rounded-2xl text-xs border focus:outline-none focus:ring-2 focus:ring-emerald-500 font-bold cursor-pointer ${
              darkMode
                ? 'bg-slate-800 border-slate-700 text-slate-200'
                : 'bg-white dark:bg-slate-900 border-slate-200 text-slate-700'
            }`}
          >
            <option value="all">Todos os status</option>
            <option value="urgent">Urgentes (&lt; 5 dias)</option>
            <option value="warning">Atenção (&lt; 15 dias)</option>
            <option value="ok">Regulares (&gt; 15 dias)</option>
          </select>

          <button
            type="button"
            onClick={() => openScanner(scanned => setSearchTerm(scanned))}
            className={`p-2.5 rounded-2xl border transition flex items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer ${
              darkMode
                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                : 'bg-white dark:bg-slate-900 border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="Bipar código de barras com a câmera"
          >
            <Barcode className="w-5 h-5 text-emerald-500" />
            <span className="hidden sm:inline">Bipar</span>
          </button>
        </div>
      </div>

      {/* Lista de Validades (Mesmo padrão de cards do Estoque) */}
      <div className="space-y-2.5">
        {isLoadingList && auditCards.length === 0 && (
          <div role="status" className="text-center py-12 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 space-y-2.5">
            <RefreshCw className="w-7 h-7 text-emerald-500 animate-spin mx-auto" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Carregando validades conferidas...
            </p>
          </div>
        )}

        {store && auditResults?.scope === auditScope && auditResults.error && (
          <div role="alert" className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700">
            <span className="font-semibold">Não foi possível consultar as validades conferidas.</span>
            <button
              type="button"
              onClick={() => loadConferredValidities()}
              className="font-bold text-rose-800 underline cursor-pointer shrink-0"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {/* Cards de Validades Conferidas */}
        {auditCards.map(({ product, rows, days, status, total }) => {
          const isRebaixaPending = product.rebaixaStatus === 'pending';
          const isRebaixaConfirmed = product.rebaixaStatus === 'confirmed';
          const isLowStock = product.stock <= product.minStock;
          const nearestIso = rows[0].expires_on;

          const statusTone =
            status === 'urgent'
              ? {
                  iconBg: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                  text: 'text-rose-600 dark:text-rose-400',
                  badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25',
                  label: days < 0 ? 'Vencido' : 'Crítico (< 5d)',
                }
              : status === 'warning'
              ? {
                  iconBg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                  text: 'text-amber-700 dark:text-amber-400',
                  badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25',
                  label: 'Atenção (< 15d)',
                }
              : {
                  iconBg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                  text: 'text-emerald-700 dark:text-emerald-400',
                  badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
                  label: 'Regular',
                };

          return (
            <div
              key={product.id}
              role="button"
              tabIndex={0}
              onClick={() =>
                setSelectedValidity({
                  productId: product.id,
                  snapshotProduct: product,
                  conferredRows: rows,
                  manualValidities: manualValiditiesByProductId.get(product.id) || [],
                })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedValidity({
                    productId: product.id,
                    snapshotProduct: product,
                    conferredRows: rows,
                    manualValidities: manualValiditiesByProductId.get(product.id) || [],
                  });
                }
              }}
              className={`relative p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer shadow-xs hover:border-emerald-500/50 hover:shadow-md transition-all active:scale-[0.99] ${
                isRebaixaPending
                  ? 'animate-rebaixa-blink border-amber-400'
                  : isRebaixaConfirmed
                  ? 'bg-amber-50/70 border-amber-300'
                  : darkMode
                  ? 'bg-slate-800/90 border-slate-700'
                  : 'bg-white dark:bg-slate-900 border-slate-200'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className={`p-2.5 rounded-xl shrink-0 ${statusTone.iconBg}`}>
                  <Calendar className="w-5 h-5" />
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">{product.name}</h4>
                    <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold border ${statusTone.badge}`}>
                      {statusTone.label}
                    </span>
                    {isRebaixaConfirmed && (
                      <span className="bg-amber-500/15 text-amber-800 text-[10px] px-2 py-0.5 rounded-md font-black uppercase border border-amber-500/30 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-amber-600" /> Rebaixa
                      </span>
                    )}
                    {product.isLockedForEdit && (
                      <span className="bg-amber-500/15 text-amber-700 text-[10px] px-2 py-0.5 rounded-md font-bold border border-amber-500/30 flex items-center gap-1">
                        <Lock className="w-3 h-3 text-amber-500" /> Em edição
                      </span>
                    )}
                    {isLowStock && (
                      <span className="bg-amber-500/15 text-amber-700 text-[10px] px-2 py-0.5 rounded-md font-bold border border-amber-500/20 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-amber-500" /> Estoque Baixo
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono">
                    <span>EAN: {product.ean}</span>
                    {product.reducedCode && <span>· Reduzido: {product.reducedCode}</span>}
                    {product.supplierCode && <span>· Forn: {product.supplierCode}</span>}
                    {product.category && (
                      <span>
                        · <span className="font-sans text-slate-500 dark:text-slate-400 font-medium">{product.category}</span>
                      </span>
                    )}
                  </div>

                  <p className={`text-xs font-extrabold ${statusTone.text}`}>
                    {days < 0 ? 'Venceu em ' : 'Próx. vencimento: '}
                    {formatDateLabel(nearestIso)} · {rows.length}{' '}
                    {rows.length === 1 ? 'data conferida' : 'datas conferidas'}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-3 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100 dark:border-slate-700/60 shrink-0">
                <div className="text-left sm:text-right">
                  <div className="text-base font-black text-slate-800 dark:text-slate-100 tabular-nums">
                    {total} <span className="text-[10px] font-normal text-slate-400">un</span>
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    Saldo estoque: {product.stock} un
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </div>
          );
        })}

        {/* Cards de Lotes Lançados Manualmente */}
        {filteredManual.map(item => {
          const linkedProduct = item.productId ? productById.get(item.productId) || null : null;
          const days = getDaysDiff(item.dueDate);
          const statusTone =
            item.status === 'urgent'
              ? {
                  iconBg: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                  text: 'text-rose-600 dark:text-rose-400',
                  badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25',
                  label: days < 0 ? 'Vencido' : 'Crítico (< 5d)',
                }
              : item.status === 'warning'
              ? {
                  iconBg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                  text: 'text-amber-700 dark:text-amber-400',
                  badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25',
                  label: 'Atenção (< 15d)',
                }
              : {
                  iconBg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                  text: 'text-emerald-700 dark:text-emerald-400',
                  badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
                  label: 'Regular',
                };

          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              onClick={() =>
                setSelectedValidity({
                  productId: item.productId,
                  snapshotProduct: linkedProduct,
                  conferredRows: conferredRowsByProductId.get(item.productId) || [],
                  manualValidities: [item],
                })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedValidity({
                    productId: item.productId,
                    snapshotProduct: linkedProduct,
                    conferredRows: conferredRowsByProductId.get(item.productId) || [],
                    manualValidities: [item],
                  });
                }
              }}
              className={`relative p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer shadow-xs hover:border-emerald-500/50 hover:shadow-md transition-all active:scale-[0.99] ${
                darkMode ? 'bg-slate-800/90 border-slate-700' : 'bg-white dark:bg-slate-900 border-slate-200'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className={`p-2.5 rounded-xl shrink-0 ${statusTone.iconBg}`}>
                  <Calendar className="w-5 h-5" />
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">{item.name}</h4>
                    <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold border ${statusTone.badge}`}>
                      {statusTone.label}
                    </span>
                    {item.discountApplied && (
                      <span className="text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded-md border border-emerald-500/20">
                        Remarcado
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono">
                    <span>Lote: {item.batch}</span>
                    {linkedProduct?.ean && <span>· EAN: {linkedProduct.ean}</span>}
                    {linkedProduct?.category && (
                      <span>
                        · <span className="font-sans text-slate-500 dark:text-slate-400 font-medium">{linkedProduct.category}</span>
                      </span>
                    )}
                  </div>

                  <p className={`text-xs font-extrabold ${statusTone.text}`}>
                    Vence: {formatDateLabel(item.dueDate)}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-3 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100 dark:border-slate-700/60 shrink-0">
                <div className="text-left sm:text-right">
                  <div className="text-base font-black text-slate-800 dark:text-slate-100 tabular-nums">
                    {item.quantity} <span className="text-[10px] font-normal text-slate-400">un</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {linkedProduct ? `Saldo estoque: ${linkedProduct.stock} un` : 'Lote manual'}
                  </div>
                </div>

                {item.status === 'urgent' && !item.discountApplied && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      applyDiscount(item.id, 30);
                    }}
                    className="text-[11px] font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 px-2.5 py-1.5 rounded-xl flex items-center gap-1 transition cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" /> Aplicar -30%
                  </button>
                )}

                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </div>
          );
        })}

        {/* Estado vazio */}
        {!isLoadingList && filteredManual.length === 0 && auditCards.length === 0 && (!store || (auditResults?.scope === auditScope && !auditResults.error)) && (
          <div className="text-center py-12 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
            <Calendar className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Nenhum lote encontrado</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Tente alterar o filtro ou cadastre um novo lote.</p>
          </div>
        )}
      </div>

      {/* Modal de Lançamento de Novo Lote */}
      <NewValidityModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />

      {/* Modal Completo de Detalhes do Produto + Validades */}
      <ValidityDetailModal
        isOpen={Boolean(selectedValidity)}
        onClose={() => setSelectedValidity(null)}
        product={liveSelectedProduct}
        conferredRows={selectedValidity?.conferredRows || []}
        manualValidities={selectedValidity?.manualValidities || []}
        onOpenEditProduct={(prod) => {
          setSelectedValidity(null);
          setEditingProduct(prod);
        }}
      />

      {/* Modal de Edição Concorrente do Produto (aberto ao clicar em Editar Produto) */}
      <ProductDetailModal
        isOpen={Boolean(liveEditingProduct)}
        product={liveEditingProduct}
        onClose={() => setEditingProduct(null)}
      />
    </div>
  );
};

