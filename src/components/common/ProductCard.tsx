import React, { useState, useRef } from 'react';
import {
  Plus,
  Minus,
  AlertTriangle,
  Lock,
  Trash2,
  X,
  Tag,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { Product } from '../../types';
import { autoClassifyProduct } from '../../utils/productCategorizer';
import {
  calculateProgressiveMarkdown,
  describeDaysRemaining,
  getSemaphoreStyle,
} from '../../utils/validityUtils';

export interface ProductCardValidityInfo {
  expiringQuantity: number;
  nearestDateIso: string;
  nearestDateLabel: string;
  daysRemaining: number;
  datesCount: number;
  batchLabel?: string;
  discountApplied?: boolean;
}

export interface ProductCardProps {
  product: Product;
  darkMode: boolean;
  mode?: 'stock' | 'validity';
  validityInfo?: ProductCardValidityInfo;
  onUpdateStock?: (id: string, update: { delta?: number }) => void;
  onToggleRebaixa?: (product: Product) => void;
  onRequestDelete?: (product: Product) => void;
  onSelectProduct: (product: Product) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  darkMode,
  mode = 'stock',
  validityInfo,
  onUpdateStock,
  onToggleRebaixa,
  onRequestDelete,
  onSelectProduct,
}) => {
  const [isRedDeleteMode, setIsRedDeleteMode] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const startXRef = useRef(0);
  const currentXRef = useRef(0);
  const dragOffsetRef = useRef(0);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const movedRef = useRef(false);

  const allowSwipeAndDelete = mode === 'stock' && Boolean(onRequestDelete);

  const startLongPress = (clientX: number) => {
    movedRef.current = false;
    startXRef.current = clientX;
    currentXRef.current = clientX;
    dragOffsetRef.current = 0;

    if (!allowSwipeAndDelete) return;
    longPressTimerRef.current = setTimeout(() => {
      if (!movedRef.current) {
        setIsRedDeleteMode(true);
      }
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const applySwipeAction = (offset: number) => {
    if (offset >= 65 && onToggleRebaixa) {
      onToggleRebaixa(product);
    } else if (offset <= -65 && allowSwipeAndDelete && onRequestDelete) {
      onRequestDelete(product);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    startLongPress(touch.clientX);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    const diff = touch.clientX - startXRef.current;
    currentXRef.current = touch.clientX;

    if (Math.abs(diff) > 10) {
      movedRef.current = true;
      cancelLongPress();
      if (!allowSwipeAndDelete && diff < 0) return;
      if (!onToggleRebaixa && diff > 0) return;
      setIsDragging(true);
      const clamped = Math.max(allowSwipeAndDelete ? -130 : 0, Math.min(onToggleRebaixa ? 130 : 0, diff));
      dragOffsetRef.current = clamped;
      setDragOffset(clamped);
    }
  };

  const handleTouchEnd = () => {
    cancelLongPress();
    setIsDragging(false);
    applySwipeAction(dragOffsetRef.current);
    dragOffsetRef.current = 0;
    setDragOffset(0);
    startXRef.current = 0;
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    startLongPress(e.clientX);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (startXRef.current === 0) return;
    const diff = e.clientX - startXRef.current;
    if (Math.abs(diff) > 10) {
      movedRef.current = true;
      cancelLongPress();
      if (!allowSwipeAndDelete && diff < 0) return;
      if (!onToggleRebaixa && diff > 0) return;
      setIsDragging(true);
      const clamped = Math.max(allowSwipeAndDelete ? -130 : 0, Math.min(onToggleRebaixa ? 130 : 0, diff));
      dragOffsetRef.current = clamped;
      setDragOffset(clamped);
    }
  };

  const handleMouseUp = () => {
    cancelLongPress();
    if (startXRef.current !== 0 && isDragging) {
      applySwipeAction(dragOffsetRef.current);
    }
    setIsDragging(false);
    dragOffsetRef.current = 0;
    setDragOffset(0);
    startXRef.current = 0;
  };

  const handleCardClick = () => {
    if (isRedDeleteMode && onRequestDelete) {
      onRequestDelete(product);
    }
  };

  const isLow = product.stock <= product.minStock;
  const isRebaixaPending = product.rebaixaStatus === 'pending';
  const isRebaixaConfirmed = product.rebaixaStatus === 'confirmed';

  // Classificação automática de marca e categoria comercial sem preenchimento manual
  const classified = autoClassifyProduct(product.name, product.department, product.brand);
  const resolvedBrand = product.brand || classified.brand;
  const resolvedDepartment = product.department || classified.department;

  const semaphore = validityInfo ? getSemaphoreStyle(validityInfo.daysRemaining) : null;

  // Cálculo automático de preço sugerido de rebaixa em validade (se preço de venda > 0)
  const autoMarkdown =
    validityInfo && product.price > 0
      ? calculateProgressiveMarkdown(
          product.price,
          validityInfo.daysRemaining,
          validityInfo.expiringQuantity,
          product.costPrice
        )
      : null;

  const effectiveSuggestedPrice =
    product.suggestedDiscountPrice && product.suggestedDiscountPrice > 0
      ? product.suggestedDiscountPrice
      : autoMarkdown?.suggestedPrice || 0;

  const effectiveDiscountPercent =
    product.discountPercentage && product.discountPercentage > 0
      ? product.discountPercentage
      : autoMarkdown?.discountPercent || 0;

  const cardBorderAndBg = product.expiryReview ? "border-rose-400 bg-rose-50/60 dark:bg-rose-950/20" : mode === "stock" && product.stock === 0 ? "border-slate-300 bg-slate-100 dark:bg-slate-800" : semaphore
    ? `${semaphore.borderClass} ${
        isRebaixaConfirmed
          ? 'bg-amber-50/70'
          : darkMode
          ? 'bg-slate-800/90'
          : semaphore.surfaceTintClass
      }`
    : isRebaixaPending
    ? 'animate-rebaixa-blink border-amber-400'
    : isRebaixaConfirmed
    ? 'bg-amber-50/70 border-amber-300'
    : darkMode
    ? 'bg-slate-800/90 border-slate-700'
    : 'bg-white dark:bg-slate-900 border-slate-200';

  return (
    <div className="relative overflow-hidden rounded-2xl select-none group">
      {/* Fundo Revelado no Arrastar: Esquerda->Direita (Rebaixa) | Direita->Esquerda (Excluir) */}
      {(onToggleRebaixa || allowSwipeAndDelete) && (
        <div
          className={`absolute inset-0 rounded-2xl flex items-center justify-between px-6 font-black text-xs shadow-inner ${
            dragOffset >= 0 ? 'bg-amber-400 text-amber-950' : 'bg-rose-600 text-white'
          }`}
        >
          <div className="flex items-center gap-2">
            <Tag className="w-5 h-5" />
            <span>{isRebaixaConfirmed ? 'Cancelar rebaixa' : isRebaixaPending ? 'Confirmar rebaixa' : 'Marcar rebaixa'}</span>
          </div>
          {allowSwipeAndDelete && onRequestDelete && (
            <div
              onClick={() => onRequestDelete(product)}
              className="flex items-center gap-2 cursor-pointer"
            >
              <span>Remover Produto</span>
              <Trash2 className="w-5 h-5 animate-bounce" />
            </div>
          )}
        </div>
      )}

      {/* Cartão do Produto (Frente) */}
      {isRedDeleteMode && allowSwipeAndDelete && onRequestDelete ? (
        <div
          onClick={handleCardClick}
          className="relative p-5 rounded-2xl bg-rose-600 border-2 border-rose-500 text-white shadow-xl flex flex-col items-center justify-center text-center cursor-pointer transition-all animate-in zoom-in-95 duration-200"
          title="Clique para remover este produto do estoque"
        >
          <div className="w-12 h-12 rounded-full bg-white dark:bg-slate-900/20 flex items-center justify-center mb-2 shadow-inner group-hover:scale-110 transition-transform">
            <Trash2 className="w-6 h-6 text-white" />
          </div>
          <h4 className="font-black text-sm tracking-tight">{product.name}</h4>
          <p className="text-xs text-rose-100 font-semibold mt-0.5">
            Clique para confirmar a exclusão deste produto
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsRedDeleteMode(false);
              }}
              className="px-3 py-1 rounded-xl bg-white dark:bg-slate-900/20 hover:bg-white dark:bg-slate-900/30 text-white text-[11px] font-bold transition flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Cancelar
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDelete(product);
              }}
              className="px-3.5 py-1 rounded-xl bg-white dark:bg-slate-900 text-rose-700 hover:bg-rose-50 text-[11px] font-black transition shadow-sm flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Excluir Agora
            </button>
          </div>
        </div>
      ) : (
        <div
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          style={{
            transform: `translateX(${dragOffset}px)`,
            transition: isDragging ? 'none' : 'transform 0.25s ease-out',
          }}
          onClick={() => {
            if (!movedRef.current && Math.abs(dragOffset) < 5) {
              onSelectProduct(product);
            }
          }}
          className={`relative p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer ${cardBorderAndBg} shadow-xs hover:shadow-md transition-all active:scale-[0.99]`}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">{product.name}</h4>
              {mode === 'stock' && product.lastStockImport && <span className="text-[10px] px-2 py-0.5 rounded-md font-bold bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                {({new:'Novo',in:'Aumento',out:'Redução',restocked:'Reabastecido',unchanged:'Sem alteração',zeroed:'Zerado',still_zero:'Sem estoque',baseline:'Saldo inicial'} as Record<string,string>)[product.lastStockImport.movement] || 'Importado'}
                {product.lastStockImport.previous !== null && product.lastStockImport.current !== product.lastStockImport.previous && ' · '+(product.lastStockImport.current-product.lastStockImport.previous>0?'+':'')+(product.lastStockImport.current-product.lastStockImport.previous)}
              </span>}
              {semaphore && (
                <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold border ${semaphore.badgeClass}`}>
                  {semaphore.label}
                </span>
              )}
              {isRebaixaPending && (
                <span className="bg-amber-400 text-amber-950 text-[10px] px-2 py-0.5 rounded-md font-black uppercase tracking-wide border border-amber-500 flex items-center gap-1 animate-pulse">
                  <Tag className="w-3 h-3" /> rebaixa
                </span>
              )}
              {(isRebaixaConfirmed || validityInfo?.discountApplied) && (
                <span className="bg-amber-500/15 text-amber-800 text-[10px] px-2 py-0.5 rounded-md font-black uppercase tracking-wide border border-amber-500/30 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-amber-600" /> rebaixa confirmada
                </span>
              )}
              {product.isLockedForEdit && (
                <span className="bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10px] px-2 py-0.5 rounded-md font-bold border border-amber-500/30 flex items-center gap-1">
                  <Lock className="w-3 h-3 text-amber-500" /> Em edição ({product.lockedBy || 'outro operador'})
                </span>
              )}
              {isLow && (
                <span className="bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10px] px-2 py-0.5 rounded-md font-bold border border-amber-500/20 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 text-amber-500" /> Ruptura Iminente
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono">
              <span>EAN: {product.ean || '—'}</span>
              {product.secondaryEan && (
                <span className="text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-1.5 py-0.5 rounded">
                  2º EAN: {product.secondaryEan}
                </span>
              )}
              {product.reducedCode && <span>• Reduzido: {product.reducedCode}</span>}
              {product.supplierCode && <span>• Forn: {product.supplierCode}</span>}
              {validityInfo?.batchLabel && <span>• Lote: {validityInfo.batchLabel}</span>}
              <span>
                •{' '}
                <span className="font-sans text-slate-500 dark:text-slate-400 font-medium">
                  {resolvedBrand} · {resolvedDepartment} · {product.location || `Gôndola - ${product.category}`}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <p className="font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                R$ {(product.price ?? 0).toFixed(2)}
              </p>

              {validityInfo && (
                <>
                  {effectiveSuggestedPrice > 0 && (
                    <span className="font-bold text-amber-700 tabular-nums flex items-center gap-1">
                      <Tag className="w-3 h-3" />
                      Rebaixa sugerida: R$ {effectiveSuggestedPrice.toFixed(2)}
                      {effectiveDiscountPercent > 0 ? ` (-${effectiveDiscountPercent}%)` : ''}
                    </span>
                  )}
                  <span className={`font-extrabold tabular-nums flex items-center gap-1 ${semaphore?.textClass || 'text-slate-600'}`}>
                    <Calendar className="w-3.5 h-3.5" />
                    Próx. venc.: {validityInfo.nearestDateLabel} ({describeDaysRemaining(validityInfo.daysRemaining)})
                    {validityInfo.datesCount > 1 ? ` · ${validityInfo.datesCount} validades` : ''}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100 dark:border-slate-700/60 shrink-0">
            <div className="text-left sm:text-right">
              <div
                className={`text-base font-black tabular-nums ${
                  validityInfo
                    ? semaphore?.textClass || 'text-slate-800'
                    : isLow
                    ? 'text-amber-500'
                    : 'text-slate-800 dark:text-slate-100'
                }`}
              >
                {validityInfo ? validityInfo.expiringQuantity : product.stock}{' '}
                <span className="text-[10px] font-normal text-slate-400">un</span>
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums">
                {validityInfo
                  ? `Estoque: ${product.stock} un`
                  : `Mínimo: ${product.minStock} un`}
              </div>
            </div>

            {product.expiryReview && <div className="text-xs font-bold text-rose-600 dark:text-rose-300">Vencidos: {product.expiryReview.expired} · Disponível estimado: {Math.max(0,product.stock-product.expiryReview.reserved)} · Aprovação pendente</div>}
            {mode === 'stock' && onUpdateStock && (
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-750 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateStock(product.id, { delta: -1 });
                  }}
                  className="w-7 h-7 rounded-lg bg-white dark:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-slate-600 transition shadow-xs"
                  title="Dar baixa em 1 unidade"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateStock(product.id, { delta: 1 });
                  }}
                  className="w-7 h-7 rounded-lg bg-white dark:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-slate-600 transition shadow-xs"
                  title="Repor 1 unidade"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {allowSwipeAndDelete && onRequestDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDelete(product);
                }}
                className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition"
                title="Pressione ou arraste para excluir, ou clique aqui"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
