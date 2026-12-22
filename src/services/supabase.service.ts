import { Injectable, signal, computed } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { assertSafeSupabaseKey } from './security-sanitizer.service';
import { Store } from './store.service';
import { BillData } from './history.service';
import { MeterPhotoRecord } from './indexed-db.service';
import { OcrFeedbackEntry } from '../models';
import {
  SupabaseBillRowSchema,
  SupabaseMeterPhotoRowSchema,
  SupabaseRealtimeRecordSchema,
  SupabaseStoreRowSchema,
} from '../models/schemas/supabase.schema';
import { SUPABASE_SCHEMA_SQL } from './supabase-schema.sql';
import {
  GovernanceTable,
  HiddenFromTechPayload,
  HiddenFromTechResult,
  deleteClosingApprovalInRepo,
  fetchAuditLogsFromRepo,
  fetchClosingApprovalsFromRepo,
  fetchHiddenFromTechFromRepo,
  fetchMonthlyStoreListsFromRepo,
  fetchVariationConfigsFromRepo,
  insertAuditLogInRepo,
  subscribeToGovernanceChangesInRepo,
  syncHiddenFromTechInRepo,
  syncMonthlyStoreListsInRepo,
  upsertClosingApprovalInRepo,
  upsertVariationConfigInRepo,
} from './supabase-governance.repo';

export interface SupabasePhotoChangePayload {
  eventType?: string;
  old?: { id?: string; store_id?: string };
  new?: Record<string, unknown>;
}

export interface SupabaseSyncState {
  connected: boolean;
  tableReady: boolean;
  checking: boolean;
  syncing: boolean;
  lastSync: string | null;
  message: string;
}

@Injectable({
  providedIn: 'root'
})
export class SupabaseService {
  private client: SupabaseClient | null = null;

  // Supabase Configuration
  readonly supabaseUrl = this.getEnvVar('SUPABASE_URL', 'https://epazfolcfbmedjxlchqb.supabase.co');
  readonly supabaseKey = this.getEnvVar('SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_c--UjXXWohgzQqj_Ky496g_G7h62ned');

  // Reactive State Signals
  readonly isConnected = signal<boolean>(false);
  readonly isTableReady = signal<boolean>(false);
  readonly isChecking = signal<boolean>(false);
  readonly isSyncing = signal<boolean>(false);
  readonly lastSyncTimestamp = signal<string | null>(null);
  readonly statusMessage = signal<string>('Inicializando conexão com Supabase...');
  readonly syncLog = signal<string[]>([]);

  // Computed summary
  readonly syncState = computed<SupabaseSyncState>(() => ({
    connected: this.isConnected(),
    tableReady: this.isTableReady(),
    checking: this.isChecking(),
    syncing: this.isSyncing(),
    lastSync: this.lastSyncTimestamp(),
    message: this.statusMessage()
  }));

  /**
   * Script SQL completo e idempotente para criação das tabelas no Supabase SQL Editor
   */
  readonly schemaSql = SUPABASE_SCHEMA_SQL;

  constructor() {
    this.initClient();
    this.checkConnection();
  }

  private getEnvVar(name: string, fallback: string): string {
    if (typeof process !== 'undefined' && process.env) {
      const val = process.env[name];
      if (val) return val;
      const nextVal = process.env[`NEXT_PUBLIC_${name}`];
      if (nextVal) return nextVal;
    }
    if (typeof window !== 'undefined') {
      const w = window as unknown as Record<string, unknown>;
      const wProcess = w['process'] as { env?: Record<string, string | undefined> } | undefined;
      const wVal = wProcess?.env?.[name];
      if (wVal) return wVal;
      const wNextVal = wProcess?.env?.[`NEXT_PUBLIC_${name}`];
      if (wNextVal) return wNextVal;
      const globalKey = w[`__${name}__`];
      if (typeof globalKey === 'string' && globalKey) return globalKey;
    }
    return fallback;
  }

  private initClient(): SupabaseClient {
    if (!this.client) {
      assertSafeSupabaseKey(this.supabaseKey);
      this.client = createClient(this.supabaseUrl, this.supabaseKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true
        }
      });
    }
    return this.client;
  }

  getClient(): SupabaseClient {
    return this.initClient();
  }

  /**
   * Verifica a conectividade com o projeto Supabase e checa se as tabelas já foram criadas
   */
  async checkConnection(): Promise<{ connected: boolean; tableReady: boolean }> {
    this.isChecking.set(true);
    this.statusMessage.set('Testando conexão com Supabase...');

    try {
      const client = this.getClient();
      // Teste de consulta à tabela stores
      const { data, error } = await client.from('stores').select('id').limit(1);

      if (error) {
        // Se o erro for PGRST205 (tabela não existe no schema), o Supabase está respondendo, mas falta executar o SQL
        if (error.code === 'PGRST205' || error.message.includes('Could not find the table') || error.message.includes('schema cache')) {
          this.isConnected.set(true);
          this.isTableReady.set(false);
          this.statusMessage.set('Supabase conectado! As tabelas precisam ser criadas no SQL Editor do Supabase.');
          this.addLog('Supabase conectado com sucesso, aguardando criação das tabelas via SQL.');
          return { connected: true, tableReady: false };
        }

        console.warn('Erro ao consultar Supabase:', error);
        this.isConnected.set(false);
        this.isTableReady.set(false);
        this.statusMessage.set(`Erro no Supabase: ${error.message}`);
        return { connected: false, tableReady: false };
      }

      this.isConnected.set(true);
      this.isTableReady.set(true);
      this.statusMessage.set('Supabase conectado e sincronizado com o banco de dados PostgreSQL!');
      this.addLog('Conexão ativa com o banco PostgreSQL do Supabase.');
      return { connected: true, tableReady: true };

    } catch (err: unknown) {
      console.warn('Falha de rede ao conectar com Supabase:', err);
      this.isConnected.set(false);
      this.isTableReady.set(false);
      this.statusMessage.set('Não foi possível conectar ao Supabase (verifique a internet).');
      return { connected: false, tableReady: false };
    } finally {
      this.isChecking.set(false);
    }
  }

  /**
   * Sincroniza lista de lojas locais para o Supabase (Upsert em lotes de 500)
   */
  async syncStores(stores: Store[]): Promise<boolean> {
    if (!stores || stores.length === 0) return true;
    try {
      const client = this.getClient();
      const recordsWithRoute = stores.map(s => ({
        id: s.id,
        luc: s.luc,
        contrato: s.contrato || null,
        name: s.name,
        active: s.active !== false,
        deactivated_at: s.deactivatedAt || null,
        deactivation_reason: s.deactivationReason || null,
        uses_luz: s.usesLuz !== false,
        uses_agua: s.usesAgua !== false,
        uses_gas: s.usesGas === true,
        route_order: s.routeOrder !== undefined && s.routeOrder !== null ? Number(s.routeOrder) : null,
        meter_number: s.meterNumber ? String(s.meterNumber).trim() : null,
        updated_at: s.updatedAt || new Date().toISOString()
      }));

      const CHUNK_SIZE = 500;
      for (let i = 0; i < recordsWithRoute.length; i += CHUNK_SIZE) {
        const chunk = recordsWithRoute.slice(i, i + CHUNK_SIZE);
        const { error } = await client.from('stores').upsert(chunk, { onConflict: 'id' });
        if (error) {
          if (error.code === 'PGRST205') {
            this.isTableReady.set(false);
            return false;
          }
          // Fallback transparente se route_order ou meter_number ainda não foram criadas no Supabase
          if (
            error.message?.includes('route_order') ||
            error.message?.includes('meter_number') ||
            error.code === '42703' ||
            error.code === 'PGRST204'
          ) {
            const fallbackRecords = chunk.map(({ route_order, meter_number, ...rest }) => rest);
            const { error: fallbackErr } = await client.from('stores').upsert(fallbackRecords, { onConflict: 'id' });
            if (fallbackErr) {
              console.error('Erro ao salvar lote de lojas no Supabase:', fallbackErr);
              return false;
            }
          } else {
            console.error('Erro ao salvar lojas no Supabase:', error);
            return false;
          }
        }
      }

      this.isTableReady.set(true);
      this.isConnected.set(true);
      this.addLog(`✓ ${stores.length} lojas sincronizadas no Supabase.`);
      this.lastSyncTimestamp.set(new Date().toISOString());
      return true;
    } catch (err) {
      console.error('Falha de rede ao sincronizar lojas no Supabase:', err);
      return false;
    }
  }

  /**
   * Exclui uma loja permanentemente do Supabase
   */
  async deleteStore(id: string): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client.from('stores').delete().eq('id', String(id));
      if (error) {
        console.warn('Erro ao excluir loja do Supabase:', error);
        return false;
      }
      this.addLog(`🗑️ Loja id "${id}" excluída definitivamente do Supabase.`);
      return true;
    } catch (err) {
      console.error('Falha de rede ao excluir loja no Supabase:', err);
      return false;
    }
  }

  /**
   * Busca todas as lojas cadastradas no Supabase paginando com .range() para evitar truncamento em 1000 registros
   */
  async fetchStores(): Promise<Store[] | null> {
    try {
      const client = this.getClient();
      const allRows: unknown[] = [];
      let from = 0;
      const pageSize = 1000;
      const maxPages = 100;

      for (let page = 0; page < maxPages; page++) {
        const { data, error } = await client
          .from('stores')
          .select('*')
          .order('luc', { ascending: true })
          .range(from, from + pageSize - 1);

        if (error) {
          if (error.code === 'PGRST205') this.isTableReady.set(false);
          return null;
        }

        if (!data || data.length === 0) break;
        allRows.push(...data);
        if (data.length < pageSize) break;
        from += pageSize;
      }

      const stores: Store[] = [];
      for (const rawRow of allRows) {
        const parsed = SupabaseStoreRowSchema.safeParse(rawRow);
        if (!parsed.success) continue;
        const row = parsed.data;
        stores.push({
          id: row.id,
          luc: row.luc,
          contrato: row.contrato !== undefined && row.contrato !== null && row.contrato !== '' ? String(row.contrato) : undefined,
          name: row.name,
          routeOrder: row.route_order !== undefined && row.route_order !== null ? Number(row.route_order) : undefined,
          meterNumber: row.meter_number !== undefined && row.meter_number !== null && String(row.meter_number).trim() !== ''
            ? String(row.meter_number).trim()
            : undefined,
          active: row.active !== false,
          deactivatedAt: row.deactivated_at || undefined,
          deactivationReason: row.deactivation_reason || undefined,
          usesLuz: row.uses_luz !== false,
          usesAgua: row.uses_agua !== false,
          usesGas: row.uses_gas === true,
          updatedAt: row.updated_at || undefined
        });
      }
      return stores;
    } catch {
      return null;
    }
  }

  /**
   * Salva um fechamento mensal de rateio no Supabase
   */
  async syncBill(type: string, month: string, data: BillData): Promise<boolean> {
    try {
      const client = this.getClient();
      const id = `${type}_${month}`;

      const { error } = await client.from('bills').upsert({
        id,
        type,
        month,
        data,
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });

      if (error) {
        if (error.code === 'PGRST205') this.isTableReady.set(false);
        console.warn('Erro ao salvar rateio no Supabase:', error);
        return false;
      }

      this.isTableReady.set(true);
      this.isConnected.set(true);
      this.addLog(`✓ Rateio de ${type.toUpperCase()} (${month}) sincronizado na nuvem.`);
      this.lastSyncTimestamp.set(new Date().toISOString());
      return true;
    } catch (err) {
      console.warn('Erro de rede ao salvar rateio no Supabase:', err);
      return false;
    }
  }

  /**
   * Exclui permanentemente um fechamento mensal de rateio do Supabase
   */
  async deleteBill(type: string, month: string): Promise<boolean> {
    try {
      const client = this.getClient();
      const id = `${type}_${month}`;
      const { error } = await client.from('bills').delete().eq('id', id);
      if (error) {
        console.warn('Erro ao excluir rateio do Supabase:', error);
        return false;
      }
      this.addLog(`🗑️ Rateio de ${type.toUpperCase()} (${month}) excluído do Supabase.`);
      return true;
    } catch (err) {
      console.warn('Falha de rede ao excluir rateio do Supabase:', err);
      return false;
    }
  }

  /**
   * Busca um fechamento mensal de rateio do Supabase
   */
  async fetchBill(type: string, month: string): Promise<BillData | null> {
    try {
      const client = this.getClient();
      const id = `${type}_${month}`;
      const { data, error } = await client.from('bills').select('data').eq('id', id).maybeSingle();

      if (error || !data) return null;
      return data.data as BillData;
    } catch {
      return null;
    }
  }

  /**
   * Faz upload da imagem para o Bucket 'meter-photos' no Supabase Storage
   * Retorna a URL pública da imagem ou null se o bucket não estiver disponível
   */
  async uploadPhotoToStorage(photo: MeterPhotoRecord): Promise<string | null> {
    try {
      if (!photo.photoDataUrl || !photo.photoDataUrl.startsWith('data:')) {
        return null;
      }
      const client = this.getClient();
      const base64Data = photo.photoDataUrl.split(',')[1];
      if (!base64Data) return null;

      const binaryStr = atob(base64Data);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'image/jpeg' });
      const filePath = `${photo.type}/${photo.month}/${photo.storeId}.jpg`;

      const { error } = await client.storage
        .from('meter-photos')
        .upload(filePath, blob, {
          contentType: 'image/jpeg',
          upsert: true
        });

      if (error) {
        // Se bucket ainda não existe no Storage, retorna null para fallback em base64
        return null;
      }

      const { data: publicUrlData } = client.storage
        .from('meter-photos')
        .getPublicUrl(filePath);

      const rawPublicUrl = publicUrlData?.publicUrl || null;
      const timestamp = new Date(photo.capturedAt).getTime() || Date.now();
      return rawPublicUrl ? `${rawPublicUrl}?t=${timestamp}` : null;
    } catch {
      return null;
    }
  }

  /**
   * Salva foto do medidor no Supabase (Storage + PostgreSQL)
   */
  async syncMeterPhoto(photo: MeterPhotoRecord): Promise<boolean> {
    try {
      const client = this.getClient();

      // Tenta upload para o bucket do Supabase Storage
      const storageUrl = await this.uploadPhotoToStorage(photo);
      const finalPhotoUrl = storageUrl || photo.photoDataUrl;

      const { error } = await client.from('meter_photos').upsert({
        id: photo.id,
        type: photo.type,
        month: photo.month,
        store_id: photo.storeId,
        store_name: photo.storeName,
        luc: photo.luc,
        reading_value: photo.readingValue,
        photo_data_url: finalPhotoUrl,
        captured_at: photo.capturedAt,
        note: photo.note || null
      }, { onConflict: 'id' });

      if (error) {
        if (error.code === 'PGRST205') this.isTableReady.set(false);
        console.error('Erro ao salvar foto na tabela meter_photos:', error);
        return false;
      }

      if (storageUrl) {
        photo.photoDataUrl = storageUrl;
      }
      photo.synced = true;

      this.addLog(`✓ Foto do medidor ${photo.luc} salva no Supabase (${storageUrl ? 'Storage Bucket + ' : ''}PostgreSQL).`);
      return true;
    } catch (e) {
      console.error('Falha geral ao sincronizar foto com Supabase:', e);
      return false;
    }
  }

  /**
   * Exclui foto do medidor permanentemente do Supabase (PostgreSQL e Storage Bucket)
   */
  async deleteMeterPhoto(type: string, month: string, storeId: string): Promise<boolean> {
    const id = `${type}_${month}_${storeId}`;
    try {
      const client = this.getClient();

      // 1. Exclui do banco de dados PostgreSQL
      const { error } = await client.from('meter_photos').delete().eq('id', id);
      if (error) {
        if (error.code === 'PGRST205') this.isTableReady.set(false);
        console.warn('Erro ao excluir foto do banco Supabase:', error);
        return false;
      }

      // 2. Exclui do Supabase Storage (se estiver armazenado no bucket)
      try {
        const filePath = `${type}/${month}/${storeId}.jpg`;
        await client.storage.from('meter-photos').remove([filePath]);
      } catch {}

      this.addLog(`🗑️ Foto do medidor (${id}) excluída do Supabase.`);
      return true;
    } catch (err) {
      console.warn('Falha de rede ao excluir foto do Supabase:', err);
      return false;
    }
  }

  /**
   * Busca fotos de medidores do Supabase para um mês e utilidade.
   * Retorna null em caso de falha de rede/banco para evitar apagar cache local indevidamente.
   */
  async fetchMeterPhotos(type: string, month: string): Promise<Record<string, MeterPhotoRecord> | null> {
    try {
      const client = this.getClient();
      const allRows: unknown[] = [];
      let from = 0;
      const pageSize = 1000;
      const maxPages = 100;

      for (let page = 0; page < maxPages; page++) {
        const { data, error } = await client.from('meter_photos')
          .select('*')
          .eq('type', type)
          .eq('month', month)
          .range(from, from + pageSize - 1);

        if (error) {
          if (error.code === 'PGRST205') this.isTableReady.set(false);
          return null;
        }
        if (!data || data.length === 0) break;
        allRows.push(...data);
        if (data.length < pageSize) break;
        from += pageSize;
      }

      const map: Record<string, MeterPhotoRecord> = {};
      for (const rawRow of allRows) {
        const parsed = SupabaseMeterPhotoRowSchema.safeParse(rawRow);
        if (!parsed.success) continue;
        const row = parsed.data;
        map[row.store_id] = {
          id: row.id,
          type: row.type,
          month: row.month,
          storeId: row.store_id,
          storeName: row.store_name,
          luc: row.luc,
          readingValue: Number(row.reading_value || 0),
          photoDataUrl: row.photo_data_url,
          capturedAt: row.captured_at,
          note: row.note || undefined,
          synced: true
        };
      }
      return map;
    } catch {
      return null;
    }
  }

  /**
   * Busca todos os rateios/fechamentos mensais do Supabase
   */
  async fetchAllBills(): Promise<Record<string, BillData> | null> {
    try {
      const client = this.getClient();
      const allRows: unknown[] = [];
      let from = 0;
      const pageSize = 1000;
      const maxPages = 100;

      for (let page = 0; page < maxPages; page++) {
        const { data, error } = await client
          .from('bills')
          .select('*')
          .range(from, from + pageSize - 1);

        if (error) {
          if (error.code === 'PGRST205') this.isTableReady.set(false);
          return null;
        }

        if (!data || data.length === 0) break;
        allRows.push(...data);
        if (data.length < pageSize) break;
        from += pageSize;
      }

      const map: Record<string, BillData> = {};
      for (const rawRow of allRows) {
        const parsed = SupabaseBillRowSchema.safeParse(rawRow);
        if (!parsed.success) continue;
        const row = parsed.data;
        if (row.type === 'config' || row.id.startsWith('__')) {
          continue;
        }
        if (row.data) {
          map[row.id] = row.data as unknown as BillData;
        }
      }
      return map;
    } catch {
      return null;
    }
  }

  /**
   * Zera / apaga todas as lojas no Supabase
   */
  async clearAllStores(): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client.from('stores').delete().neq('id', '___impossible___');
      if (error) {
        console.warn('Erro ao zerar tabela stores no Supabase:', error);
        return false;
      }
      this.addLog('🗑️ Todas as lojas foram apagadas do Supabase com sucesso.');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Inscreve-se nas alterações em tempo real da tabela "stores"
   */
  subscribeToStores(onChange: () => void): () => void {
    const client = this.getClient();
    const channelName = `stores_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stores' },
        (payload) => {
          this.addLog(`⚡ Alteração em tempo real recebida na tabela "stores" (${payload.eventType}).`);
          onChange();
        }
      )
      .subscribe();

    return () => {
      try {
        client.removeChannel(channel);
      } catch {}
    };
  }

  /**
   * Inscreve-se nas alterações em tempo real da tabela "bills"
   */
  subscribeToBills(onChange: () => void): () => void {
    const client = this.getClient();
    const channelName = `bills_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bills' },
        (payload) => {
          const newRec = SupabaseRealtimeRecordSchema.safeParse(payload.new);
          const oldRec = SupabaseRealtimeRecordSchema.safeParse(payload.old);
          const recId = String((newRec.success ? newRec.data.id : undefined) ?? (oldRec.success ? oldRec.data.id : undefined) ?? '');
          const recType = (newRec.success ? newRec.data.type : undefined) ?? (oldRec.success ? oldRec.data.type : undefined);
          if (recType === 'config' || recId.startsWith('__')) {
            return;
          }
          this.addLog(`⚡ Alteração em tempo real recebida na tabela "bills" (${payload.eventType}).`);
          onChange();
        }
      )
      .subscribe();

    return () => {
      try {
        client.removeChannel(channel);
      } catch {}
    };
  }

  /**
   * Inscreve-se nas alterações em tempo real da tabela "meter_photos"
   */
  subscribeToPhotos(onChange: (payload?: SupabasePhotoChangePayload) => void): () => void {
    const client = this.getClient();
    const channelName = `photos_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meter_photos' },
        (payload) => {
          this.addLog(`⚡ Alteração em tempo real recebida na tabela "meter_photos" (${payload.eventType}).`);
          onChange(payload as unknown as SupabasePhotoChangePayload);
        }
      )
      .subscribe();

    return () => {
      try {
        client.removeChannel(channel);
      } catch {}
    };
  }

  /**
   * Sincroniza um registro de conferência do técnico com a tabela "ocr_feedbacks" no Supabase.
   */
  async syncOcrFeedback(entry: OcrFeedbackEntry): Promise<boolean> {
    try {
      const client = this.getClient();
      const { ok, entries: existing } = await this.fetchOcrFeedbacksWithStatus();
      if (!ok) {
        // Evita sobrescrever a lista na nuvem com apenas 1 item se a leitura falhou
        return false;
      }
      const map = new Map(existing.map(e => [e.id, e]));
      map.set(entry.id, entry);
      const updatedList = Array.from(map.values())
        .sort((a, b) => (a.confirmedAt || '').localeCompare(b.confirmedAt || ''))
        .slice(-500);

      const { error } = await client.from('bills').upsert({
        id: '__ocr_feedbacks_v1__',
        type: 'config',
        month: 'global',
        data: { entries: updatedList },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });

      if (error) {
        return false;
      }
      this.addLog(`✓ Feedback OCR da loja ${entry.storeName} sincronizado com a nuvem.`);
      return true;
    } catch {
      return false;
    }
  }

  private async fetchOcrFeedbacksWithStatus(): Promise<{ ok: boolean; entries: OcrFeedbackEntry[] }> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('bills')
        .select('data')
        .eq('id', '__ocr_feedbacks_v1__')
        .maybeSingle();

      if (error) {
        return { ok: false, entries: [] };
      }

      if (data && data.data && Array.isArray(data.data.entries)) {
        return { ok: true, entries: data.data.entries as OcrFeedbackEntry[] };
      }

      return { ok: true, entries: [] };
    } catch {
      return { ok: false, entries: [] };
    }
  }

  /**
   * Busca registros de conferência consolidados da equipe na nuvem (Supabase).
   */
  async fetchOcrFeedbacks(): Promise<OcrFeedbackEntry[]> {
    const res = await this.fetchOcrFeedbacksWithStatus();
    return res.entries;
  }

  /** @deprecated Chaves de API de IA devem residir apenas no servidor (`/api/ai`). */
  async syncSystemAiKeys(_groqKey?: string, _geminiKey?: string): Promise<boolean> { return false; }

  /** Busca as chaves de IA compartilhadas pelo administrador no Supabase. */
  async fetchSystemAiKeys(): Promise<{ groqKey?: string; geminiKey?: string } | null> {
    try {
      const { data, error } = await this.getClient().from('bills').select('data').eq('id', '__system_ai_keys__').maybeSingle();
      return !error && data?.data ? (data.data as { groqKey?: string; geminiKey?: string }) : null;
    } catch { return null; }
  }

  async syncMonthlyStoreLists(lists: Record<string, string[]>): Promise<boolean> {
    return syncMonthlyStoreListsInRepo(() => this.getClient(), lists);
  }

  async fetchMonthlyStoreLists(): Promise<Record<string, string[]> | null> {
    return fetchMonthlyStoreListsFromRepo(() => this.getClient());
  }

  async syncHiddenFromTech(
    payloadOrHiddenIds: HiddenFromTechPayload,
    legacyHiddenLucs: string[] = []
  ): Promise<boolean> {
    return syncHiddenFromTechInRepo(() => this.getClient(), payloadOrHiddenIds, legacyHiddenLucs);
  }

  async fetchHiddenFromTech(): Promise<HiddenFromTechResult | null> {
    return fetchHiddenFromTechFromRepo(() => this.getClient());
  }

  async fetchAuditLogs(utilityType?: string, month?: string): Promise<any[] | null> {
    return fetchAuditLogsFromRepo(() => this.getClient(), utilityType, month);
  }

  async insertAuditLog(entry: Record<string, unknown>): Promise<boolean> {
    return insertAuditLogInRepo(() => this.getClient(), entry);
  }

  async fetchClosingApprovals(): Promise<any[] | null> {
    return fetchClosingApprovalsFromRepo(() => this.getClient());
  }

  async upsertClosingApproval(record: Record<string, unknown>): Promise<boolean> {
    return upsertClosingApprovalInRepo(() => this.getClient(), record);
  }

  async deleteClosingApproval(utilityType: string, month: string): Promise<boolean> {
    return deleteClosingApprovalInRepo(() => this.getClient(), utilityType, month);
  }

  async fetchVariationConfigs(): Promise<any[] | null> {
    return fetchVariationConfigsFromRepo(() => this.getClient());
  }

  async upsertVariationConfig(config: Record<string, unknown>): Promise<boolean> {
    return upsertVariationConfigInRepo(() => this.getClient(), config);
  }

  /**
   * Assina alterações em tempo real nas 3 tabelas de governança.
   */
  subscribeToGovernanceChanges(onChange: (table: GovernanceTable) => void): () => void {
    return subscribeToGovernanceChangesInRepo(
      () => this.getClient(),
      onChange,
      entry => this.addLog(entry)
    );
  }

  private addLog(entry: string) {
    const time = new Date().toLocaleTimeString('pt-BR');
    this.syncLog.update(prev => [`[${time}] ${entry}`, ...prev.slice(0, 49)]);
  }
}
