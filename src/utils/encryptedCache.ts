/**
 * @license
 * Arquivo: src/utils/encryptedCache.ts
 *
 * Cache criptografado no navegador para o módulo de Estoque.
 * Utiliza Web Crypto API nativa (AES-GCM 256-bit com IV randômico de 96 bits)
 * com expiração configurada para 4 horas (14.400.000 ms).
 */

const CACHE_PREFIX = 'stock_cache_enc_';
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000; // 4 horas
// Chave de sessão não persistente: um novo login/navegador invalida o cache antigo.
// Rotação a cada 240 minutos; entradas antigas são descartadas ao girar a chave.
const KEY_EPOCH_MS = FOUR_HOURS_MS;
const CACHE_SALT = new TextEncoder().encode('superpwa-cache-v3');
let cachedKey: CryptoKey | null = null;
let cachedEpoch = -1;
function getEpoch() { return Math.floor(Date.now() / KEY_EPOCH_MS); }
export async function getCacheKey(): Promise<CryptoKey> {
  const epoch = getEpoch();
  if (cachedKey && cachedEpoch === epoch) return cachedKey;
  if (!window.crypto?.subtle) throw new Error('Web Crypto API indisponível');
  const secretKey = 'superpwa_session_cache_secret_v3';
  let secret = sessionStorage.getItem(secretKey);
  if (!secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    secret = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(secretKey, secret);
  }
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret + ':' + epoch), 'PBKDF2', false, ['deriveKey']);
  cachedKey = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: CACHE_SALT, iterations: 100000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  cachedEpoch = epoch;
  return cachedKey;
}

// IndexedDB: operações assíncronas, sem conversão Base64 ou limite do localStorage.
interface CacheRecord {
  key: string;
  epoch: number;
  timestamp: number;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
}
let connection: Promise<IDBDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();
function openCache(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('superpwa-stock-cache-v4', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('stock', { keyPath: 'key' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}
function ordered<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}
async function write(fn: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openCache();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('stock', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    fn(tx.objectStore('stock'));
  });
}
const aad = (key: string) => new TextEncoder().encode(key);
export async function setEncryptedCache<T>(key: string, data: T): Promise<void> {
  const timestamp = Date.now();
  const epoch = getEpoch();
  try {
    await ordered(async () => {
      if (epoch !== getEpoch()) return;
      const cryptoKey = await getCacheKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad(key) }, cryptoKey,
        new TextEncoder().encode(JSON.stringify(data))
      );
      await write(store => store.put({ key, epoch, timestamp, iv, ciphertext } satisfies CacheRecord));
    });
  } catch (error) { console.warn('[encryptedCache] Falha ao gravar:', error); }
}
export async function getEncryptedCache<T>(key: string): Promise<{ data: T; timestamp: number } | null> {
  try {
    return await ordered(async () => {
      const db = await openCache();
      const record = await new Promise<CacheRecord | undefined>((resolve, reject) => {
        const req = db.transaction('stock').objectStore('stock').get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (!record || record.epoch !== getEpoch() || Date.now() - record.timestamp > FOUR_HOURS_MS) return null;
      const clear = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.iv, additionalData: aad(key) }, await getCacheKey(), record.ciphertext
      );
      return { data: JSON.parse(new TextDecoder().decode(clear)) as T, timestamp: record.timestamp };
    });
  } catch { return null; }
}
function removeMatching(predicate: (record: CacheRecord) => boolean): Promise<void> {
  return write(store => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (predicate(cursor.value as CacheRecord)) cursor.delete();
      cursor.continue();
    };
  });
}
export function invalidateStockCache(lojaId?: string): void {
  void ordered(() => removeMatching(record => !lojaId || record.key.startsWith(lojaId + '_'))).catch(() => undefined);
  // Remove apenas caches legados; nunca altera dados operacionais.
  try {
    const prefix = lojaId ? CACHE_PREFIX + lojaId + '_' : CACHE_PREFIX;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch { /* armazenamento indisponível */ }
}
export async function cleanupExpiredStockCache(): Promise<void> {
  try {
    await ordered(() => removeMatching(record => record.epoch !== getEpoch() || Date.now() - record.timestamp > FOUR_HOURS_MS));
  } catch { /* cache opcional */ }
}
