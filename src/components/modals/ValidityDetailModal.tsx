import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Calendar,
  Barcode,
  Tag,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Percent,
  Plus,
  Save,
  RefreshCw,
} from 'lucide-react';
import { Product, UrgencyStatus, ValidityItem } from '../../types';
import { formatValidityDate, type ValidityCount } from '../../services/validityAudit';
import { useApp } from '../../context/AppContext';
import {
  calculateProgressiveMarkdown,
  describeDaysRemaining,
  getDaysUntilExpiry,
  getSemaphoreStyle,
} from '../../utils/validityUtils';
import { autoClassifyProduct } from '../../utils/productCategorizer';
import { triggerScanBeep } from '../../utils/haptics';

export interface ValidityDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product | null;
  conferredRows: ValidityCount[];
  manualValidities: ValidityItem[];
  onOpenEditProduct: (product: Product) => void;
  onValidityChanged?: () => void;
}

const formatDisplayDate = (isoDate: string): string => {
  if (!isoDate) return '—';
  return isoDate.includes('-') ? formatValidityDate(isoDate.slice(0, 10)) : isoDate;
};

interface UnifiedLot {
  key: string;
  source: 'conferred' | 'manual';
  manualId?: string;
  batchLabel?: string;
  expiresOn: string;
  quantity: number;
  days: number;
  discountApplied?: boolean;
}

export const ValidityDetailModal: React.FC<ValidityDetailModalProps> = ({
  isOpen,
  onClose,
  product,
  conferredRows,
  manualValidities,
  onOpenEditProduct,
  onValidityChanged,
}) => {
  const {
    darkMode,
    updateProductDetails,
    saveConferredValidity,
    updateValidityItem,
    addValidity,
  } = useApp();

  const unifiedLots = useMemo<UnifiedLot[]>(() => {
    const list: UnifiedLot[] = [];
    for (const row of conferredRows) {
      if (row.quantity <= 0) continue;
      list.push({
        key: `conf-${row.expires_on}`,
        source: 'conferred',
        expiresOn: row.expires_on.slice(0, 10),
        quantity: row.quantity,
        days: getDaysUntilExpiry(row.expires_on),
      });
    }
    for (const m of manualValidities) {
      if (m.quantity <= 0 || m.autoAvariaProcessed) continue;
      list.push({
        key: `man-${m.id}`,
        source: 'manual',
        manualId: m.id,
        batchLabel: m.batch,
        expiresOn: m.dueDate.slice(0, 10),
        quantity: m.quantity,
        days: getDaysUntilExpiry(m.dueDate),
        discountApplied: m.discountApplied,
      });
    }
    return list.sort((a, b) => a.days - b.days || b.quantity - a.quantity);
  }, [conferredRows, manualValidities]);

  const totalExpiringQty = unifiedLots.reduce((sum, lot) => sum + lot.quantity, 0);
  const nearestLot = unifiedLots[0] || null;
  const nearestDate = nearestLot?.expiresOn || '';
  const nearestDays = nearestLot ? nearestLot.days : 999;

  // Estados de edição de quantidade vencendo, preço de venda e preço sugerido de rebaixa
  const [selectedLotKey, setSelectedLotKey] = useState<string>('');
  const [editLotQty, setEditLotQty] = useState<string>('1');
  const [editSellingPrice, setEditSellingPrice] = useState<string>('0.00');
  const [editSuggestedPrice, setEditSuggestedPrice] = useState<string>('0.00');
  const [manualPriceEdited, setManualPriceEdited] = useState(false);

  // Estados para adicionar nova data de validade ao mesmo produto
  const [newValidityDate, setNewValidityDate] = useState('');
  const [newValidityQty, setNewValidityQty] = useState('1');
  const [newValidityBatch, setNewValidityBatch] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isAddingLot, setIsAddingLot] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const first = unifiedLots[0];
    setSelectedLotKey(first?.key || '');
    setEditLotQty(String(first?.quantity ?? 1));

    const initialPrice = product?.price ?? manualValidities[0]?.sellingPrice ?? 0;
    setEditSellingPrice(initialPrice > 0 ? initialPrice.toFixed(2) : '');

    const storedSuggested =
      product?.suggestedDiscountPrice ?? manualValidities[0]?.suggestedDiscountPrice;
    if (storedSuggested && storedSuggested > 0) {
      setEditSuggestedPrice(storedSuggested.toFixed(2));
      setManualPriceEdited(true);
    } else if (initialPrice > 0) {
      const calc = calculateProgressiveMarkdown(
        initialPrice,
        first?.days ?? 15,
        first?.quantity ?? 1,
        product?.costPrice
      );
      setEditSuggestedPrice(calc.suggestedPrice.toFixed(2));
      setManualPriceEdited(false);
    } else {
      setEditSuggestedPrice('');
      setManualPriceEdited(false);
    }

    setNewValidityDate('');
    setNewValidityQty('1');
    setNewValidityBatch('');
    setFeedbackMsg(null);
  }, [isOpen, product?.id]);

  // Atualiza quantidade editável quando o usuário escolhe outro lote
  const activeLot = unifiedLots.find(l => l.key === selectedLotKey) || nearestLot;
  const activeDays = activeLot?.days ?? nearestDays;
  const parsedQty = Math.max(0, parseInt(editLotQty, 10) || 0);
  const parsedSellingPrice = Math.max(0, parseFloat(editSellingPrice.replace(',', '.')) || 0);
  const parsedSuggestedPrice = Math.max(0, parseFloat(editSuggestedPrice.replace(',', '.')) || 0);

  const autoRecommendation = useMemo(() => {
    return calculateProgressiveMarkdown(
      parsedSellingPrice,
      activeDays,
      parsedQty || totalExpiringQty || 1,
      product?.costPrice
    );
  }, [parsedSellingPrice, activeDays, parsedQty, totalExpiringQty, product?.costPrice]);

  // Recalcula sugestão em tempo real se usuário ainda não travou valor customizado
  useEffect(() => {
    if (!isOpen || manualPriceEdited) return;
    if (parsedSellingPrice > 0) {
      setEditSuggestedPrice(autoRecommendation.suggestedPrice.toFixed(2));
    }
  }, [isOpen, manualPriceEdited, autoRecommendation.suggestedPrice, parsedSellingPrice]);

  if (!isOpen) return null;

  const displayName = product?.name || manualValidities[0]?.name || 'Produto em Validade';
  const semaphore = getSemaphoreStyle(nearestDays);
  const classified = autoClassifyProduct(displayName, product?.department, product?.brand);
  const displayBrand = product?.brand || classified.brand;
  const displayCategory = product?.department || classified.department;

  const discountPercentPreview =
    parsedSellingPrice > 0 && parsedSuggestedPrice > 0 && parsedSuggestedPrice < parsedSellingPrice
      ? Math.round(((parsedSellingPrice - parsedSuggestedPrice) / parsedSellingPrice) * 100)
      : autoRecommendation.discountPercent;

  const handleSelectLot = (lot: UnifiedLot) => {
    setSelectedLotKey(lot.key);
    setEditLotQty(String(lot.quantity));
    setManualPriceEdited(false);
  };

  const handleRecalculateSuggestion = () => {
    setManualPriceEdited(false);
    if (parsedSellingPrice > 0) {
      const calc = calculateProgressiveMarkdown(
        parsedSellingPrice,
        activeDays,
        parsedQty || 1,
        product?.costPrice
      );
      setEditSuggestedPrice(calc.suggestedPrice.toFixed(2));
    }
  };

  const handleSavePricingAndQuantity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedbackMsg(null);
    try {
      // 1. Atualiza quantidade do lote selecionado
      if (activeLot) {
        if (activeLot.source === 'manual' && activeLot.manualId) {
          updateValidityItem(activeLot.manualId, {
            quantity: parsedQty,
            sellingPrice: parsedSellingPrice,
            suggestedDiscountPrice: parsedSuggestedPrice,
            discountPercentage: discountPercentPreview,
            discountApplied: parsedSuggestedPrice > 0 && parsedSuggestedPrice < parsedSellingPrice,
          });
        } else if (product) {
          await saveConferredValidity(product.id, activeLot.expiresOn, parsedQty, false);
        }
      }

      // 2. Atualiza preço de venda, preço sugerido de rebaixa e status de rebaixa no produto
      if (product) {
        await updateProductDetails(product.id, {
          price: parsedSellingPrice,
          suggestedDiscountPrice: parsedSuggestedPrice > 0 ? parsedSuggestedPrice : undefined,
          discountPercentage: discountPercentPreview > 0 ? discountPercentPreview : undefined,
          rebaixaStatus:
            parsedSuggestedPrice > 0 && parsedSuggestedPrice < parsedSellingPrice
              ? 'confirmed'
              : product.rebaixaStatus,
        });
      }

      triggerScanBeep(true);
      setFeedbackMsg('Quantidade, preço de venda e rebaixa salvos com sucesso!');
      onValidityChanged?.();
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddNewValidityDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newValidityDate) return;
    const qty = Math.max(1, parseInt(newValidityQty, 10) || 1);
    setIsAddingLot(true);
    setFeedbackMsg(null);
    try {
      const targetProductId = product?.id || manualValidities[0]?.productId || '';
      const cleanBatch = newValidityBatch.trim().toUpperCase();

      if (cleanBatch || !product) {
        const diffDays = getDaysUntilExpiry(newValidityDate);
        const status: UrgencyStatus = diffDays <= 5 ? 'urgent' : diffDays <= 15 ? 'warning' : 'ok';
        addValidity({
          productId: targetProductId,
          name: displayName,
          batch: cleanBatch || `LOT-${newValidityDate.replace(/-/g, '')}`,
          dueDate: newValidityDate,
          quantity: qty,
          status,
          sellingPrice: parsedSellingPrice > 0 ? parsedSellingPrice : product?.price,
          suggestedDiscountPrice: parsedSuggestedPrice > 0 ? parsedSuggestedPrice : undefined,
          discountPercentage: discountPercentPreview > 0 ? discountPercentPreview : undefined,
        });
      } else {
        await saveConferredValidity(targetProductId, newValidityDate, qty, true);
      }

      triggerScanBeep(true);
      setNewValidityDate('');
      setNewValidityQty('1');
      setNewValidityBatch('');
      setFeedbackMsg(`Nova validade (${formatDisplayDate(newValidityDate)} · ${qty} un) adicionada!`);
      onValidityChanged?.();
    } finally {
      setIsAddingLot(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={displayName}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl rounded-3xl shadow-2xl p-5 sm:p-6 max-h-[92vh] flex flex-col ${
          semaphore.borderClass
        } ${darkMode ? 'bg-slate-900' : 'bg-white'}`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${semaphore.iconBgClass}`}>
              <Calendar className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-base sm:text-lg text-slate-900 dark:text-white leading-tight break-words">
                  {displayName}
                </h3>
                <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${semaphore.badgeClass}`}>
                  {semaphore.label}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                {product ? `EAN: ${product.ean || '—'} · ` : ''}
                {displayBrand} · {displayCategory}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo com rolagem */}
        <div className="py-4 overflow-y-auto flex-1 space-y-4 text-xs">
          {feedbackMsg && (
            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}

          {/* Grid de Métricas */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Saldo Estoque</span>
              <span className="text-xl font-black text-slate-900 dark:text-white tabular-nums mt-0.5 block">
                {product ? `${product.stock} un` : `${totalExpiringQty} un`}
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
              <span className="text-[10px] uppercase font-bold text-emerald-700 block">Qtd. em Validade</span>
              <span className="text-xl font-black text-emerald-700 tabular-nums mt-0.5 block">
                {totalExpiringQty} un
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Preço Atual</span>
              <span className="text-lg font-black text-slate-900 dark:text-white tabular-nums mt-0.5 block">
                R$ {parsedSellingPrice.toFixed(2)}
              </span>
            </div>

            <div className={`p-3 rounded-2xl border ${semaphore.badgeClass}`}>
              <span className="text-[10px] uppercase font-bold block opacity-85">Próx. Vencimento</span>
              <span className="text-sm font-black tabular-nums mt-1 block">
                {nearestDate ? formatDisplayDate(nearestDate) : '—'}
              </span>
              {nearestDate && (
                <span className="text-[10px] font-semibold block mt-0.5">
                  {describeDaysRemaining(nearestDays)}
                </span>
              )}
            </div>
          </div>

          {/* Edição de Quantidade Vencendo, Preço de Venda e Preço Sugerido de Rebaixa */}
          <form
            onSubmit={handleSavePricingAndQuantity}
            className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                <Tag className="w-4 h-4 text-amber-500" />
                Edição de Validade, Preço & Rebaixa
              </h4>
              {activeLot && (
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  Lote selecionado: {formatDisplayDate(activeLot.expiresOn)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                  Qtd. Vencendo (un)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editLotQty}
                  onChange={(e) => setEditLotQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-slate-900 dark:text-white tabular-nums"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                  Preço de Venda (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={editSellingPrice}
                  onChange={(e) => setEditSellingPrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-emerald-700 tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-bold text-amber-700 uppercase">
                    Rebaixa Sugerida (R$)
                  </label>
                  <button
                    type="button"
                    onClick={handleRecalculateSuggestion}
                    className="text-[10px] font-bold text-emerald-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                    title="Recalcular automaticamente conforme dias restantes e quantidade"
                  >
                    <RefreshCw className="w-3 h-3" /> Recalcular
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={editSuggestedPrice}
                  onChange={(e) => {
                    setManualPriceEdited(true);
                    setEditSuggestedPrice(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-amber-400 bg-amber-50/50 font-black text-amber-800 tabular-nums"
                />
              </div>
            </div>

            {parsedSellingPrice > 0 && (
              <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2 text-[11px] text-amber-900">
                <span className="flex items-center gap-1.5 font-semibold">
                  <Percent className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  Desconto progressivo de <strong>-{discountPercentPreview}%</strong> calculado para escoar{' '}
                  <strong className="tabular-nums">{parsedQty || totalExpiringQty || 1} un</strong> antes do vencimento ({describeDaysRemaining(activeDays)}).
                </span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-amber-950 font-black text-xs shadow-sm flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Salvando...' : 'Salvar Qtd, Preço & Rebaixa'}</span>
              </button>
            </div>
          </form>

          {/* Lista de Múltiplas Datas de Validade + Adicionar Nova Validade */}
          <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                <Clock className="w-4 h-4 text-emerald-600" />
                Validades deste Produto ({unifiedLots.length})
              </h4>
              <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                Total: {totalExpiringQty} un
              </span>
            </div>

            {unifiedLots.length > 0 ? (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                {unifiedLots.map((lot) => {
                  const lotSem = getSemaphoreStyle(lot.days);
                  const isSelected = activeLot?.key === lot.key;
                  return (
                    <button
                      type="button"
                      key={lot.key}
                      onClick={() => handleSelectLot(lot)}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition cursor-pointer ${
                        isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Calendar className={`w-4 h-4 shrink-0 ${lotSem.textClass}`} />
                        <div>
                          <div className="font-mono font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{formatDisplayDate(lot.expiresOn)}</span>
                            {lot.batchLabel && (
                              <span className="text-[10px] font-sans text-slate-500">· Lote {lot.batchLabel}</span>
                            )}
                          </div>
                          <div className={`text-[11px] font-semibold ${lotSem.textClass}`}>
                            {describeDaysRemaining(lot.days)} · {isSelected ? 'Selecionado para edição' : 'Toque para editar'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-sm font-black text-slate-900 dark:text-white tabular-nums">
                          {lot.quantity}
                        </span>{' '}
                        <span className="text-[11px] text-slate-500">un</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400 italic">Nenhuma data de validade ativa para este produto.</p>
            )}

            {/* Formulário rápido para adicionar nova validade no mesmo produto */}
            <form onSubmit={handleAddNewValidityDate} className="pt-2 border-t border-slate-200/70 space-y-2">
              <p className="text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                + Adicionar outra validade neste produto
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="date"
                  required
                  value={newValidityDate}
                  onChange={(e) => setNewValidityDate(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                />
                <input
                  type="number"
                  min={1}
                  required
                  placeholder="Qtd."
                  value={newValidityQty}
                  onChange={(e) => setNewValidityQty(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold tabular-nums"
                />
                <input
                  type="text"
                  placeholder="Lote (opcional)"
                  value={newValidityBatch}
                  onChange={(e) => setNewValidityBatch(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={isAddingLot || !newValidityDate}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isAddingLot ? 'Adicionando...' : 'Adicionar'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Identificação Completa do Produto */}
          {product ? (
            <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-3">
              <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                <Barcode className="w-4 h-4 text-emerald-500" />
                Identificação & Classificação Automática
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Código EAN Principal</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{product.ean || '—'}</span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Marca Detectada</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">{displayBrand}</span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Categoria Automática</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">{displayCategory}</span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Setor / Localização</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {product.category} · {product.location || `Gôndola - ${product.category}`}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Lote manual sem produto vinculado no catálogo carregado.</span>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Fechar
          </button>

          {product && (
            <button
              type="button"
              onClick={() => onOpenEditProduct(product)}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md flex items-center gap-1.5 transition cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              <span>Ficha Completa do Produto</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
