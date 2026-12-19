import { ProductRadar } from './ProductRadar';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Search,
  Plus,
  Barcode,
  Package,
  AlertTriangle,
  FileSpreadsheet,
  ShieldCheck,
  Trash2,
  AlertCircle,
  RefreshCw,
  PackageX,
  ChartNoAxesCombined,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Product } from '../../types';
import { readValidityCounts, type ValidityCount } from '../../services/validityAudit';
import { NewProductModal } from '../modals/NewProductModal';
import { ImportSpreadsheetModal } from '../modals/ImportSpreadsheetModal';
import { ProductDetailModal } from '../modals/ProductDetailModal';
import { EstoqueAvariasTab } from './EstoqueAvariasTab';
import { EstoqueRupturasTab } from './EstoqueRupturasTab';
import { ProductCard } from '../common/ProductCard';
import { useDebounce } from '../../hooks/useDebounce';
import { getEncryptedCache, setEncryptedCache, invalidateStockCache } from '../../utils/encryptedCache';
import { fetchProductsByIdsFromSupabase, invalidateStoreSearchIndex, mapProductRow } from '../../services/supabaseService';
import { compileSearchEntry, scoreProductSearchMatch } from '../../utils/productSearch';
import { getDbClient } from '../../services/db/client';
import { autoClassifyProduct } from '../../utils/productCategorizer';
import { loadProductMetaMap } from '../../utils/productMetaStore';

const stockNameOrder = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export const EstoqueTab: React.FC = () => {
  const {
    products,
    validities,
    updateProductStock,
    setProductRebaixaStatus,
    removeProduct,
    darkMode,
    storeColor,
    openScanner,
    refreshDashboardSummary,
    dashboardSummary,
    mergeProductsInMemory,
    isSyncingWithDatabase,
    lastDatabaseSyncTime,
    avarias,
    operator,
    currentUser
  } = useApp();
  type SortOption = 'default' | 'qtd-asc' | 'name-asc';
  type MainTab = 'radar' | 'estoque' | 'avarias' | 'rupturas';

  // =========================================================================
  // INTERFACES DO ESTOQUE: Estoque | Avarias | Rupturas
  // =========================================================================
  const [mainTab, setMainTab] = useState<MainTab>('estoque');

  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 200);

  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSpreadsheetModalOpen, setIsSpreadsheetModalOpen] = useState(false);

  // Modal de Detalhes e Edição Concorrente de Produto
  const [selectedProductForDetail, setSelectedProductForDetail] = useState<Product | null>(null);

  // Modal de Confirmação de Remoção de Produto
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);

  // =========================================================================
  // ESTADO DE PAGINAÇÃO CONTÍNUA (50 itens por bloco) E CACHE CRIPTOGRAFADO (4h)
  // =========================================================================
  const [catalog, setStockItems] = useState<Product[]>([]);
  const snapshot = useRef<{ items: Product[]; cursor: string } | null>(null);
  const [page, setPage] = useState(0);

  const [isLoadingInitial, setIsLoadingInitial] = useState(false);
  const isLoadingMore: boolean = false;
  const [isFromEncryptedCache, setIsFromEncryptedCache] = useState(false);
  const [cacheTimestamp, setCacheTimestamp] = useState<number | null>(null);
  const [stockError, setStockError] = useState<'initial' | 'more' | null>(null);
  const stockRequest = useRef<AbortController | null>(null);


  const activeLojaId = currentUser?.loja_id || operator?.loja_id || '';
  const codigoFornecedorPromotor = currentUser?.cargo?.toLowerCase() === 'promotor' ? (currentUser.codigo_fornecedor?.trim() || '') : undefined;
  // Perfil de promotor: código vinculado à conta, sem digitação manual.
  // O cadastro no banco é a fonte de verdade caso a sessão local esteja desatualizada.
  const [supplierCodeFromAccount, setSupplierCodeFromAccount] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSupplierCodeFromAccount(null);
    if (currentUser?.cargo?.toLowerCase() !== 'promotor') return;
    import('../../services/db/client').then(async ({ getDbClient }) => {
      const db = getDbClient();
      if (!db) return;
      const { data: identity } = await db.auth.getUser();
      if (!identity.user || cancelled) return;
      const { data: account, error } = await db.from('usuarios')
        .select('codigo_fornecedor,loja_id,ativo')
        .eq('auth_user_id', identity.user.id).maybeSingle();
      if (!cancelled && !error && account?.ativo && account.loja_id === activeLojaId) {
        setSupplierCodeFromAccount(String(account.codigo_fornecedor || '').trim());
      }
    }).catch(error => console.warn('Falha ao recuperar fornecedor do promotor:', error));
    return () => { cancelled = true; };
  }, [currentUser?.cargo, currentUser?.id, activeLojaId]);
  const effectiveSupplierCode = currentUser?.cargo === 'promotor'
    ? (supplierCodeFromAccount ?? codigoFornecedorPromotor ?? '')
    : undefined;
  // Matrículas de promotor no formato NOME-CODIGO (ex.: PEPSI-1565)
  // permitem recuperar a marca quando o código do fornecedor muda.
  const nomeFornecedorPromotor = currentUser?.cargo === 'promotor'
    ? (currentUser.matricula || '').replace(/[-_ ]?\d+$/, '').replace(/[-_]+$/, '').trim()
    : '';
  const cacheKey = `${activeLojaId}_${JSON.stringify([
    currentUser?.id, currentUser?.cargo, currentUser?.setor, effectiveSupplierCode,
    nomeFornecedorPromotor, 'local-catalog-v1',
  ])}`;

  // 1. Contagem leve de produtos em ruptura (vinda do resumo SQL sem baixar todo o catálogo)
  const ruptureCount = useMemo(() => dashboardSummary.ruptureCount || products.filter(p => p.stock <= p.minStock || p.stock === 0).length, [dashboardSummary.ruptureCount, products]);

  // Catálogo único por usuário/loja/escopo. RLS continua sendo a autoridade.
  const allowed = useCallback((p: Product) =>
    p.loja_id === activeLojaId &&
    (['TODOS', 'GERAL'].includes((currentUser?.setor || '').toUpperCase()) ||
      (p.category || '').toUpperCase() === (currentUser?.setor || '').toUpperCase()) &&
    (effectiveSupplierCode === undefined ||
      (Boolean(effectiveSupplierCode) && p.supplierCode?.trim() === effectiveSupplierCode) ||
      (Boolean(nomeFornecedorPromotor) && p.name?.toLocaleLowerCase('pt-BR').includes(nomeFornecedorPromotor.toLocaleLowerCase('pt-BR')))),
    [activeLojaId, currentUser?.setor, effectiveSupplierCode, nomeFornecedorPromotor]);

  const loadInitialData = useCallback(async (forceRefresh = false) => {
    if (!activeLojaId || !currentUser?.id || stockRequest.current) return;
    const db = getDbClient();
    if (!db) return;
    const controller = new AbortController();
    stockRequest.current = controller;
    setStockError(null);
    setIsLoadingInitial(!snapshot.current);
    const publish = (items: Product[], cursor: string) => {
      if (controller.signal.aborted) return;
      snapshot.current = { items, cursor };
      setStockItems(items);
      setCacheTimestamp(Date.now());
      void setEncryptedCache(cacheKey, snapshot.current);
    };
    try {
      if (!snapshot.current && !forceRefresh) {
        const cached = await getEncryptedCache<{ items: Product[]; cursor: string }>(cacheKey);
        if (controller.signal.aborted) return;
        if (cached && Array.isArray(cached.data.items) && typeof cached.data.cursor === 'string' && Boolean(cached.data.cursor) && cached.data.items.every(allowed)) {
          snapshot.current = cached.data;
          setStockItems(cached.data.items);
          setCacheTimestamp(cached.timestamp);
          setIsFromEncryptedCache(true);
          setIsLoadingInitial(false);
        }
      }
      // Usa o relógio do servidor, não o relógio do dispositivo.
      const { data: head, error: headError } = await db.from('logs_alteracoes_geral')
        .select('alterado_em').eq('loja_id', activeLojaId).eq('tabela', 'produtos')
        .order('alterado_em', { ascending: false }).limit(1).abortSignal(controller.signal);
      if (headError) throw headError;
      const cursor = head?.[0]?.alterado_em || '1970-01-01T00:00:00Z';
      if (!snapshot.current || forceRefresh) {
        const items: Product[] = [];
        let lastId: string | undefined;
        while (true) {
          let query = db.from('produtos').select('id,nome,codigo_barras,codigo_barras_secundario,plu,codigo_fornecedor,setor,departamento,quantidade,data_vencimento,loja_id,is_encrypted,ciphertext,iv,is_locked_for_edit,locked_by,locked_at,criado_em,catalog_brand,expiry_review,last_stock_import')
            .eq('loja_id', activeLojaId).order('id', { ascending: true }).limit(500);
          if (lastId !== undefined) query = query.gt('id', lastId);
          const { data, error } = await query.abortSignal(controller.signal);
          if (error) throw error;
          if (controller.signal.aborted) return;
          const rows = data || [];
          items.push(...rows.map(row => mapProductRow(row, activeLojaId)).filter(allowed));
          if (rows.length < 500) break;
          lastId = String(rows[rows.length - 1].id);
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        mergeProductsInMemory(items);
        publish(items, cursor);
      } else if (cursor !== snapshot.current.cursor) {
        const { data: logs, error } = await db.from('logs_alteracoes_geral')
          .select('registro_id,alterado_em').eq('loja_id', activeLojaId).eq('tabela', 'produtos')
          .gte('alterado_em', snapshot.current.cursor).lte('alterado_em', cursor)
          .order('alterado_em', { ascending: true }).limit(1000).abortSignal(controller.signal);
        if (error) throw error;
        if ((logs || []).length >= 1000) {
          // Não avança um cursor truncado: reconciliação completa no próximo ciclo.
          snapshot.current = null;
          void setEncryptedCache(cacheKey, { items: [], cursor: '' });
          return;
        }
        const ids = [...new Set((logs || []).map(l => String(l.registro_id)))];
        const changed = await fetchProductsByIdsFromSupabase(activeLojaId, ids, controller.signal);
        if (controller.signal.aborted) return;
        const next = new Map(snapshot.current.items.map(p => [p.id, p]));
        ids.forEach(id => next.delete(id));
        changed.filter(allowed).forEach(p => next.set(p.id, p));
        mergeProductsInMemory(changed.filter(allowed));
        publish([...next.values()], cursor);
      }
    } catch (error) {
      if (!controller.signal.aborted) { console.warn('Sincronização do estoque:', error); setStockError('initial'); }
    } finally {
      if (stockRequest.current === controller) {
        stockRequest.current = null;
        if (!controller.signal.aborted) setIsLoadingInitial(false);
      }
    }
  }, [activeLojaId, currentUser?.id, cacheKey, allowed]);

  useEffect(() => {
    snapshot.current = null;
    setStockItems([]);
    setPage(0);
    setIsFromEncryptedCache(false);
    void loadInitialData();
    const sync = () => { if (document.visibilityState === 'visible' && navigator.onLine) void loadInitialData(); };
    const timer = window.setInterval(sync, 45000 + Math.floor(Math.random() * 15000));
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stockRequest.current?.abort();
      stockRequest.current = null;
      window.clearInterval(timer);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [loadInitialData]);

  const validityScope = JSON.stringify([activeLojaId, currentUser?.id, currentUser?.setor, currentUser?.cargo]);
  const [conferredValidity, setConferredValidity] = useState<{ scope: string; rows: ValidityCount[] } | null>(null);

  useEffect(() => {
    if (!activeLojaId || !currentUser?.id) return;
    let active = true;
    void readValidityCounts(activeLojaId)
      .then(rows => {
        if (active) setConferredValidity({ scope: validityScope, rows });
      })
      .catch(error => console.warn('Falha ao carregar validades conferidas do estoque:', error));
    return () => { active = false; };
  }, [activeLojaId, currentUser?.id, validityScope]);

  const nearestExpiry = useMemo(() => {
    const dates = new Map<string, number>();
    const include = (id: string, value?: string) => {
      const date = Date.parse(value?.slice(0, 10) ?? '');
      if (Number.isFinite(date) && date < (dates.get(id) ?? Infinity)) dates.set(id, date);
    };
    for (const product of catalog) {
      include(product.id, product.data_vencimento);
      include(product.id, product.expirationDate);
    }
    for (const validity of validities) {
      if (validity.productId && validity.quantity > 0 && !validity.autoAvariaProcessed) {
        include(validity.productId, validity.dueDate);
      }
    }
    if (conferredValidity?.scope === validityScope) {
      for (const row of conferredValidity.rows) {
        if (row.quantity > 0) include(row.product_id, row.expires_on);
      }
    }
    return dates;
  }, [catalog, validities, conferredValidity, validityScope]);

  const searchIndex = useMemo(
    () => catalog.filter(allowed).map(p => ({ p, compiled: compileSearchEntry(p) })),
    [catalog, allowed],
  );
  const [sectorFilter,setSectorFilter] = useState('');
  const stockedSectors = useMemo(()=>Array.from(new Set(searchIndex.filter(({p})=>p.stock>0).map(({p})=>p.category.trim().toUpperCase()).filter(Boolean))).sort(),[searchIndex]);
  const activeSectorFilter = stockedSectors.includes(sectorFilter)?sectorFilter:'';
  const ranked = useMemo(() => {
    const term = debouncedSearchTerm.trim();
    const entries = searchIndex
      .filter(({ p, compiled }) => (!activeSectorFilter || p.category.trim().toUpperCase()===activeSectorFilter) && (!term || scoreProductSearchMatch(p, term, compiled) > 0))
      .map(({ p }) => p);
    const compareName = (a: Product, b: Product) => stockNameOrder.compare(a.name, b.name);
    const compareStock = (a: Product, b: Product) => a.stock - b.stock || compareName(a, b);
    if (sortBy === 'name-asc') return entries.sort(compareName);
    if (sortBy === 'qtd-asc') return entries.sort(compareStock);
    return entries.sort((a, b) => {
      const aExpiry = nearestExpiry.get(a.id) ?? Infinity;
      const bExpiry = nearestExpiry.get(b.id) ?? Infinity;
      if (aExpiry !== bExpiry) return aExpiry - bExpiry;
      const aRupture = a.stock <= a.minStock || a.stock === 0;
      const bRupture = b.stock <= b.minStock || b.stock === 0;
      return Number(bRupture) - Number(aRupture) || compareStock(a, b);
    });
  }, [searchIndex, debouncedSearchTerm, nearestExpiry, sortBy, activeSectorFilter]);
  useEffect(() => setPage(0), [debouncedSearchTerm, sortBy, activeSectorFilter]);
  const totalCount = ranked.length;
  const stockItems = useMemo(() => ranked.slice(0, (page + 1) * 50), [ranked, page]);
  const hasMore = stockItems.length < totalCount;
  const loadMoreItems = useCallback(() => setPage(p => p + 1), []);

  // Observer do elemento sentinela no fim da lista
  const observerTargetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const currentTarget = observerTargetRef.current;
    if (!currentTarget) return;

    const observer = new IntersectionObserver(
      entries => {
        if (entries[0].isIntersecting && !stockError && hasMore && !isLoadingMore && !isLoadingInitial) {
          loadMoreItems();
        }
      },
      { threshold: 0.1, rootMargin: '250px' }
    );

    observer.observe(currentTarget);

    return () => {
      observer.unobserve(currentTarget);
    };
  }, [hasMore, isLoadingMore, isLoadingInitial, loadMoreItems, stockError, mainTab]);

  const handleScanForSearch = () => {
    openScanner((scannedEan) => {
      setSearchTerm(scannedEan);
    });
  };

  const handleUpdateStock = (id: string, update: { delta?: number; exact?: number }) => {
    setStockItems(prev =>
      prev.map(p => {
        if (p.id !== id) return p;
        let newStock = p.stock;
        if (typeof update.exact === 'number') newStock = Math.max(0, update.exact);
        else if (typeof update.delta === 'number') newStock = Math.max(0, p.stock + (update.delta || 0));
        return { ...p, stock: newStock };
      })
    );
    updateProductStock(id, update);
    invalidateStockCache(activeLojaId);
  };

  const handleToggleRebaixa = (product: Product) => {
    const { id, name, rebaixaStatus } = product;
    if (rebaixaStatus === 'confirmed' && !window.confirm(`Cancelar a rebaixa de "${name}"?`)) return;

    const nextStatus: Product['rebaixaStatus'] = rebaixaStatus === 'confirmed'
      ? undefined
      : rebaixaStatus === 'pending' ? 'confirmed' : 'pending';
    setProductRebaixaStatus(id, nextStatus);
    const updateStatus = (items: Product[]) =>
      items.map(item => item.id === id ? { ...item, rebaixaStatus: nextStatus } : item);
    setStockItems(updateStatus);
    if (snapshot.current) {
      snapshot.current = { ...snapshot.current, items: updateStatus(snapshot.current.items) };
    }
  };

  const handleConfirmDelete = () => {
    if (productToDelete) {
      setStockItems(prev => prev.filter(p => p.id !== productToDelete.id));

      removeProduct(productToDelete.id);
      invalidateStockCache(activeLojaId);
      setProductToDelete(null);
    }
  };

  const handleManualSync = async () => {
    invalidateStockCache(activeLojaId);
    invalidateStoreSearchIndex(activeLojaId);
    await Promise.all([refreshDashboardSummary(), loadInitialData(true)]);
  };

  // Classificação automática de marca e categoria comercial + hidratação de preços salvos
  const classificationCache = useRef(new Map<string, ReturnType<typeof autoClassifyProduct>>());
  useEffect(() => { classificationCache.current.clear(); }, [activeLojaId]);
  const enrichedStockItems = useMemo(() => {
    const metaMap = activeLojaId ? loadProductMetaMap(activeLojaId) : {};
    return stockItems.map(item => {
      const meta = metaMap[item.id];
      const key = JSON.stringify([item.name, meta?.department || item.department, meta?.brand || item.brand]);
      let classified = classificationCache.current.get(key);
      if (!classified) {
        classified = autoClassifyProduct(item.name, meta?.department || item.department, meta?.brand || item.brand);
        if (classificationCache.current.size >= 20000) classificationCache.current.clear();
        classificationCache.current.set(key, classified);
      }
      return {
        ...item,
        price: typeof meta?.price === 'number' && meta.price >= 0 ? meta.price : item.price,
        suggestedDiscountPrice:
          typeof meta?.suggestedDiscountPrice === 'number'
            ? meta.suggestedDiscountPrice
            : item.suggestedDiscountPrice,
        discountPercentage:
          typeof meta?.discountPercentage === 'number'
            ? meta.discountPercentage
            : item.discountPercentage,
        rebaixaStatus: meta?.rebaixaStatus || item.rebaixaStatus,
        brand: meta?.brand || item.brand || classified.brand,
        department: meta?.department || item.department || classified.department,
      };
    });
  }, [stockItems, activeLojaId]);


  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: storeColor }}
              aria-hidden="true"
            />
            <h2 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
              {mainTab === 'radar' && 'Inteligência de Produtos'}
              {mainTab === 'estoque' && 'Consulta de Estoque'}
              {mainTab === 'avarias' && 'Avarias do Estoque'}
              {mainTab === 'rupturas' && 'Controle de Rupturas'}
            </h2>
            {isFromEncryptedCache ? (
              <span
                className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1"
                title={`Cache criptografado (AES-GCM com expiração de 4h). Salvo às ${cacheTimestamp ? new Date(cacheTimestamp).toLocaleTimeString('pt-BR') : ''}`}
              >
                <ShieldCheck className="w-3 h-3 text-emerald-500" /> Cache Seguro (4h)
              </span>
            ) : lastDatabaseSyncTime ? (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20" title={`Sincronizado com Supabase às ${lastDatabaseSyncTime}`}>
                🟢 Nuvem {lastDatabaseSyncTime}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {mainTab === 'estoque' &&
              `Localização em gôndola, saldos e consulta de código EAN-13 (${totalCount || dashboardSummary.totalProductsCount || products.length} itens no banco | Exibindo ${stockItems.length}).`}
            {mainTab === 'avarias' &&
              'Perdas, quebras e trocas registradas no estoque para reduzir o desperdício.'}
            {mainTab === 'rupturas' &&
              'Produtos zerados ou no limite de segurança que precisam de reposição imediata.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleManualSync}
            disabled={isSyncingWithDatabase || isLoadingInitial}
            className="border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-200 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            title="Atualizar produtos do banco de dados na nuvem"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${isSyncingWithDatabase || isLoadingInitial ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{isSyncingWithDatabase || isLoadingInitial ? 'Sincronizando...' : 'Sincronizar'}</span>
          </button>
          {mainTab === 'estoque' && (
            <>
              <button
                onClick={() => setIsSpreadsheetModalOpen(true)}
                className="border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                title="Importar planilha Excel ou CSV"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Importar Planilha</span>
              </button>
              <button
                onClick={() => setIsModalOpen(true)}
                className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Produto</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* =====================================================================
          SWITCHER DAS INTERFACES DO ESTOQUE
          Estoque (verde) | Avarias (vermelho) | Rupturas (laranja)
      ===================================================================== */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => setMainTab('estoque')}
          className={`px-3 py-3 rounded-2xl text-left transition-all cursor-pointer border ${
            mainTab === 'estoque'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25 ring-2 ring-emerald-500/30'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750'
          }`}
        >
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 shrink-0" />
            <span className="text-xs font-black truncate">Estoque</span>
          </div>
          <div
            className={`text-[10px] font-bold mt-0.5 ${
              mainTab === 'estoque' ? 'text-emerald-100' : 'text-slate-400'
            }`}
          >
            {totalCount > 0 ? totalCount : (dashboardSummary.totalProductsCount || products.length)} {(totalCount || dashboardSummary.totalProductsCount || products.length) === 1 ? 'item' : 'itens'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMainTab('avarias')}
          className={`px-3 py-3 rounded-2xl text-left transition-all cursor-pointer border ${
            mainTab === 'avarias'
              ? 'bg-rose-600 text-white shadow-md shadow-rose-600/25 ring-2 ring-rose-500/30'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750'
          }`}
        >
          <div className="flex items-center gap-2">
            <PackageX className="w-4 h-4 shrink-0" />
            <span className="text-xs font-black truncate">Avarias</span>
          </div>
          <div
            className={`text-[10px] font-bold mt-0.5 ${
              mainTab === 'avarias' ? 'text-rose-100' : 'text-slate-400'
            }`}
          >
            {avarias.length} {avarias.length === 1 ? 'registro' : 'registros'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMainTab('rupturas')}
          className={`px-3 py-3 rounded-2xl text-left transition-all cursor-pointer border ${
            mainTab === 'rupturas'
              ? 'bg-orange-500 text-white shadow-md shadow-orange-500/25 ring-2 ring-orange-400/40'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="text-xs font-black truncate">Rupturas</span>
          </div>
          <div
            className={`text-[10px] font-bold mt-0.5 ${
              mainTab === 'rupturas' ? 'text-orange-100' : 'text-slate-400'
            }`}
          >
            {ruptureCount} {ruptureCount === 1 ? 'crítico' : 'críticos'}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('radar')}
          className={`px-3 py-3 rounded-2xl text-left transition-all cursor-pointer border ${
            mainTab === 'radar'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25 ring-2 ring-emerald-500/30'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750'
          }`}
        >
          <div className="flex items-center gap-2">
            <ChartNoAxesCombined className="w-4 h-4 shrink-0" />
            <span className="text-xs font-black truncate">Inteligência</span>
          </div>
          <div className={`text-[10px] font-bold mt-0.5 ${mainTab === 'radar' ? 'text-emerald-100' : 'text-slate-400'}`}>
            Análise de giro e vendas
          </div>
        </button>
      </div>

      {mainTab==='radar' && <ProductRadar store={activeLojaId} products={searchIndex.map(x=>x.p)}/>}
      {mainTab === 'estoque' && (
        <>
      {/* Dica de Uso de Gestos */}
      <div className="px-3.5 py-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
        <span>💡 Gestos: <strong>arraste para a direita</strong> para marcar, confirmar ou cancelar a rebaixa, ou <strong>arraste para a esquerda</strong> (ou pressione) para remover.</span>
      </div>

      {stockedSectors.length>0 && ['TODOS','GERAL'].includes((currentUser?.setor||'').toUpperCase()) && <label className="flex items-center gap-2 text-xs font-bold">Setor
        <select value={activeSectorFilter} onChange={e=>setSectorFilter(e.target.value)} className="rounded-xl border bg-white p-2 dark:bg-slate-800"><option value="">Todos os setores</option>{stockedSectors.map(name=><option key={name}>{name}</option>)}</select></label>}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por nome, EAN, cód. reduzido ou fornecedor..."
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
          {/* Seletor de Ordenação */}
          <div className="relative flex-1 sm:flex-initial">
            <select
              aria-label="Ordenação do estoque"
              value={sortBy}
              onChange={e => setSortBy(e.target.value as SortOption)}
              className={`w-full sm:w-auto px-3.5 py-2.5 rounded-2xl text-xs font-bold border transition focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer ${
                darkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-200'
                  : 'bg-white dark:bg-slate-900 border-slate-200 text-slate-700'
              }`}
            >
              <option value="default">Padrão · Validade e ruptura</option>
              <option value="name-asc">Nome (A–Z)</option>
              <option value="qtd-asc">Estoque do menor para o maior</option>
            </select>
          </div>

          <button
            onClick={handleScanForSearch}
            className={`p-2.5 rounded-2xl border transition flex items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer ${
              darkMode
                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                : 'bg-white dark:bg-slate-900 border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="Bipar código de barras com Barcode Detector API"
          >
            <Barcode className="w-5 h-5 text-emerald-500" />
            <span className="hidden sm:inline">Bipar</span>
          </button>
        </div>
      </div>

          {/* Cards de Produtos com Suporte a Rolagem Contínua (50 itens por bloco), Press/Long-Press e Swipe */}
          <div className="space-y-2.5">
            {stockError && (
              <div role="alert" className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>Não foi possível carregar {stockError === 'more' ? 'mais produtos' : 'o estoque'}.</span>
                <button type="button" className="font-bold text-emerald-600" onClick={() => {
                  if (stockError === 'more') void loadMoreItems();
                  else void loadInitialData();
                }}>Tentar novamente</button>
              </div>
            )}
            {isLoadingInitial && stockItems.length === 0 ? (
              <div className="text-center py-16 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 space-y-3">
                <RefreshCw className="w-8 h-8 text-emerald-500 animate-spin mx-auto" />
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Carregando produtos do banco de dados...
                </p>
                <p className="text-[11px] text-slate-400">
                  Carregando apenas os produtos necessários.
                </p>
              </div>
            ) : enrichedStockItems.length === 0 && stockError ? null : enrichedStockItems.length === 0 ? (
              <div className="text-center py-12 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
                <Package className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Nenhum produto encontrado</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Tente buscar por outro nome ou código.</p>
              </div>
            ) : (
              <>
                {enrichedStockItems.map(product => (
                  <div key={product.id} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 140px' }}>
                  <ProductCard
                    key={product.id}
                    product={product}
                    darkMode={darkMode}
                    mode="stock"
                    onUpdateStock={handleUpdateStock}
                    onToggleRebaixa={handleToggleRebaixa}
                    onRequestDelete={(p) => setProductToDelete(p)}
                    onSelectProduct={(p) => setSelectedProductForDetail(p)}
                  />
                  </div>
                ))}

                {/* Elemento de carregamento de rolagem contínua (loop visual de ~1 segundo a cada 50 itens) */}
                {isLoadingMore && (
                  <div className="py-6 flex flex-col items-center justify-center gap-2 animate-in fade-in duration-300">
                    <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-bold shadow-xs">
                      <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
                      <span>Carregando mais 50 produtos...</span>
                    </div>
                    <p className="text-[10px] text-slate-400 font-mono">
                      Rolagem contínua • Lote: {stockItems.length} a {Math.min(totalCount, stockItems.length + 50)} de {totalCount}
                    </p>
                  </div>
                )}

                {/* Sentinela invisível para o IntersectionObserver disparar a próxima página */}
                <div ref={observerTargetRef} className="h-6 w-full" aria-hidden="true" />

                {/* Indicador de fim de rolagem */}
                {!hasMore && stockItems.length > 0 && !isLoadingMore && (
                  <div className="py-4 text-center text-[11px] font-bold text-slate-400 border-t border-slate-100 dark:border-slate-800/60">
                    ✓ Todos os {totalCount} produtos foram carregados no estoque
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* INTERFACE DE AVARIAS (VERMELHO) */}
      {mainTab === 'avarias' && <EstoqueAvariasTab />}

      {/* INTERFACE DE RUPTURAS (LARANJA) */}
      {mainTab === 'rupturas' && <EstoqueRupturasTab />}

      {/* Modal de Confirmação de Exclusão de Produto */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                  Remover Produto do Estoque?
                </h3>
                <p className="text-xs text-slate-400">Esta ação é irreversível.</p>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs space-y-1">
              <p className="font-black text-slate-800 dark:text-slate-100">{productToDelete.name}</p>
              <div className="text-[11px] text-slate-400 font-mono flex items-center gap-2">
                <span>EAN: {productToDelete.ean}</span>
                <span>• Saldo: {productToDelete.stock} un</span>
              </div>
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                Setor: {productToDelete.category}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition shadow-md shadow-rose-600/20 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Sim, Remover Produto</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <NewProductModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          loadInitialData();
        }}
      />
      <ImportSpreadsheetModal
        isOpen={isSpreadsheetModalOpen}
        onClose={() => {
          setIsSpreadsheetModalOpen(false);
          loadInitialData();
        }}
      />
      <ProductDetailModal
        isOpen={Boolean(selectedProductForDetail)}
        product={selectedProductForDetail}
        onClose={() => {
          setSelectedProductForDetail(null);
          loadInitialData();
        }}
      />
    </div>
  );
};

