import { Injectable, OnDestroy, signal, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { mergeBillData } from './bill-merge.helpers';

import { BillData, SyncQueueItem, MeterPhotoRecord, StorageQuotaInfo, Store } from '../models';

export type { SyncQueueItem, MeterPhotoRecord, StorageQuotaInfo };

type StoredBillRecord = BillData & { id: string; synced?: boolean };

interface PendingPhotoDeletion {
  id: string;
  type: string;
  month: string;
  storeId: string;
}

@Injectable({
  providedIn: 'root'
})
export class IndexedDbService implements OnDestroy {
  private supabase = inject(SupabaseService);
  private readonly DB_NAME = 'ShopRateioDB';
  private readonly DB_VERSION = 3;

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

  // Session Client ID for Optimistic Concurrency Control (Passo D)
  readonly clientSessionId: string = typeof crypto !== 'undefined' && 'randomUUID' in crypto 
    ? crypto.randomUUID() 
    : ('sess_' + Math.random().toString(36).substring(2) + Date.now().toString(36));

  // Storage Quota Reactive Signal (Passo D)
  readonly storageQuota = signal<StorageQuotaInfo | null>(null);

  // Network & Sync Reactive State Signals
  readonly isOnline = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  readonly syncStatus = signal<'synced' | 'pending' | 'syncing' | 'offline'>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'
  );
  readonly pendingCount = signal<number>(0);
  readonly lastSyncTimestamp = signal<string | null>(null);
  readonly syncMessage = signal<string | null>(null);

  private readonly CLEAN_SLATE_KEY = 'shop_rateio_clean_slate_20261120_v1';

  constructor() {
    this.dbReadyPromise = this.initIndexedDB();
    this.dbReadyPromise.catch(() => {});
    this.setupNetworkListeners();
    this.checkStorageQuota().catch(() => {});
  }

  private attachDbLifecycleHandlers(db: IDBDatabase) {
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
        this.createMissingStores(db);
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

  private async checkAndApplyCleanSlate() {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(this.CLEAN_SLATE_KEY) !== 'done') {
      try {
        localStorage.removeItem('shop_rateio_stores_data');
        localStorage.removeItem('shop_rateio_history');
        localStorage.removeItem('shop_rateio_monthly_lists_v1');
        localStorage.removeItem('shop_rateio_pending_photo_deletions');

        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k.startsWith('fallback_photo_') || k.startsWith('photo_'))) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));

        if (this.db) {
          const storeNames = ['stores', 'bills', 'meter_photos', 'sync_queue'];
          for (const name of storeNames) {
            if (this.db.objectStoreNames.contains(name)) {
              try {
                const tx = this.db.transaction(name, 'readwrite');
                tx.objectStore(name).clear();
              } catch {}
            }
          }
        }
        localStorage.setItem(this.CLEAN_SLATE_KEY, 'done');
        console.log('✓ Limpeza geral de testes concluída: armazenamento local pronto para novas lojas.');
      } catch (e) {
        console.warn('Erro ao limpar dados locais no IndexedDB:', e);
      }
    }
  }

  async clearAllLocalData(): Promise<void> {
    try {
      const db = await this.getDb();
      const storeNames = ['stores', 'bills', 'meter_photos', 'sync_queue'].filter(n =>
        db.objectStoreNames.contains(n)
      );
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

  /**
   * Garante a criação de todas as tabelas (objectStores) e índices necessários
   */
  private createMissingStores(db: IDBDatabase) {
    // Store for monthly bills & tenant readings
    if (!db.objectStoreNames.contains('bills')) {
      db.createObjectStore('bills', { keyPath: 'id' });
    }

    // Store for shops / tenants
    if (!db.objectStoreNames.contains('stores')) {
      db.createObjectStore('stores', { keyPath: 'id' });
    }

    // Offline sync queue for field readings
    if (!db.objectStoreNames.contains('sync_queue')) {
      const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id', autoIncrement: true });
      queueStore.createIndex('synced', 'synced', { unique: false });
    }

    // Meta parameters (lastSync, deviceId, etc.)
    if (!db.objectStoreNames.contains('meta')) {
      db.createObjectStore('meta', { keyPath: 'key' });
    }

    // Store for Photographic Meter Evidence (Evidência Fotográfica de Medidores)
    if (!db.objectStoreNames.contains('meter_photos')) {
      const photoStore = db.createObjectStore('meter_photos', { keyPath: 'id' });
      photoStore.createIndex('storeMonth', ['storeId', 'month'], { unique: false });
      photoStore.createIndex('utilityMonth', ['type', 'month'], { unique: false });
    }
  }

  // --- 2. NETWORK EVENT LISTENERS & AUTO-SYNC ---
  private setupNetworkListeners() {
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
  private async migrateFromLocalStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      
      // Migrate history bills
      const localHistory = localStorage.getItem('shop_rateio_history');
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

      // Migrate stores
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

    // Optimistic Concurrency Control (Passo D)
    const existing = await this.getBillById(key);
    let nextVersion = 1;
    const finalBillData: BillData = { ...billData };

    if (existing) {
      const existingVersion = typeof existing.version === 'number' ? existing.version : 1;
      
      // Detecção de concorrência: versão desatualizada modificada por outra sessão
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

    // 1. Save directly into IndexedDB bills store
    await this.putRecord('bills', record);

    // 2. Also keep localStorage as an instant mirror
    if (typeof localStorage !== 'undefined') {
      try {
        const storageStr = localStorage.getItem('shop_rateio_history');
        const storage = storageStr ? JSON.parse(storageStr) : {};
        storage[key] = { ...finalBillData, lastUpdated: record.lastUpdated };
        localStorage.setItem('shop_rateio_history', JSON.stringify(storage));
      } catch (e) {
        console.warn('LocalStorage mirror warning:', e);
      }
    }

    // 3. If offline, enqueue/update in sync_queue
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
          storeObj.clear(); // Limpa para remover lojas excluídas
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
    if (typeof localStorage !== 'undefined') {
      try {
        const storageStr = localStorage.getItem('shop_rateio_history');
        if (storageStr) {
          const storage = JSON.parse(storageStr);
          if (storage && key in storage) {
            delete storage[key];
            localStorage.setItem('shop_rateio_history', JSON.stringify(storage));
          }
        }
      } catch {}
    }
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

    // Fallback to localStorage
    if (typeof localStorage !== 'undefined') {
      try {
        const storageStr = localStorage.getItem('shop_rateio_history');
        if (storageStr) {
          const storage = JSON.parse(storageStr);
          return storage[key] || null;
        }
      } catch (e) {
        console.warn('Error reading from localStorage fallback:', e);
      }
    }
    return null;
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

    // Merge with localStorage if any missing (ou se IndexedDB falhou)
    if (typeof localStorage !== 'undefined') {
      try {
        const localHistory = localStorage.getItem('shop_rateio_history');
        if (localHistory) {
          const parsed = JSON.parse(localHistory);
          if (parsed && typeof parsed === 'object') {
            Object.assign(result, parsed, result);
          }
        }
      } catch (err) {
        console.warn('Error reading bills from localStorage fallback:', err);
      }
    }

    return result;
  }

  // --- 5. SYNC QUEUE MANAGEMENT & AUTO-SYNC ---
  private async addToSyncQueue(item: Omit<SyncQueueItem, 'id'>): Promise<void> {
    const queue = await this.getAllRecords<SyncQueueItem>('sync_queue');
    const existing = queue.find(q => q.type === item.type && q.month === item.month && !q.synced);
    if (existing && existing.id !== undefined) {
      await this.putRecord('sync_queue', {
        ...item,
        id: existing.id
      });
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

      // 1. Sincroniza lojas locais com Supabase (para lojas cadastradas em campo offline)
      try {
        const localStores = await this.getStores();
        if (localStores && localStores.length > 0) {
          const ok = await this.supabase.syncStores(localStores);
          if (ok) storesSynced = true;
        }
      } catch (e) {
        console.warn('Erro ao sincronizar lojas com Supabase:', e);
      }

      // 2. Sincroniza fechamentos mensais de rateio pendentes da fila (sync_queue)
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

      // 3. Sincroniza fotos de medidores pendentes (meter_photos onde !synced)
      let allPhotos: MeterPhotoRecord[] = [];
      try {
        allPhotos = await this.getAllRecords<MeterPhotoRecord>('meter_photos');
      } catch {}

      const pendingPhotos = allPhotos.filter(p => !p.synced);

      for (const photo of pendingPhotos) {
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

      // 4. Sincroniza eventuais fotos em fallback localStorage (coleta chaves antes de remover para não pular índices)
      if (typeof localStorage !== 'undefined') {
        const fallbackKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('fallback_photo_')) {
            fallbackKeys.push(key);
          }
        }
        for (const key of fallbackKeys) {
          try {
            const raw = localStorage.getItem(key);
            if (raw) {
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
            }
          } catch {}
        }
      }

      // 5. Processa exclusões de fotos pendentes (fotos excluídas offline)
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

      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('fallback_photo_')) {
            try {
              const raw = localStorage.getItem(key);
              if (raw) {
                const rec = JSON.parse(raw) as MeterPhotoRecord;
                if (!rec.synced) pendingPhotos++;
              }
            } catch {}
          }
        }

        // Soma também exclusões de fotos pendentes na fila
        const delRaw = localStorage.getItem('shop_rateio_pending_photo_deletions');
        if (delRaw) {
          try {
            const delList = JSON.parse(delRaw);
            if (Array.isArray(delList)) pendingPhotos += delList.length;
          } catch {}
        }
      }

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

  // --- 6. METER PHOTO EVIDENCE (EVIDÊNCIA FOTOGRÁFICA DO MEDIDOR) ---
  async saveMeterPhoto(record: MeterPhotoRecord): Promise<void> {
    try {
      await this.putRecord('meter_photos', record);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(`fallback_photo_${record.id}`);
        } catch {}
      }
      await this.refreshPendingCount();
      this.showToast(`📷 Foto salva no IndexedDB (${record.luc} - ${record.storeName})`);
    } catch (err) {
      console.warn('Aviso: Salvamento direto no IndexedDB falhou, aplicando fallback local:', err);
      if (typeof localStorage !== 'undefined') {
        try {
          const key = `fallback_photo_${record.id}`;
          localStorage.setItem(key, JSON.stringify(record));
        } catch (lsErr) {
          console.warn('Quota de localStorage excedida:', lsErr);
        }
      }
      await this.refreshPendingCount();
      this.showToast(`📷 Foto registrada com sucesso (${record.luc})`);
    }
  }

  async getMeterPhoto(type: string, month: string, storeId: string): Promise<MeterPhotoRecord | null> {
    const id = `${type}_${month}_${storeId}`;
    try {
      const db = await this.ensureStoreExists('meter_photos');
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('meter_photos', 'readonly');
          const store = tx.objectStore('meter_photos');
          const req = store.get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    } catch {
      // Fallback localStorage
      try {
        const key = `fallback_photo_${id}`;
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw);
      } catch {}
      return null;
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

    // Mesclar eventuais registros do fallback de emergência
    try {
      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('fallback_photo_')) {
            const raw = localStorage.getItem(key);
            if (raw) {
              const rec = JSON.parse(raw) as MeterPhotoRecord;
              if (rec.type === type && rec.month === month && !filtered[rec.storeId]) {
                filtered[rec.storeId] = rec;
              }
            }
          }
        }
      }
    } catch {}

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
      // Fallback localStorage
      try {
        if (typeof localStorage !== 'undefined') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith('fallback_photo_')) {
              const raw = localStorage.getItem(key);
              if (raw) {
                const rec = JSON.parse(raw) as MeterPhotoRecord;
                if (rec.type === type && rec.storeId === storeId) {
                  filtered[rec.month] = rec;
                }
              }
            }
          }
        }
      } catch {}
    }
    return filtered;
  }

  async deleteMeterPhoto(type: string, month: string, storeId: string): Promise<void> {
    const id = `${type}_${month}_${storeId}`;
    try {
      await this.deleteRecord('meter_photos', id);
    } catch {}
    try {
      localStorage.removeItem(`fallback_photo_${id}`);
    } catch {}

    // Se estiver online, exclui imediatamente do Supabase (PostgreSQL + Storage Bucket)
    if (this.isOnline()) {
      try {
        const ok = await this.supabase.deleteMeterPhoto(type, month, storeId);
        if (!ok) {
          this.enqueuePhotoDeletion(type, month, storeId);
        }
      } catch {
        this.enqueuePhotoDeletion(type, month, storeId);
      }
    } else {
      // Se estiver offline, adiciona na fila para exclusão definitiva assim que a conexão voltar
      this.enqueuePhotoDeletion(type, month, storeId);
    }

    await this.refreshPendingCount();
    this.showToast('🗑️ Foto de evidência removida.');
  }

  private enqueuePhotoDeletion(type: string, month: string, storeId: string) {
    if (typeof localStorage === 'undefined') return;
    try {
      const key = 'shop_rateio_pending_photo_deletions';
      const raw = localStorage.getItem(key);
      const list: PendingPhotoDeletion[] = raw ? (JSON.parse(raw) as PendingPhotoDeletion[]) : [];
      const item: PendingPhotoDeletion = { id: `${type}_${month}_${storeId}`, type, month, storeId };
      if (!list.some((x) => x.id === item.id)) {
        list.push(item);
        localStorage.setItem(key, JSON.stringify(list));
      }
    } catch (e) {
      console.warn('Erro ao enfileirar exclusão de foto offline:', e);
    }
  }

  async processPendingPhotoDeletions(): Promise<number> {
    if (typeof localStorage === 'undefined' || !this.isOnline()) return 0;
    try {
      const key = 'shop_rateio_pending_photo_deletions';
      const raw = localStorage.getItem(key);
      if (!raw) return 0;
      const list = JSON.parse(raw) as PendingPhotoDeletion[];
      if (!Array.isArray(list) || list.length === 0) return 0;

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
      try {
        if (remaining.length === 0) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, JSON.stringify(remaining));
        }
      } catch (quotaErr) {
        console.warn('Erro de quota ao atualizar fila de exclusão de fotos:', quotaErr);
      }
      return deletedCount;
    } catch {
      return 0;
    }
  }

  /**
   * Compacta a foto capturada pela câmera do celular para ~80-150KB
   * e estampa marca d'água com data, hora e dados da loja para comprovante incontestável.
   */
  compressImage(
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

          // Manter proporção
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
            return resolve(result); // Fallback se não conseguir canvas 2d
          }

          try {
            // Desenhar imagem redimensionada
            ctx.drawImage(img, 0, 0, width, height);

            // Estampar tarja e texto de evidência (comprovante incontestável)
            const now = new Date();
            const timestampStr = now.toLocaleString('pt-BR', {
              day: '2-digit', month: '2-digit', year: 'numeric',
              hour: '2-digit', minute: '2-digit', second: '2-digit'
            });
            const bannerText = watermarkText
              ? `ShopRateio • ${watermarkText} • ${timestampStr}`
              : `ShopRateio • Evidência de Medidor • ${timestampStr}`;

            const barHeight = Math.max(28, Math.round(height * 0.04));
            ctx.fillStyle = 'rgba(15, 23, 42, 0.75)'; // Slate 900 semi-transparente
            ctx.fillRect(0, height - barHeight, width, barHeight);

            ctx.font = `bold ${Math.max(11, Math.round(barHeight * 0.45))}px monospace`;
            ctx.fillStyle = '#f8fafc';
            ctx.textBaseline = 'middle';
            ctx.fillText(bannerText, 10, height - (barHeight / 2));

            const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
            resolve(compressedDataUrl);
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

  // --- 7. GENERIC INDEXEDDB HELPERS ---
  private async getDb(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    if (!this.dbReadyPromise) {
      this.dbReadyPromise = this.initIndexedDB();
    }
    return this.dbReadyPromise;
  }

  /**
   * Verifica se a objectStore solicitada existe na base.
   * Se não existir (por exemplo, banco aberto em versão antiga no cliente),
   * fecha a conexão e realiza upgrade incremental instantâneo criando a tabela.
   * Serializa upgrades concorrentes para evitar InvalidStateError.
   */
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
        this.createMissingStores(upgradedDb);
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
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('bills', 'readonly');
          const store = tx.objectStore('bills');
          const req = store.get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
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
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('meta', 'readonly');
          const store = tx.objectStore('meta');
          const req = store.get('monthly_store_lists');
          req.onsuccess = () => resolve(req.result ? req.result.value : null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    }
  }

  private async putRecord<T>(storeName: string, item: T): Promise<void> {
    const db = await this.ensureStoreExists(storeName);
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

  private async getAllRecords<T>(storeName: string): Promise<T[]> {
    const db = await this.ensureStoreExists(storeName);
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

  private async deleteRecord(storeName: string, key: IDBValidKey): Promise<void> {
    const db = await this.ensureStoreExists(storeName);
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

  // --- STORAGE QUOTA MONITORING & PERSISTENCE (PASSO D) ---
  async checkStorageQuota(): Promise<StorageQuotaInfo | null> {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
      return null;
    }

    try {
      const estimate = await navigator.storage.estimate();
      const usage = estimate.usage || 0;
      const quota = estimate.quota || 0;
      const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;

      let persisted = false;
      if (navigator.storage.persisted) {
        persisted = await navigator.storage.persisted();
      }

      const formatBytes = (bytes: number): string => {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
      };

      const info: StorageQuotaInfo = {
        usageBytes: usage,
        quotaBytes: quota,
        usageFormatted: formatBytes(usage),
        quotaFormatted: formatBytes(quota),
        percentUsed,
        isWarning: percentUsed >= 80,
        isCritical: percentUsed >= 95,
        persisted
      };

      this.storageQuota.set(info);

      if (info.isCritical) {
        this.showToast(`🚨 Armazenamento Crítico (${percentUsed}% usado)! Libere espaço para evitar falha ao salvar.`);
      } else if (info.isWarning) {
        this.showToast(`⚠️ Atenção: Armazenamento local atingiu ${percentUsed}% (${info.usageFormatted} de ${info.quotaFormatted}).`);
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

  // --- 7. TOAST NOTIFICATION HELPER ---
  showToast(msg: string) {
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
