import React from 'react';
import {
  X,
  Calendar,
  Package,
  Barcode,
  Tag,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Percent,
} from 'lucide-react';
import { Product, ValidityItem } from '../../types';
import { formatValidityDate, type ValidityCount } from '../../services/validityAudit';
import { useApp } from '../../context/AppContext';

export interface ValidityDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product | null;
  conferredRows: ValidityCount[];
  manualValidities: ValidityItem[];
  onOpenEditProduct: (product: Product) => void;
}

const getDaysDiffFromIso = (isoDate: string): number => {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 999;
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((parsed - todayUtc) / 86400000);
};

const formatDisplayDate = (isoDate: string): string => {
  if (!isoDate) return '—';
  return isoDate.includes('-') ? formatValidityDate(isoDate.slice(0, 10)) : isoDate;
};

const describeDaysRemaining = (days: number): string => {
  if (days < 0) return `Vencido há ${Math.abs(days)} ${Math.abs(days) === 1 ? 'dia' : 'dias'}`;
  if (days === 0) return 'Vence hoje';
  if (days === 1) return 'Vence amanhã';
  return `Vence em ${days} dias`;
};

export const ValidityDetailModal: React.FC<ValidityDetailModalProps> = ({
  isOpen,
  onClose,
  product,
  conferredRows,
  manualValidities,
  onOpenEditProduct,
}) => {
  const { applyDiscount, toggleProductRebaixa, darkMode } = useApp();

  if (!isOpen) return null;

  const displayName = product?.name || manualValidities[0]?.name || 'Produto em Validade';
  const conferredTotal = conferredRows.reduce((sum, r) => sum + r.quantity, 0);
  const manualTotal = manualValidities.reduce((sum, v) => sum + v.quantity, 0);

  const allIsoDates = [
    ...conferredRows.map(r => r.expires_on),
    ...manualValidities.map(v => v.dueDate),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  const nearestDate = allIsoDates[0] || '';
  const nearestDays = nearestDate ? getDaysDiffFromIso(nearestDate) : 999;

  const statusMeta =
    nearestDays < 0
      ? {
          label: 'Vencido',
          badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
          iconWrap: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
          textClass: 'text-rose-600 dark:text-rose-400',
        }
      : nearestDays < 5
      ? {
          label: 'Crítico (< 5d)',
          badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
          iconWrap: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
          textClass: 'text-rose-600 dark:text-rose-400',
        }
      : nearestDays < 15
      ? {
          label: 'Atenção (< 15d)',
          badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
          iconWrap: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
          textClass: 'text-amber-600 dark:text-amber-400',
        }
      : {
          label: 'Regular',
          badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
          iconWrap: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
          textClass: 'text-emerald-600 dark:text-emerald-400',
        };

  const isRebaixaPending = product?.rebaixaStatus === 'pending';
  const isRebaixaConfirmed = product?.rebaixaStatus === 'confirmed';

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
        className={`w-full max-w-2xl border rounded-3xl shadow-2xl p-5 sm:p-6 max-h-[92vh] flex flex-col ${
          darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${statusMeta.iconWrap}`}>
              <Calendar className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-base sm:text-lg text-slate-900 dark:text-white leading-tight break-words">
                  {displayName}
                </h3>
                <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${statusMeta.badgeClass}`}>
                  {statusMeta.label}
                </span>
                {isRebaixaConfirmed && (
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 border border-amber-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-amber-600" /> Rebaixa Confirmada
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                {product
                  ? `EAN: ${product.ean || '—'}${product.secondaryEan ? ` · 2º EAN: ${product.secondaryEan}` : ''}${product.category ? ` · ${product.category}` : ''}`
                  : manualValidities[0]
                  ? `Lote manual: ${manualValidities[0].batch}`
                  : 'Produto conferido em validade'}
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
          {/* Grid de Métricas */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Saldo Estoque</span>
              <span className="text-xl font-black text-slate-900 dark:text-white tabular-nums mt-0.5 block">
                {product ? `${product.stock} un` : `${manualTotal} un`}
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Estoque Mínimo</span>
              <span className="text-xl font-black text-slate-900 dark:text-white tabular-nums mt-0.5 block">
                {product ? `${product.minStock} un` : '—'}
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
              <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-300 block">
                Qtd. Conferida
              </span>
              <span className="text-xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5 block">
                {conferredTotal > 0 ? `${conferredTotal} un` : `${manualTotal} un`}
              </span>
            </div>

            <div className={`p-3 rounded-2xl border ${statusMeta.badgeClass}`}>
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

          {/* Validades Conferidas na Auditoria */}
          {conferredRows.length > 0 && (
            <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                  <Clock className="w-4 h-4 text-emerald-600" />
                  Datas Conferidas na Auditoria
                </h4>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {conferredRows.length} {conferredRows.length === 1 ? 'data' : 'datas'} · {conferredTotal} un
                </span>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                {conferredRows.map((row) => {
                  const rowDays = getDaysDiffFromIso(row.expires_on);
                  const rowTone =
                    rowDays < 5
                      ? 'text-rose-600 dark:text-rose-400'
                      : rowDays < 15
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400';

                  return (
                    <div
                      key={row.expires_on}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Calendar className={`w-4 h-4 shrink-0 ${rowTone}`} />
                        <div>
                          <div className="font-mono font-bold text-slate-900 dark:text-white">
                            {formatDisplayDate(row.expires_on)}
                          </div>
                          <div className={`text-[11px] font-semibold ${rowTone}`}>
                            {describeDaysRemaining(rowDays)}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-sm font-black text-slate-900 dark:text-white tabular-nums">
                          {row.quantity}
                        </span>{' '}
                        <span className="text-[11px] text-slate-500">un</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Lotes Manuais Vinculados */}
          {manualValidities.length > 0 && (
            <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                  <Tag className="w-4 h-4 text-amber-500" />
                  Lotes Lançados Manualmente
                </h4>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {manualValidities.length} {manualValidities.length === 1 ? 'lote' : 'lotes'}
                </span>
              </div>

              <div className="space-y-2">
                {manualValidities.map((v) => {
                  const vDays = getDaysDiffFromIso(v.dueDate);
                  return (
                    <div
                      key={v.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            Lote {v.batch}
                          </span>
                          {v.discountApplied && (
                            <span className="text-[10px] font-bold bg-emerald-500/10 text-emerald-700 px-1.5 py-0.5 rounded border border-emerald-500/20 flex items-center gap-0.5">
                              <Percent className="w-2.5 h-2.5" /> Remarcado (-30%)
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Vence em <strong className="font-mono text-slate-700 dark:text-slate-200">{formatDisplayDate(v.dueDate)}</strong> · {describeDaysRemaining(vDays)} · {v.quantity} un
                        </p>
                      </div>

                      {!v.discountApplied && v.status === 'urgent' && (
                        <button
                          type="button"
                          onClick={() => applyDiscount(v.id, 30)}
                          className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 shrink-0 transition cursor-pointer"
                        >
                          <Tag className="w-3.5 h-3.5" /> Aplicar -30%
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Informações Completas do Produto */}
          {product ? (
            <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 space-y-3">
              <h4 className="font-extrabold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                <Barcode className="w-4 h-4 text-emerald-500" />
                Identificação & Detalhes do Produto
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Código EAN Principal</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{product.ean || '—'}</span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">2º Código de Barras</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {product.secondaryEan || 'Não cadastrado'}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Código Reduzido (PLU)</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {product.reducedCode || 'Não informado'}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Código do Fornecedor</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {product.supplierCode || 'Não informado'}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Setor da Loja</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">{product.category || 'MERCEARIA'}</span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Localização na Loja</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {product.location || `Gôndola - ${product.category || 'MERCEARIA'}`}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Preço de Venda</span>
                  <span className="font-extrabold text-emerald-600 dark:text-emerald-400">
                    R$ {(product.price ?? 0).toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Lote manual sem produto vinculado no catálogo carregado.</span>
            </div>
          )}
        </div>

        {/* Rodapé de Ações */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Fechar
          </button>

          {product && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => toggleProductRebaixa(product.id)}
                className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition cursor-pointer ${
                  isRebaixaConfirmed
                    ? 'bg-amber-500/15 text-amber-800 border-amber-500/30 hover:bg-amber-500/25'
                    : isRebaixaPending
                    ? 'bg-amber-400 text-amber-950 border-amber-500 hover:bg-amber-500'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>
                  {isRebaixaConfirmed
                    ? 'Rebaixa Confirmada'
                    : isRebaixaPending
                    ? 'Confirmar Rebaixa'
                    : 'Marcar Rebaixa'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenEditProduct(product)}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md flex items-center gap-1.5 transition cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
                <span>Editar Produto</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
