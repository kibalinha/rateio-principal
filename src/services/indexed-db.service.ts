import { Injectable, OnDestroy, signal, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { mergeBillData } from './bill-merge.helpers';
import { BillData, SyncQueueItem, MeterPhotoRecord, StorageQuotaInfo, Store } from '../models';
import {
  CLEAN_SLATE_KEY,
  DATA_STORE_NAMES,
  HISTORY_STORAGE_KEY,
  IDB_NAME,
  IDB_VERSION,
  PendingPhotoDeletion,
  StoredBillRecord,
  buildStorageQuotaInfo,
  clearLocalStorageForCleanSlate,
  compressImageFile,
  countFallbackUnsyncedPhotos,
  createMissingIdbStores,
  deleteIdbRecord,
  enqueuePendingPhotoDeletion,
  generateClientSessionId,
  getAllIdbRecords,
  getFallbackPhotoKeys,
  getIdbRecordByKey,
  mirrorBillToLocalStorage,
  putIdbRecord,
  readAllBillsFromLocalStorage,
  readBillFromLocalStorage,
  readFallbackPhotoById,
  readFallbackPhotos,
  readPendingPhotoDeletions,
  removeBillFromLocalStorage,
  removeFallbackPhoto,
  saveFallbackPhoto,
  writePendingPhotoDeletions
} from './indexed-db-store.helpers';

export type { SyncQueueItem, MeterPhotoRecord, StorageQuotaInfo };

@Injectable({
  providedIn: 'root'
})
export class IndexedDbService implements OnDestroy {
  private supabase = inject(SupabaseService);
  private readonly DB_NAME = IDB_NAME;
  private readonly DB_VERSION = IDB_VERSION;

  private db: IDBDatabase | null = null;
  private dbReadyPromise: Promise<IDBDatabase> | null = null;
  private upgradeInFlightPromise: Promise<IDBDatabase> | null = null;
  private syncInFlightPromise: Promise<void> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onOnlineHandler = () => {
    this.isOnline.set(true);
    this.showToast('📡 Conexão detectada! Sincronizando dados coletados...');
    void this.syncPendingData();
  };
  private readonly onOfflineHandler = () => {
    this.isOnline.set(false);
    this.syncStatus.set('offline');
    this.showToast('📡 Modo Offline ativado. Todas as leituras serão gravadas com segurança no IndexedDB.');
  };

  readonly clientSessionId: string = generateClientSessionId();
  readonly storageQuota = signal<StorageQuotaInfo | null>(null);
  readonly isOnline = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  readonly syncStatus = signal<'synced' | 'pending' | 'syncing' | 'offline'>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'
  );
  readonly pendingCount = signal<number>(0);
  readonly lastSyncTimestamp = signal<string | null>(null);
  readonly syncMessage = signal<string | null>(null);

  constructor() {
    this.dbReadyPromise = this.initIndexedDB();
    this.dbReadyPromise.catch(() => {});
    this.setupNetworkListeners();
    this.checkStorageQuota().catch(() => {});
  }

  private attachDbLifecycleHandlers(db: IDBDatabase): void {
    db.onversionchange = () => {
      try {
        db.close();
      } catch {}
      if (this.db === db) {
        this.db = null;
        this.dbReadyPromise = null;
      }
    };
    db.onclose = () => {
      if (this.db === db) {
        this.db = null;
        this.dbReadyPromise = null;
      }
    };
  }

  // --- 1. INITIALIZE INDEXEDDB ---
  private initIndexedDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        console.warn('IndexedDB is not supported in this environment.');
        return reject('IndexedDB not supported');
      }

      const request = window.indexedDB.open(this.DB_NAME, this.DB_VERSION);

      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result;
        createMissingIdbStores(db);
      };

      request.onsuccess = async (event: Event) => {
        this.db = (event.target as IDBOpenDBRequest).result;
        this.attachDbLifecycleHandlers(this.db);
        await this.checkAndApplyCleanSlate();
        this.refreshPendingCount();
        this.migrateFromLocalStorage();
        resolve(this.db);
      };

      request.onerror = (event: Event) => {
        console.error('Error opening IndexedDB:', (event.target as IDBOpenDBRequest).error);
        this.dbReadyPromise = null;
        reject((event.target as IDBOpenDBRequest).error);
      };

      request.onblocked = () => {
        console.warn('Abertura do IndexedDB bloqueada por outra aba.');
      };
    });
  }

  private async checkAndApplyCleanSlate(): Promise<void> {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(CLEAN_SLATE_KEY) !== 'done') {
      try {
        clearLocalStorageForCleanSlate();
        if (this.db) {
          for (const name of DATA_STORE_NAMES) {
            if (this.db.objectStoreNames.contains(name)) {
              try {
                const tx = this.db.transaction(name, 'readwrite');
                tx.objectStore(name).clear();
              } catch {}
            }
          }
        }
        localStorage.setItem(CLEAN_SLATE_KEY, 'done');
        console.log('✓ Limpeza geral de testes concluída: armazenamento local pronto para novas lojas.');
      } catch (e) {
        console.warn('Erro ao limpar dados locais no IndexedDB:', e);
      }
    }
  }

  async clearAllLocalData(): Promise<void> {
    try {
      const db = await this.getDb();
      const storeNames = DATA_STORE_NAMES.filter(n => db.objectStoreNames.contains(n));
      if (storeNames.length === 0) return;

      await new Promise<void>((resolve, reject) => {
        try {
          const tx = db.transaction(storeNames, 'readwrite');
          for (const name of storeNames) {
            tx.objectStore(name).clear();
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('Transação abortada ao limpar IndexedDB'));
        } catch (err) {
          reject(err);
        }
      });
    } catch (e) {
      console.warn('Erro ao limpar IndexedDB local:', e);
    }
  }

  // --- 2. NETWORK EVENT LISTENERS & AUTO-SYNC ---
  private setupNetworkListeners(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', this.onOnlineHandler);
    window.addEventListener('offline', this.onOfflineHandler);
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnlineHandler);
      window.removeEventListener('offline', this.onOfflineHandler);
    }
    if (this.db) {
      try {
        this.db.close();
      } catch {}
      this.db = null;
    }
  }

  // --- 3. MIGRATION & REHYDRATION ---
  private async migrateFromLocalStorage(): Promise<void> {
    try {
      if (typeof localStorage === 'undefined') return;

      const localHistory = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (localHistory) {
        const parsed = JSON.parse(localHistory) as Record<string, unknown>;
        for (const [key, billData] of Object.entries(parsed)) {
          const existing = await this.getBillById(key);
          if (!existing && billData && typeof billData === 'object') {
            await this.putRecord('bills', {
              id: key,
              ...(billData as Partial<BillData>),
              synced: true
            });
          }
        }
      }

      const localStores = localStorage.getItem('shop_rateio_stores_data');
      if (localStores) {
        const stores = JSON.parse(localStores);
        if (Array.isArray(stores)) {
          for (const s of stores) {
            await this.putRecord('stores', s);
          }
        }
      }
    } catch (err) {
      console.warn('Migration to IndexedDB encountered an error:', err);
    }
  }

  // --- 4. BILL OPERATIONS (READINGS PERSISTENCE WITH OPTIMISTIC CONCURRENCY) ---
  async saveBill(type: string, month: string, billData: BillData): Promise<void> {
    const key = `${type}_${month}`;
    const online = this.isOnline();

    const existing = await this.getBillById(key);
    let nextVersion = 1;
    const finalBillData: BillData = { ...billData };

    if (existing) {
      const existingVersion = typeof existing.version === 'number' ? existing.version : 1;
      if (
        billData.version !== undefined &&
        billData.version < existingVersion &&
        existing.clientSessionId &&
        existing.clientSessionId !== this.clientSessionId
      ) {
        console.warn(`[OCC] Conflito de concorrência detectado para ${key}. Versão local: ${billData.version}, Banco: ${existingVersion}`);
        this.showToast(`⚠️ Concorrência: dados mesclados com a versão mais recente (${existingVersion + 1}).`);
        nextVersion = existingVersion + 1;
      } else {
        nextVersion = Math.max(existingVersion, billData.version || 0) + 1;
      }
    }

    finalBillData.version = nextVersion;
    finalBillData.clientSessionId = this.clientSessionId;
    finalBillData.lastModifiedMs = Date.now();

    const record = {
      id: key,
      type,
      month,
      ...finalBillData,
      lastUpdated: new Date().toISOString(),
      synced: online
    };

    await this.putRecord('bills', record);
    mirrorBillToLocalStorage(key, { ...finalBillData, lastUpdated: record.lastUpdated });

    if (!online) {
      await this.addToSyncQueue({
        type,
        month,
        data: finalBillData,
        timestamp: record.lastUpdated,
        synced: false
      });
      this.syncStatus.set('pending');
      await this.refreshPendingCount();
      this.showToast(`💾 Leitura salva offline no IndexedDB (${this.pendingCount()} pendente(s))`);
    } else {
      this.syncStatus.set('synced');
    }
  }

  // --- STORES CACHE IN INDEXEDDB ---
  async saveStores(stores: Store[]): Promise<void> {
    try {
      const db = await this.ensureStoreExists('stores');
      await new Promise<void>((resolve, reject) => {
        try {
          const tx = db.transaction('stores', 'readwrite');
          const storeObj = tx.objectStore('stores');
          storeObj.clear();
          for (const s of stores) {
            storeObj.put(s);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('Transação abortada ao salvar lojas'));
        } catch (err) {
          reject(err);
        }
      });
    } catch (e) {
      console.warn('Error saving stores to IndexedDB:', e);
    }
  }

  async deleteStore(id: string): Promise<void> {
    try {
      await this.deleteRecord('stores', id);
    } catch (e) {
      console.warn('Error deleting store from IndexedDB:', e);
    }
  }

  async deleteBill(type: string, month: string): Promise<void> {
    const key = `${type}_${month}`;
    try {
      await this.deleteRecord('bills', key);
    } catch (e) {
      console.warn('Error deleting bill from IndexedDB:', e);
    }
    removeBillFromLocalStorage(key);
  }

  async getStores(): Promise<Store[]> {
    try {
      return await this.getAllRecords<Store>('stores');
    } catch {
      return [];
    }
  }

  async getBill(type: string, month: string): Promise<BillData | null> {
    const key = `${type}_${month}`;
    const record = await this.getBillById(key);
    if (record) {
      const { id, synced, ...bill } = record;
      return bill as BillData;
    }
    return readBillFromLocalStorage(key);
  }

  async getAllBills(): Promise<Record<string, BillData>> {
    const result: Record<string, BillData> = {};
    try {
      const records = await this.getAllRecords<StoredBillRecord>('bills');
      records.forEach(r => {
        if (r.id) {
          const { id, synced, ...data } = r;
          result[r.id] = data as BillData;
        }
      });
    } catch (err) {
      console.warn('Error reading bills from IndexedDB, falling back to localStorage:', err);
    }

    const fallback = readAllBillsFromLocalStorage();
    if (Object.keys(fallback).length > 0) {
      Object.assign(result, fallback, result);
    }
    return result;
  }

  // --- 5. SYNC QUEUE MANAGEMENT & AUTO-SYNC ---
  private async addToSyncQueue(item: Omit<SyncQueueItem, 'id'>): Promise<void> {
    const queue = await this.getAllRecords<SyncQueueItem>('sync_queue');
    const existing = queue.find(q => q.type === item.type && q.month === item.month && !q.synced);
    if (existing && existing.id !== undefined) {
      await this.putRecord('sync_queue', { ...item, id: existing.id });
    } else {
      await this.putRecord('sync_queue', item);
    }
  }

  async syncPendingData(): Promise<void> {
    if (this.syncInFlightPromise) {
      return this.syncInFlightPromise;
    }
    if (!this.isOnline()) {
      this.showToast('⚠️ Sem conexão com a internet. Não é possível sincronizar no momento.');
      return;
    }

    this.syncInFlightPromise = this.executeSyncPendingData().finally(() => {
      this.syncInFlightPromise = null;
    });
    return this.syncInFlightPromise;
  }

  private async executeSyncPendingData(): Promise<void> {
    this.syncStatus.set('syncing');

    try {
      let billsSynced = 0;
      let photosSynced = 0;
      let storesSynced = false;

      try {
        const localStores = await this.getStores();
        if (localStores && localStores.length > 0) {
          const ok = await this.supabase.syncStores(localStores);
          if (ok) storesSynced = true;
        }
      } catch (e) {
        console.warn('Erro ao sincronizar lojas com Supabase:', e);
      }

      const queue = await this.getAllRecords<SyncQueueItem>('sync_queue');
      const pendingItems = queue.filter(item => !item.synced);

      for (const item of pendingItems) {
        try {
          const { _pendingSync: _dropLocal, ...cleanLocal } = (item.data || {}) as BillData & { _pendingSync?: boolean };
          let payloadToSync = cleanLocal as BillData;

          if (typeof this.supabase?.fetchBill === 'function') {
            const remoteBill = await this.supabase.fetchBill(item.type, item.month).catch(() => null);
            if (remoteBill) {
              const { merged } = mergeBillData(cleanLocal as BillData, remoteBill);
              const { _pendingSync: _dropMerged, ...cleanMerged } = merged as BillData & { _pendingSync?: boolean };
              payloadToSync = cleanMerged as BillData;
            }
          }

          const ok = await this.supabase.syncBill(item.type, item.month, payloadToSync);
          if (ok) {
            if (item.id !== undefined) {
              await this.deleteRecord('sync_queue', item.id);
            }
            const key = `${item.type}_${item.month}`;
            await this.putRecord('bills', { ...payloadToSync, id: key, synced: true });
            billsSynced++;
          }
        } catch (err) {
          console.warn('Falha ao sincronizar fechamento individual para Supabase:', err);
        }
      }

      let allPhotos: MeterPhotoRecord[] = [];
      try {
        allPhotos = await this.getAllRecords<MeterPhotoRecord>('meter_photos');
      } catch {}

      for (const photo of allPhotos.filter(p => !p.synced)) {
        try {
          const ok = await this.supabase.syncMeterPhoto(photo);
          if (ok) {
            photo.synced = true;
            await this.putRecord('meter_photos', photo);
            photosSynced++;
          }
        } catch (err) {
          console.warn('Falha ao sincronizar foto individual para Supabase:', err);
        }
      }

      if (typeof localStorage !== 'undefined') {
        for (const key of getFallbackPhotoKeys()) {
          try {
            const raw = localStorage.getItem(key);
            if (!raw) continue;
            const fbPhoto = JSON.parse(raw) as MeterPhotoRecord;
            if (!fbPhoto.synced) {
              const ok = await this.supabase.syncMeterPhoto(fbPhoto);
              if (ok) {
                fbPhoto.synced = true;
                try {
                  await this.putRecord('meter_photos', fbPhoto);
                  localStorage.removeItem(key);
                } catch {
                  try {
                    localStorage.setItem(key, JSON.stringify(fbPhoto));
                  } catch {}
                }
                photosSynced++;
              }
            }
          } catch {}
        }
      }

      let photoDeletionsSynced = 0;
      try {
        photoDeletionsSynced = await this.processPendingPhotoDeletions();
      } catch (e) {
        console.warn('Erro ao processar exclusões de fotos pendentes:', e);
      }

      const remainingPending = await this.refreshPendingCount();
      const nowStr = new Date().toISOString();
      this.lastSyncTimestamp.set(nowStr);
      await this.putRecord('meta', { key: 'last_sync', value: nowStr });

      if (remainingPending === 0) {
        this.syncStatus.set('synced');
        const parts: string[] = [];
        if (storesSynced) parts.push('Lojas atualizadas');
        if (billsSynced > 0) parts.push(`${billsSynced} fechamento(s)`);
        if (photosSynced > 0) parts.push(`${photosSynced} foto(s) de medidores`);
        if (photoDeletionsSynced > 0) parts.push(`${photoDeletionsSynced} foto(s) excluída(s) da nuvem`);
        const summary = parts.length > 0 ? parts.join(', ') : 'Tudo atualizado';
        this.showToast(`✓ Sincronização concluída com Supabase! (${summary})`);
      } else {
        this.syncStatus.set('pending');
        this.showToast(`⚠️ Sincronização parcial: ${remainingPending} item(ns) pendente(s) no IndexedDB.`);
      }
    } catch (err) {
      console.error('Error during synchronization:', err);
      this.syncStatus.set('pending');
      this.showToast('Erro ao sincronizar com Supabase. Dados continuam preservados no IndexedDB.');
    }
  }

  async refreshPendingCount(): Promise<number> {
    try {
      const queue = await this.getAllRecords<SyncQueueItem>('sync_queue');
      const pendingBills = queue.filter(item => !item.synced).length;

      let pendingPhotos = 0;
      try {
        const photos = await this.getAllRecords<MeterPhotoRecord>('meter_photos');
        pendingPhotos = photos.filter(item => !item.synced).length;
      } catch {}

      pendingPhotos += countFallbackUnsyncedPhotos();
      pendingPhotos += readPendingPhotoDeletions().length;

      const totalPending = pendingBills + pendingPhotos;
      this.pendingCount.set(totalPending);
      if (totalPending > 0 && this.isOnline()) {
        this.syncStatus.set('pending');
      } else if (!this.isOnline()) {
        this.syncStatus.set('offline');
      } else {
        this.syncStatus.set('synced');
      }
      return totalPending;
    } catch {
      return 0;
    }
  }

  // --- 6. METER PHOTO EVIDENCE ---
  async saveMeterPhoto(record: MeterPhotoRecord): Promise<void> {
    try {
      await this.putRecord('meter_photos', record);
      removeFallbackPhoto(record.id);
      await this.refreshPendingCount();
      this.showToast(`📷 Foto salva no IndexedDB (${record.luc} - ${record.storeName})`);
    } catch (err) {
      console.warn('Aviso: Salvamento direto no IndexedDB falhou, aplicando fallback local:', err);
      saveFallbackPhoto(record);
      await this.refreshPendingCount();
      this.showToast(`📷 Foto registrada com sucesso (${record.luc})`);
    }
  }

  async getMeterPhoto(type: string, month: string, storeId: string): Promise<MeterPhotoRecord | null> {
    const id = `${type}_${month}_${storeId}`;
    try {
      const db = await this.ensureStoreExists('meter_photos');
      return await getIdbRecordByKey<MeterPhotoRecord>(db, 'meter_photos', id);
    } catch {
      return readFallbackPhotoById(id);
    }
  }

  async getMeterPhotosForMonth(type: string, month: string): Promise<Record<string, MeterPhotoRecord>> {
    const filtered: Record<string, MeterPhotoRecord> = {};
    try {
      const records = await this.getAllRecords<MeterPhotoRecord>('meter_photos');
      for (const rec of records) {
        if (rec.type === type && rec.month === month) {
          filtered[rec.storeId] = rec;
        }
      }
    } catch (err) {
      console.warn('Aviso ao carregar meter_photos do IndexedDB:', err);
    }

    for (const rec of readFallbackPhotos(r => r.type === type && r.month === month)) {
      if (!filtered[rec.storeId]) {
        filtered[rec.storeId] = rec;
      }
    }
    return filtered;
  }

  async getMeterPhotosForStore(type: string, storeId: string): Promise<Record<string, MeterPhotoRecord>> {
    const filtered: Record<string, MeterPhotoRecord> = {};
    try {
      const records = await this.getAllRecords<MeterPhotoRecord>('meter_photos');
      for (const rec of records) {
        if (rec.type === type && rec.storeId === storeId) {
          filtered[rec.month] = rec;
        }
      }
    } catch {
      for (const rec of readFallbackPhotos(r => r.type === type && r.storeId === storeId)) {
        filtered[rec.month] = rec;
      }
    }
    return filtered;
  }

  async deleteMeterPhoto(type: string, month: string, storeId: string): Promise<void> {
    const id = `${type}_${month}_${storeId}`;
    try {
      await this.deleteRecord('meter_photos', id);
    } catch {}
    removeFallbackPhoto(id);

    if (this.isOnline()) {
      try {
        const ok = await this.supabase.deleteMeterPhoto(type, month, storeId);
        if (!ok) {
          enqueuePendingPhotoDeletion(type, month, storeId);
        }
      } catch {
        enqueuePendingPhotoDeletion(type, month, storeId);
      }
    } else {
      enqueuePendingPhotoDeletion(type, month, storeId);
    }

    await this.refreshPendingCount();
    this.showToast('🗑️ Foto de evidência removida.');
  }

  async processPendingPhotoDeletions(): Promise<number> {
    if (typeof localStorage === 'undefined' || !this.isOnline()) return 0;
    try {
      const list = readPendingPhotoDeletions();
      if (list.length === 0) return 0;

      const remaining: PendingPhotoDeletion[] = [];
      let deletedCount = 0;
      for (const item of list) {
        try {
          const ok = await this.supabase.deleteMeterPhoto(item.type, item.month, item.storeId);
          if (ok) {
            deletedCount++;
          } else {
            remaining.push(item);
          }
        } catch {
          remaining.push(item);
        }
      }
      writePendingPhotoDeletions(remaining);
      return deletedCount;
    } catch {
      return 0;
    }
  }

  compressImage(
    file: File,
    options?: { maxWidth?: number; maxHeight?: number; quality?: number; watermarkText?: string }
  ): Promise<string> {
    return compressImageFile(file, options);
  }

  // --- 7. GENERIC INDEXEDDB HELPERS ---
  private async getDb(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    if (!this.dbReadyPromise) {
      this.dbReadyPromise = this.initIndexedDB();
    }
    return this.dbReadyPromise;
  }

  private async ensureStoreExists(storeName: string): Promise<IDBDatabase> {
    if (this.upgradeInFlightPromise) {
      const upgraded = await this.upgradeInFlightPromise;
      if (upgraded.objectStoreNames.contains(storeName)) {
        return upgraded;
      }
    }

    const db = await this.getDb();
    if (db.objectStoreNames.contains(storeName)) {
      return db;
    }

    console.warn(`ObjectStore '${storeName}' ausente no IndexedDB v${db.version}. Executando auto-upgrade da base...`);
    const nextVersion = Math.max(this.DB_VERSION, db.version + 1);
    db.close();
    if (this.db === db) {
      this.db = null;
    }

    const upgradePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = window.indexedDB.open(this.DB_NAME, nextVersion);
      req.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const upgradedDb = (event.target as IDBOpenDBRequest).result;
        createMissingIdbStores(upgradedDb);
      };
      req.onsuccess = () => {
        this.db = req.result;
        this.attachDbLifecycleHandlers(this.db);
        this.dbReadyPromise = Promise.resolve(this.db);
        resolve(this.db);
      };
      req.onerror = () => {
        console.error('Falha ao auto-atualizar IndexedDB:', req.error);
        this.dbReadyPromise = null;
        reject(req.error);
      };
    }).finally(() => {
      if (this.upgradeInFlightPromise === upgradePromise) {
        this.upgradeInFlightPromise = null;
      }
    });

    this.upgradeInFlightPromise = upgradePromise;
    return upgradePromise;
  }

  private async getBillById(id: string): Promise<StoredBillRecord | null> {
    try {
      const db = await this.ensureStoreExists('bills');
      return await getIdbRecordByKey<StoredBillRecord>(db, 'bills', id);
    } catch {
      return null;
    }
  }

  async saveMonthlyStoreLists(lists: Record<string, string[]>): Promise<void> {
    try {
      await this.putRecord('meta', { key: 'monthly_store_lists', value: lists });
    } catch (e) {
      console.warn('Erro ao salvar monthly_store_lists no IndexedDB:', e);
    }
  }

  async getMonthlyStoreLists(): Promise<Record<string, string[]> | null> {
    try {
      const db = await this.ensureStoreExists('meta');
      const result = await getIdbRecordByKey<{ key: string; value: Record<string, string[]> }>(
        db,
        'meta',
        'monthly_store_lists'
      );
      return result ? result.value : null;
    } catch {
      return null;
    }
  }

  private async putRecord<T>(storeName: string, item: T): Promise<void> {
    const db = await this.ensureStoreExists(storeName);
    return putIdbRecord(db, storeName, item);
  }

  private async getAllRecords<T>(storeName: string): Promise<T[]> {
    const db = await this.ensureStoreExists(storeName);
    return getAllIdbRecords<T>(db, storeName);
  }

  private async deleteRecord(storeName: string, key: IDBValidKey): Promise<void> {
    const db = await this.ensureStoreExists(storeName);
    return deleteIdbRecord(db, storeName, key);
  }

  // --- STORAGE QUOTA MONITORING & PERSISTENCE ---
  async checkStorageQuota(): Promise<StorageQuotaInfo | null> {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
      return null;
    }

    try {
      const estimate = await navigator.storage.estimate();
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      const info = buildStorageQuotaInfo(estimate.usage || 0, estimate.quota || 0, persisted);

      this.storageQuota.set(info);

      if (info.isCritical) {
        this.showToast(`🚨 Armazenamento Crítico (${info.percentUsed}% usado)! Libere espaço para evitar falha ao salvar.`);
      } else if (info.isWarning) {
        this.showToast(`⚠️ Atenção: Armazenamento local atingiu ${info.percentUsed}% (${info.usageFormatted} de ${info.quotaFormatted}).`);
      }

      return info;
    } catch (err) {
      console.warn('Erro ao estimar cota de armazenamento:', err);
      return null;
    }
  }

  async requestPersistentStorage(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
      try {
        const isPersisted = await navigator.storage.persist();
        if (isPersisted) {
          this.showToast('🛡️ Armazenamento persistente garantido pelo navegador.');
        }
        await this.checkStorageQuota();
        return isPersisted;
      } catch (err) {
        console.warn('Erro ao solicitar persistência de armazenamento:', err);
      }
    }
    return false;
  }

  showToast(msg: string): void {
    this.syncMessage.set(msg);
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      if (this.syncMessage() === msg) {
        this.syncMessage.set(null);
      }
    }, 4500);
  }
}
