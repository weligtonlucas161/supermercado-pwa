export type SemaphoreLevel = 'expired' | 'urgent' | 'warning' | 'ok';

export interface SemaphoreStyle {
  level: SemaphoreLevel;
  label: string;
  borderClass: string;
  surfaceTintClass: string;
  textClass: string;
  badgeClass: string;
  iconBgClass: string;
}

export function getDaysUntilExpiry(isoDate: string): number {
  if (!isoDate) return 999;
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length === 3 && parts.every(n => Number.isFinite(n))) {
    const targetUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    const today = new Date();
    const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((targetUtc - todayUtc) / 86400000);
  }
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 999;
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((parsed - todayUtc) / 86400000);
}

/**
 * Sistema de semáforo conforme faixas confirmadas:
 * - < 0d: Vencido (enviar automaticamente para avaria)
 * - 0 a 5d: Vermelho (Crítico)
 * - 6 a 15d: Amarelo (Atenção)
 * - > 15d: Verde (Regular)
 */
export function getSemaphoreStyle(daysRemaining: number): SemaphoreStyle {
  if (daysRemaining < 0) {
    return {
      level: 'expired',
      label: `Vencido há ${Math.abs(daysRemaining)}d`,
      borderClass: 'border-2 border-rose-700',
      surfaceTintClass: 'bg-rose-50/70',
      textClass: 'text-rose-700',
      badgeClass: 'bg-rose-600/15 text-rose-800 border-rose-600/30',
      iconBgClass: 'bg-rose-600/15 text-rose-700',
    };
  }
  if (daysRemaining <= 5) {
    return {
      level: 'urgent',
      label: daysRemaining === 0 ? 'Vence hoje (0d)' : `Vermelho (${daysRemaining}d)`,
      borderClass: 'border-2 border-rose-500',
      surfaceTintClass: 'bg-rose-50/40',
      textClass: 'text-rose-600',
      badgeClass: 'bg-rose-500/15 text-rose-700 border-rose-500/30',
      iconBgClass: 'bg-rose-500/15 text-rose-600',
    };
  }
  if (daysRemaining <= 15) {
    return {
      level: 'warning',
      label: `Amarelo (${daysRemaining}d)`,
      borderClass: 'border-2 border-amber-400',
      surfaceTintClass: 'bg-amber-50/40',
      textClass: 'text-amber-700',
      badgeClass: 'bg-amber-500/15 text-amber-800 border-amber-500/30',
      iconBgClass: 'bg-amber-500/15 text-amber-600',
    };
  }
  return {
    level: 'ok',
    label: `Verde (${daysRemaining}d)`,
    borderClass: 'border-2 border-emerald-500',
    surfaceTintClass: 'bg-white',
    textClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30',
    iconBgClass: 'bg-emerald-500/15 text-emerald-600',
  };
}

export function describeDaysRemaining(days: number): string {
  if (days < 0) return `Vencido há ${Math.abs(days)} ${Math.abs(days) === 1 ? 'dia' : 'dias'}`;
  if (days === 0) return 'Vence hoje';
  if (days === 1) return 'Vence amanhã';
  return `Vence em ${days} dias`;
}

/**
 * Desconto progressivo baseado em dias restantes e volume em estoque/vencendo
 * para acelerar o escoamento antes do prazo de validade.
 */
export function calculateProgressiveMarkdown(
  sellingPrice: number,
  daysRemaining: number,
  expiringQuantity: number,
  costPrice?: number
): { suggestedPrice: number; discountPercent: number } {
  const basePrice = Number.isFinite(sellingPrice) && sellingPrice > 0 ? sellingPrice : 0;
  if (basePrice <= 0) {
    return { suggestedPrice: 0, discountPercent: 0 };
  }

  // Fator temporal (urgência até o vencimento)
  let timePercent = 5;
  if (daysRemaining <= 0) timePercent = 50;
  else if (daysRemaining <= 2) timePercent = 40;
  else if (daysRemaining <= 5) timePercent = 30;
  else if (daysRemaining <= 10) timePercent = 20;
  else if (daysRemaining <= 15) timePercent = 12;

  // Fator de volume (quanto maior a quantidade, mais agressiva a rebaixa para girar todo o lote)
  const qty = Math.max(1, Math.round(expiringQuantity || 1));
  let volumePercent = 0;
  if (qty >= 50) volumePercent = 18;
  else if (qty >= 25) volumePercent = 12;
  else if (qty >= 10) volumePercent = 7;
  else if (qty >= 5) volumePercent = 3;

  const discountPercent = Math.min(70, Math.max(5, timePercent + volumePercent));
  let rawSuggested = basePrice * (1 - discountPercent / 100);

  // Piso de segurança caso haja preço de custo informado
  if (costPrice && costPrice > 0 && costPrice < basePrice) {
    const floor = Math.max(0.05, costPrice * 0.85);
    rawSuggested = Math.max(rawSuggested, floor);
  }

  // Arredonda para múltiplos de R$ 0,05 para preço de gôndola realista
  const rounded = Math.max(0.05, Math.round(rawSuggested * 20) / 20);
  const actualPercent = Math.round(((basePrice - rounded) / basePrice) * 100);

  return {
    suggestedPrice: Number(rounded.toFixed(2)),
    discountPercent: Math.max(0, Math.min(95, actualPercent)),
  };
}
