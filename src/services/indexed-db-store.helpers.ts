import { BillData, MeterPhotoRecord, StorageQuotaInfo } from '../models';

export type StoredBillRecord = BillData & { id: string; synced?: boolean };

export interface PendingPhotoDeletion {
  id: string;
  type: string;
  month: string;
  storeId: string;
}

export const IDB_NAME = 'ShopRateioDB';
export const IDB_VERSION = 3;
export const CLEAN_SLATE_KEY = 'shop_rateio_clean_slate_20261120_v1';
export const DATA_STORE_NAMES = ['stores', 'bills', 'meter_photos', 'sync_queue'] as const;
export const PENDING_PHOTO_DELETIONS_KEY = 'shop_rateio_pending_photo_deletions';
export const HISTORY_STORAGE_KEY = 'shop_rateio_history';
export const FALLBACK_PHOTO_PREFIX = 'fallback_photo_';

export function generateClientSessionId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'sess_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
}

/**
 * Garante a criação de todas as tabelas (objectStores) e índices necessários no IndexedDB.
 */
export function createMissingIdbStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains('bills')) {
    db.createObjectStore('bills', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('stores')) {
    db.createObjectStore('stores', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('sync_queue')) {
    const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id', autoIncrement: true });
    queueStore.createIndex('synced', 'synced', { unique: false });
  }

  if (!db.objectStoreNames.contains('meta')) {
    db.createObjectStore('meta', { keyPath: 'key' });
  }

  if (!db.objectStoreNames.contains('meter_photos')) {
    const photoStore = db.createObjectStore('meter_photos', { keyPath: 'id' });
    photoStore.createIndex('storeMonth', ['storeId', 'month'], { unique: false });
    photoStore.createIndex('utilityMonth', ['type', 'month'], { unique: false });
  }
}

export function clearLocalStorageForCleanSlate(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem('shop_rateio_stores_data');
  localStorage.removeItem(HISTORY_STORAGE_KEY);
  localStorage.removeItem('shop_rateio_monthly_lists_v1');
  localStorage.removeItem(PENDING_PHOTO_DELETIONS_KEY);

  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith(FALLBACK_PHOTO_PREFIX) || k.startsWith('photo_'))) {
      keysToRemove.push(k);
    }
  }
  keysToRemove.forEach(k => localStorage.removeItem(k));
}

export function mirrorBillToLocalStorage(key: string, data: BillData & { lastUpdated: string }): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const storageStr = localStorage.getItem(HISTORY_STORAGE_KEY);
    const storage = storageStr ? JSON.parse(storageStr) : {};
    storage[key] = data;
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(storage));
  } catch (e) {
    console.warn('LocalStorage mirror warning:', e);
  }
}

export function removeBillFromLocalStorage(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const storageStr = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (storageStr) {
      const storage = JSON.parse(storageStr);
      if (storage && key in storage) {
        delete storage[key];
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(storage));
      }
    }
  } catch {}
}

export function readBillFromLocalStorage(key: string): BillData | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const storageStr = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (storageStr) {
      const storage = JSON.parse(storageStr);
      return storage[key] || null;
    }
  } catch (e) {
    console.warn('Error reading from localStorage fallback:', e);
  }
  return null;
}

export function readAllBillsFromLocalStorage(): Record<string, BillData> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const localHistory = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (localHistory) {
      const parsed = JSON.parse(localHistory);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, BillData>;
      }
    }
  } catch (err) {
    console.warn('Error reading bills from localStorage fallback:', err);
  }
  return {};
}

export function getFallbackPhotoKeys(): string[] {
  if (typeof localStorage === 'undefined') return [];
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(FALLBACK_PHOTO_PREFIX)) {
      keys.push(key);
    }
  }
  return keys;
}

export function readFallbackPhotoById(id: string): MeterPhotoRecord | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${FALLBACK_PHOTO_PREFIX}${id}`);
    return raw ? (JSON.parse(raw) as MeterPhotoRecord) : null;
  } catch {
    return null;
  }
}

export function readFallbackPhotos(predicate: (rec: MeterPhotoRecord) => boolean): MeterPhotoRecord[] {
  const results: MeterPhotoRecord[] = [];
  if (typeof localStorage === 'undefined') return results;
  try {
    for (const key of getFallbackPhotoKeys()) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const rec = JSON.parse(raw) as MeterPhotoRecord;
      if (predicate(rec)) {
        results.push(rec);
      }
    }
  } catch {}
  return results;
}

export function saveFallbackPhoto(record: MeterPhotoRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${FALLBACK_PHOTO_PREFIX}${record.id}`, JSON.stringify(record));
  } catch (lsErr) {
    console.warn('Quota de localStorage excedida:', lsErr);
  }
}

export function removeFallbackPhoto(id: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${FALLBACK_PHOTO_PREFIX}${id}`);
  } catch {}
}

export function countFallbackUnsyncedPhotos(): number {
  if (typeof localStorage === 'undefined') return 0;
  let count = 0;
  for (const key of getFallbackPhotoKeys()) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const rec = JSON.parse(raw) as MeterPhotoRecord;
        if (!rec.synced) count++;
      }
    } catch {}
  }
  return count;
}

export function readPendingPhotoDeletions(): PendingPhotoDeletion[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_PHOTO_DELETIONS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? (list as PendingPhotoDeletion[]) : [];
  } catch {
    return [];
  }
}

export function writePendingPhotoDeletions(list: PendingPhotoDeletion[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (list.length === 0) {
      localStorage.removeItem(PENDING_PHOTO_DELETIONS_KEY);
    } else {
      localStorage.setItem(PENDING_PHOTO_DELETIONS_KEY, JSON.stringify(list));
    }
  } catch (quotaErr) {
    console.warn('Erro de quota ao atualizar fila de exclusão de fotos:', quotaErr);
  }
}

export function enqueuePendingPhotoDeletion(type: string, month: string, storeId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const list = readPendingPhotoDeletions();
    const item: PendingPhotoDeletion = { id: `${type}_${month}_${storeId}`, type, month, storeId };
    if (!list.some(x => x.id === item.id)) {
      list.push(item);
      localStorage.setItem(PENDING_PHOTO_DELETIONS_KEY, JSON.stringify(list));
    }
  } catch (e) {
    console.warn('Erro ao enfileirar exclusão de foto offline:', e);
  }
}

export function formatQuotaBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function buildStorageQuotaInfo(usage: number, quota: number, persisted: boolean): StorageQuotaInfo {
  const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
  return {
    usageBytes: usage,
    quotaBytes: quota,
    usageFormatted: formatQuotaBytes(usage),
    quotaFormatted: formatQuotaBytes(quota),
    percentUsed,
    isWarning: percentUsed >= 80,
    isCritical: percentUsed >= 95,
    persisted
  };
}

export function putIdbRecord<T>(db: IDBDatabase, storeName: string, item: T): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || req.error || new Error('Transação IndexedDB abortada'));
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export function getAllIdbRecords<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result || []) as T[]);
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error || req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export function deleteIdbRecord(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || req.error || new Error('Transação IndexedDB abortada'));
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export function getIdbRecordByKey<T>(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compacta a foto capturada pela câmera do celular para ~80-150KB
 * e estampa marca d'água com data, hora e dados da loja para comprovante incontestável.
 */
export function compressImageFile(
  file: File,
  options?: { maxWidth?: number; maxHeight?: number; quality?: number; watermarkText?: string }
): Promise<string> {
  const maxWidth = options?.maxWidth || 1200;
  const maxHeight = options?.maxHeight || 1200;
  const quality = options?.quality !== undefined ? options.quality : 0.72;
  const watermarkText = options?.watermarkText || '';

  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof FileReader === 'undefined') {
      return reject('Ambiente sem suporte a FileReader');
    }

    const reader = new FileReader();
    reader.onload = (e: ProgressEvent<FileReader>) => {
      const result = e.target?.result as string;
      if (!result) return reject('Falha ao ler arquivo de imagem');

      const img = new Image();
      const cleanupImageAndCanvas = (canvas?: HTMLCanvasElement) => {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        img.onload = null;
        img.onerror = null;
        img.src = '';
      };

      img.onload = () => {
        let width = img.width || 1;
        let height = img.height || 1;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.max(1, Math.round((height * maxWidth) / width));
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.max(1, Math.round((width * maxHeight) / height));
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanupImageAndCanvas(canvas);
          return resolve(result);
        }

        try {
          ctx.drawImage(img, 0, 0, width, height);

          const now = new Date();
          const timestampStr = now.toLocaleString('pt-BR', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          });
          const bannerText = watermarkText
            ? `ShopRateio • ${watermarkText} • ${timestampStr}`
            : `ShopRateio • Evidência de Medidor • ${timestampStr}`;

          const barHeight = Math.max(28, Math.round(height * 0.04));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
          ctx.fillRect(0, height - barHeight, width, barHeight);

          ctx.font = `bold ${Math.max(11, Math.round(barHeight * 0.45))}px monospace`;
          ctx.fillStyle = '#f8fafc';
          ctx.textBaseline = 'middle';
          ctx.fillText(bannerText, 10, height - barHeight / 2);

          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (err) {
          console.warn('Canvas toDataURL failed, using raw data url', err);
          resolve(result);
        } finally {
          cleanupImageAndCanvas(canvas);
        }
      };

      img.onerror = () => {
        cleanupImageAndCanvas();
        reject('Erro ao decodificar imagem para compactação');
      };
      img.src = result;
    };

    reader.onerror = () => reject('Erro ao carregar arquivo de foto');
    reader.readAsDataURL(file);
  });
}
