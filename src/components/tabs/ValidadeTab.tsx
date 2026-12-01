import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Calendar,
  Barcode,
  RefreshCw,
  BellRing,
  PackageX,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatValidityDate, readValidityCounts, type ValidityCount } from '../../services/validityAudit';
import { Product, ValidityItem } from '../../types';
import { NewValidityModal } from '../modals/NewValidityModal';
import { ValidityDetailModal } from '../modals/ValidityDetailModal';
import { ProductDetailModal } from '../modals/ProductDetailModal';
import { ProductCard } from '../common/ProductCard';
import { getDaysUntilExpiry, getSemaphoreStyle } from '../../utils/validityUtils';
import { autoClassifyProduct } from '../../utils/productCategorizer';

interface ValidityEntry {
  product: Product;
  conferredRows: ValidityCount[];
  manualValidities: ValidityItem[];
  nearestDate: string;
  days: number;
  status: 'expired' | 'urgent' | 'warning' | 'ok';
  totalQuantity: number;
  datesCount: number;
  batchLabel?: string;
  discountApplied?: boolean;
}

const formatDateLabel = (isoDate: string): string => {
  if (!isoDate) return '—';
  return isoDate.includes('-') ? formatValidityDate(isoDate.slice(0, 10)) : isoDate;
};

export const ValidadeTab: React.FC = () => {
  const {
    validities,
    darkMode,
    storeColor,
    products,
    currentUser,
    operator,
    hydrateProductsByIds,
    openScanner,
    processExpiredProductsToAvaria,
    notifyExpiringProducts,
  } = useApp();

  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<'all' | 'urgent' | 'warning' | 'ok'>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [selectedFallbackProduct, setSelectedFallbackProduct] = useState<Product | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [autoMovedNotice, setAutoMovedNotice] = useState<number>(0);

  const store = currentUser?.loja_id || operator.loja_id || '';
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
      if (!store || !p.loja_id || p.loja_id === store) {
        map.set(p.id, p);
      }
    }
    return map;
  }, [products, store]);

  const manualValiditiesByProductId = useMemo(() => {
    const map = new Map<string, ValidityItem[]>();
    for (const v of validities) {
      if (v.quantity <= 0 || v.autoAvariaProcessed) continue;
      const key = v.productId || `manual-${v.id}`;
      const list = map.get(key);
      if (list) list.push(v);
      else map.set(key, [v]);
    }
    return map;
  }, [validities]);

  const conferredRowsByProductId = useMemo(() => {
    const map = new Map<string, ValidityCount[]>();
    if (!auditResults || auditResults.scope !== auditScope) return map;
    for (const count of auditResults.rows) {
      if (count.quantity <= 0) continue;
      const list = map.get(count.product_id);
      if (list) list.push(count);
      else map.set(count.product_id, [count]);
    }
    return map;
  }, [auditResults, auditScope]);

  // Consolida lotes conferidos + lotes manuais por produto
  const allEntries = useMemo<ValidityEntry[]>(() => {
    const allKeys = new Set<string>([
      ...Array.from(conferredRowsByProductId.keys()),
      ...Array.from(manualValiditiesByProductId.keys()),
    ]);

    const entries: ValidityEntry[] = [];

    for (const key of allKeys) {
      const confRows = (conferredRowsByProductId.get(key) || []).filter(r => r.quantity > 0);
      const manRows = (manualValiditiesByProductId.get(key) || []).filter(
        m => m.quantity > 0 && !m.autoAvariaProcessed
      );

      if (confRows.length === 0 && manRows.length === 0) continue;

      let product = productById.get(key);
      if (!product && manRows.length > 0) {
        const ref = manRows[0];
        const classified = autoClassifyProduct(ref.name);
        product = {
          id: ref.productId || key,
          name: ref.name,
          ean: '',
          category: 'MERCEARIA',
          department: classified.department,
          brand: classified.brand,
          stock: manRows.reduce((s, m) => s + m.quantity, 0),
          minStock: 10,
          price: ref.sellingPrice ?? 0,
          suggestedDiscountPrice: ref.suggestedDiscountPrice,
          discountPercentage: ref.discountPercentage,
          loja_id: store,
        };
      }
      if (!product) continue;

      const allDates = [
        ...confRows.map(r => ({ date: r.expires_on.slice(0, 10), qty: r.quantity })),
        ...manRows.map(m => ({ date: m.dueDate.slice(0, 10), qty: m.quantity })),
      ].sort((a, b) => getDaysUntilExpiry(a.date) - getDaysUntilExpiry(b.date));

      if (allDates.length === 0) continue;

      const nearestDate = allDates[0].date;
      const days = getDaysUntilExpiry(nearestDate);
      const semaphore = getSemaphoreStyle(days);
      const totalQuantity = allDates.reduce((sum, d) => sum + d.qty, 0);

      entries.push({
        product,
        conferredRows: [...confRows].sort((a, b) => a.expires_on.localeCompare(b.expires_on)),
        manualValidities: [...manRows].sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
        nearestDate,
        days,
        status: semaphore.level,
        totalQuantity,
        datesCount: allDates.length,
        batchLabel: manRows[0]?.batch,
        discountApplied: manRows.some(m => m.discountApplied),
      });
    }

    // Ordenação confirmada: Data mais próxima primeiro -> Maior quantidade para menor
    return entries.sort((a, b) => {
      if (a.days !== b.days) return a.days - b.days;
      return b.totalQuantity - a.totalQuantity;
    });
  }, [conferredRowsByProductId, manualValiditiesByProductId, productById, store]);

  // Move automaticamente produtos vencidos para Avaria (com trava anti-duplicidade) e notifica gestor/gerente
  useEffect(() => {
    if (!store || allEntries.length === 0) return;

    const expiredLots: Array<{
      product: Product;
      expiresOn: string;
      quantity: number;
      manualValidityId?: string;
    }> = [];

    for (const entry of allEntries) {
      for (const r of entry.conferredRows) {
        if (getDaysUntilExpiry(r.expires_on) < 0 && r.quantity > 0) {
          expiredLots.push({
            product: entry.product,
            expiresOn: r.expires_on,
            quantity: r.quantity,
          });
        }
      }
      for (const m of entry.manualValidities) {
        if (getDaysUntilExpiry(m.dueDate) < 0 && m.quantity > 0 && !m.autoAvariaProcessed) {
          expiredLots.push({
            product: entry.product,
            expiresOn: m.dueDate,
            quantity: m.quantity,
            manualValidityId: m.id,
          });
        }
      }
    }

    if (expiredLots.length === 0) return;

    void processExpiredProductsToAvaria(expiredLots).then(moved => {
      if (moved > 0) {
        setAutoMovedNotice(prev => prev + moved);
        loadConferredValidities();
      }
    });
  }, [store, allEntries, processExpiredProductsToAvaria, loadConferredValidities]);

  // Notifica sobre produtos próximos do vencimento (0-15 dias)
  useEffect(() => {
    const expiringSoon = allEntries
      .filter(e => e.days >= 0 && e.days <= 15 && e.totalQuantity > 0)
      .map(e => ({
        productName: e.product.name,
        daysRemaining: e.days,
        quantity: e.totalQuantity,
      }));

    if (expiringSoon.length > 0) {
      notifyExpiringProducts(expiringSoon);
    }
  }, [allEntries, notifyExpiringProducts]);

  // Filtra apenas ativos (itens vencidos vão direto para Avaria)
  const activeEntries = useMemo(
    () => allEntries.filter(e => e.days >= 0 && e.totalQuantity > 0),
    [allEntries]
  );

  const visibleEntries = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return activeEntries.filter(entry => {
      if (filter !== 'all' && entry.status !== filter) return false;
      if (!term) return true;
      const p = entry.product;
      return [
        p.name,
        p.ean,
        p.secondaryEan ?? '',
        p.reducedCode ?? '',
        p.supplierCode ?? '',
        p.category ?? '',
        p.brand ?? '',
        p.department ?? '',
        entry.batchLabel ?? '',
      ].some(val => val.toLowerCase().includes(term));
    });
  }, [activeEntries, filter, searchTerm]);

  const expiringUrgentCount = activeEntries.filter(e => e.days <= 5).length;
  const expiringWarningCount = activeEntries.filter(e => e.days > 5 && e.days <= 15).length;

  const liveSelectedProduct = selectedProductId
    ? productById.get(selectedProductId) || selectedFallbackProduct
    : null;

  const liveConferredRows = selectedProductId
    ? conferredRowsByProductId.get(selectedProductId) || []
    : [];

  const liveManualValidities = selectedProductId
    ? manualValiditiesByProductId.get(selectedProductId) || []
    : [];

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
            Ordenado pela data mais próxima e maior quantidade ({visibleEntries.length}{' '}
            {visibleEntries.length === 1 ? 'produto' : 'produtos'}). Toque em um item para editar preços, rebaixa e lotes.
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

      {/* Resumo de Alertas de Vencimento e Movimentação Automática para Avaria */}
      {(expiringUrgentCount > 0 || expiringWarningCount > 0) && (
        <div className="p-3 rounded-2xl border border-amber-300 bg-amber-50/80 text-xs text-amber-950 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Alerta de Validade:</strong>{' '}
              {expiringUrgentCount > 0 && `${expiringUrgentCount} em vermelho (0-5d)`}
              {expiringUrgentCount > 0 && expiringWarningCount > 0 && ' · '}
              {expiringWarningCount > 0 && `${expiringWarningCount} em amarelo (6-15d)`}.
            </span>
          </div>
          <span className="text-[11px] font-bold text-amber-800">
            Semáforo ativo nas bordas
          </span>
        </div>
      )}

      {autoMovedNotice > 0 && (
        <div className="p-3 rounded-2xl border border-rose-300 bg-rose-50 text-xs text-rose-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageX className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              <strong>{autoMovedNotice}</strong>{' '}
              {autoMovedNotice === 1 ? 'lote vencido foi movido' : 'lotes vencidos foram movidos'} automaticamente para{' '}
              <strong>Avarias</strong> com notificação enviada a Gestor e Gerente.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAutoMovedNotice(0)}
            className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer shrink-0"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Busca, Filtro por Semáforo e Scanner */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por produto, marca, categoria, EAN ou lote..."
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
            <option value="all">Todos os prazos</option>
            <option value="urgent">Vermelho (0-5 dias)</option>
            <option value="warning">Amarelo (6-15 dias)</option>
            <option value="ok">Verde (&gt; 15 dias)</option>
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

      {/* Lista de Produtos em Validade usando o MESMO ProductCard do Estoque */}
      <div className="space-y-2.5">
        {isLoadingList && visibleEntries.length === 0 && (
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

        {visibleEntries.map((entry) => (
          <ProductCard
            key={entry.product.id}
            product={entry.product}
            darkMode={darkMode}
            mode="validity"
            validityInfo={{
              expiringQuantity: entry.totalQuantity,
              nearestDateIso: entry.nearestDate,
              nearestDateLabel: formatDateLabel(entry.nearestDate),
              daysRemaining: entry.days,
              datesCount: entry.datesCount,
              batchLabel: entry.batchLabel,
              discountApplied: entry.discountApplied,
            }}
            onSelectProduct={(p) => {
              setSelectedProductId(p.id);
              setSelectedFallbackProduct(p);
            }}
          />
        ))}

        {!isLoadingList &&
          visibleEntries.length === 0 &&
          (!store || (auditResults?.scope === auditScope && !auditResults.error)) && (
            <div className="text-center py-12 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
              <Calendar className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Nenhum lote ativo encontrado</p>
              <p className="text-[11px] text-slate-400 mt-0.5">Tente alterar o filtro ou cadastre um novo lote.</p>
            </div>
          )}
      </div>

      {/* Modal de Lançamento de Novo Lote */}
      <NewValidityModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />

      {/* Modal Completo de Validade (Edição de Quantidade, Preço, Rebaixa e Múltiplas Validades) */}
      <ValidityDetailModal
        isOpen={Boolean(selectedProductId)}
        onClose={() => {
          setSelectedProductId(null);
          setSelectedFallbackProduct(null);
        }}
        product={liveSelectedProduct}
        conferredRows={liveConferredRows}
        manualValidities={liveManualValidities}
        onValidityChanged={() => {
          loadConferredValidities();
        }}
        onOpenEditProduct={(prod) => {
          setSelectedProductId(null);
          setSelectedFallbackProduct(null);
          setEditingProduct(prod);
        }}
      />

      {/* Modal de Ficha Completa do Produto */}
      <ProductDetailModal
        isOpen={Boolean(liveEditingProduct)}
        product={liveEditingProduct}
        onClose={() => setEditingProduct(null)}
      />
    </div>
  );
};
