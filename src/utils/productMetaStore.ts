export interface ProductLocalMeta {
  price?: number;
  suggestedDiscountPrice?: number;
  discountPercentage?: number;
  brand?: string;
  department?: string;
  rebaixaStatus?: 'pending' | 'confirmed';
}

const META_PREFIX = 'superpwa_product_meta_';
const EXPIRED_LOCKS_PREFIX = 'superpwa_expired_avaria_locks_';
const ROLE_NOTIFS_PREFIX = 'superpwa_role_notifications_';

function metaStorageKey(lojaId: string): string {
  return `${META_PREFIX}${lojaId || 'default'}`;
}

function locksStorageKey(lojaId: string): string {
  return `${EXPIRED_LOCKS_PREFIX}${lojaId || 'default'}`;
}

function roleNotifsStorageKey(lojaId: string): string {
  return `${ROLE_NOTIFS_PREFIX}${lojaId || 'default'}`;
}

export function loadProductMetaMap(lojaId: string): Record<string, ProductLocalMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(metaStorageKey(lojaId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveProductMetaEntry(
  lojaId: string,
  productId: string,
  meta: Partial<ProductLocalMeta>
): void {
  if (typeof window === 'undefined' || !productId) return;
  try {
    const current = loadProductMetaMap(lojaId);
    current[productId] = {
      ...(current[productId] || {}),
      ...meta,
    };
    localStorage.setItem(metaStorageKey(lojaId), JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

export function loadProcessedExpiredLocks(lojaId: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(locksStorageKey(lojaId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function markExpiredLotProcessed(lojaId: string, lockKey: string): void {
  if (typeof window === 'undefined' || !lockKey) return;
  try {
    const current = loadProcessedExpiredLocks(lojaId);
    current.add(lockKey);
    // Limita histórico a 2000 chaves mais recentes para manter armazenamento enxuto
    const list = Array.from(current).slice(-2000);
    localStorage.setItem(locksStorageKey(lojaId), JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function buildExpiredLockKey(productId: string, expiresOn: string): string {
  return `${productId}|${expiresOn.slice(0, 10)}`;
}

export interface StoredRoleNotification {
  id: string;
  title: string;
  message: string;
  type: 'urgent' | 'warning' | 'info';
  timestamp: string;
  readByMatriculas: string[];
  targetRoles: string[];
  lojaId: string;
  createdAt: number;
}

export function loadStoreRoleNotifications(lojaId: string): StoredRoleNotification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(roleNotifsStorageKey(lojaId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoreRoleNotification(lojaId: string, notif: StoredRoleNotification): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadStoreRoleNotifications(lojaId);
    if (current.some(item => item.id === notif.id)) return;
    const next = [notif, ...current].slice(0, 100);
    localStorage.setItem(roleNotifsStorageKey(lojaId), JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function markStoreRoleNotificationRead(lojaId: string, notifId: string, matricula: string): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadStoreRoleNotifications(lojaId);
    const next = current.map(n => {
      if (n.id !== notifId && notifId !== '*') return n;
      const set = new Set(n.readByMatriculas || []);
      if (matricula) set.add(matricula);
      return { ...n, readByMatriculas: Array.from(set) };
    });
    localStorage.setItem(roleNotifsStorageKey(lojaId), JSON.stringify(next));
  } catch {
    // ignore
  }
}
