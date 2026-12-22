import { Injectable, signal, computed } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { assertSafeSupabaseKey } from './security-sanitizer.service';
import { Store } from './store.service';
import { BillData } from './history.service';
import { MeterPhotoRecord } from './indexed-db.service';
import { OcrFeedbackEntry } from '../models';
import {
  SupabaseBillRowSchema,
  SupabaseHiddenFromTechUtilitySchema,
  SupabaseMeterPhotoRowSchema,
  SupabaseRealtimeRecordSchema,
  SupabaseStoreRowSchema,
} from '../models/schemas/supabase.schema';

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
  readonly schemaSql = `
-- =========================================================================
-- BANCO DE DADOS SHOPPING RATEIO - SUPABASE POSTGRESQL SCHEMA
-- Execute este script no SQL Editor do Supabase (Dashboard -> SQL Editor)
-- =========================================================================

-- 1. Tabela de Lojas / Inquilinos (stores)
CREATE TABLE IF NOT EXISTS public.stores (
  id TEXT PRIMARY KEY,
  luc TEXT NOT NULL,
  contrato TEXT,
  name TEXT NOT NULL,
  route_order INTEGER,
  meter_number TEXT,
  active BOOLEAN DEFAULT TRUE,
  deactivated_at TEXT,
  deactivation_reason TEXT,
  uses_luz BOOLEAN DEFAULT TRUE,
  uses_agua BOOLEAN DEFAULT TRUE,
  uses_gas BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Garante colunas de rota e medidor em bancos já criados
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS route_order INTEGER;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS meter_number TEXT;

-- 2. Tabela de Fechamentos Mensais de Rateio (bills)
CREATE TABLE IF NOT EXISTS public.bills (
  id TEXT PRIMARY KEY,           -- Ex: 'luz_2026-10' ou 'agua_2026-10'
  type TEXT NOT NULL,            -- 'luz', 'agua', 'gas'
  month TEXT NOT NULL,           -- 'YYYY-MM'
  data JSONB NOT NULL,           -- Leituras, custos e rateio completo
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Tabela de Evidências Fotográficas dos Medidores (meter_photos)
CREATE TABLE IF NOT EXISTS public.meter_photos (
  id TEXT PRIMARY KEY,           -- Ex: 'luz_2026-10_storeId'
  type TEXT NOT NULL,            -- 'luz', 'agua', 'gas'
  month TEXT NOT NULL,           -- 'YYYY-MM'
  store_id TEXT NOT NULL,
  store_name TEXT NOT NULL,
  luc TEXT NOT NULL,
  reading_value NUMERIC DEFAULT 0,
  photo_data_url TEXT NOT NULL,  -- Base64 comprimida com marca d'água
  captured_at TIMESTAMPTZ DEFAULT NOW(),
  note TEXT
);

-- 4. Tabela de Fila de Sincronização Offline (sync_queue)
CREATE TABLE IF NOT EXISTS public.sync_queue (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type TEXT NOT NULL,
  month TEXT NOT NULL,
  data JSONB NOT NULL,
  timestamp TIMESTAMPTZ DEFAULT NOW(),
  synced BOOLEAN DEFAULT FALSE
);

-- 5. Tabela de Feedbacks do OCR (Opcional - o app também sincroniza via bills)
CREATE TABLE IF NOT EXISTS public.ocr_feedbacks (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  store_name TEXT NOT NULL,
  utility_type TEXT NOT NULL,
  month TEXT NOT NULL,
  ocr_value NUMERIC NOT NULL,
  final_value NUMERIC NOT NULL,
  was_corrected BOOLEAN DEFAULT FALSE,
  detected_digits TEXT,
  meter_type TEXT,
  confidence TEXT,
  provider TEXT,
  model_name TEXT,
  fallback_used BOOLEAN DEFAULT FALSE,
  confirmed_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5b. Tabelas de Governança, Auditoria e Configurações Multi-Usuário
CREATE TABLE IF NOT EXISTS public.rateio_audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  utility_type TEXT NOT NULL,
  month TEXT NOT NULL,
  store_id TEXT,
  luc TEXT,
  field TEXT,
  previous_value JSONB,
  new_value JSONB,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_rateio_audit_logs_utility_month
  ON public.rateio_audit_logs (utility_type, month, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_rateio_audit_logs_store_id
  ON public.rateio_audit_logs (store_id);

CREATE TABLE IF NOT EXISTS public.rateio_closing_approvals (
  id TEXT PRIMARY KEY,
  utility_type TEXT NOT NULL,
  month TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'pending',
  analyst_reviewed_by TEXT,
  analyst_reviewed_at TIMESTAMPTZ,
  manager_approved_by TEXT,
  manager_approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.rateio_variation_configs (
  utility_type TEXT PRIMARY KEY,
  threshold_pct INTEGER NOT NULL DEFAULT 30,
  require_evidence_for_high_variation BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Habilitar Row Level Security (RLS) com Acesso Aberto para a Chave Publicada
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocr_feedbacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_closing_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_variation_configs ENABLE ROW LEVEL SECURITY;

-- Políticas de Leitura e Escrita Públicas (Chave Publishable / Anônima)
-- Para restringir a usuários autenticados (Supabase Auth), troque USING (true) WITH CHECK (true)
-- por: TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL)
DROP POLICY IF EXISTS "Public access for stores" ON public.stores;
CREATE POLICY "Public access for stores" ON public.stores FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for bills" ON public.bills;
CREATE POLICY "Public access for bills" ON public.bills FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for meter_photos" ON public.meter_photos;
CREATE POLICY "Public access for meter_photos" ON public.meter_photos FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for sync_queue" ON public.sync_queue;
CREATE POLICY "Public access for sync_queue" ON public.sync_queue FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for ocr_feedbacks" ON public.ocr_feedbacks;
CREATE POLICY "Public access for ocr_feedbacks" ON public.ocr_feedbacks FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for rateio_audit_logs" ON public.rateio_audit_logs;
DROP POLICY IF EXISTS "Public select for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Public select for rateio_audit_logs" ON public.rateio_audit_logs FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Public insert for rateio_audit_logs" ON public.rateio_audit_logs FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for rateio_closing_approvals" ON public.rateio_closing_approvals;
CREATE POLICY "Public access for rateio_closing_approvals" ON public.rateio_closing_approvals FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for rateio_variation_configs" ON public.rateio_variation_configs;
CREATE POLICY "Public access for rateio_variation_configs" ON public.rateio_variation_configs FOR ALL USING (true) WITH CHECK (true);

-- 6. Habilitar Realtime nas Tabelas (idempotente)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.stores;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.bills;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.meter_photos;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rateio_audit_logs;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rateio_closing_approvals;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rateio_variation_configs;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 7. Criar Bucket de Armazenamento de Fotos no Supabase Storage (meter-photos)
INSERT INTO storage.buckets (id, name, public) 
VALUES ('meter-photos', 'meter-photos', true) 
ON CONFLICT (id) DO UPDATE SET public = true;

-- Políticas de Acesso Público ao Bucket de Fotos
DROP POLICY IF EXISTS "Public access to meter-photos" ON storage.objects;
CREATE POLICY "Public access to meter-photos" ON storage.objects 
FOR ALL USING (bucket_id = 'meter-photos') WITH CHECK (bucket_id = 'meter-photos');
`;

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

  /**
   * Sincroniza as chaves de API da IA com a nuvem para que técnicos no celular não precisem configurá-las manualmente.
   */
  async syncSystemAiKeys(groqKey?: string, geminiKey?: string): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client.from('bills').upsert({
        id: '__system_ai_keys__',
        type: 'config',
        month: 'global',
        data: { groqKey: groqKey || '', geminiKey: geminiKey || '' },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      return !error;
    } catch {
      return false;
    }
  }

  /**
   * Busca as chaves de IA compartilhadas pelo administrador no Supabase.
   */
  async fetchSystemAiKeys(): Promise<{ groqKey?: string; geminiKey?: string } | null> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('bills')
        .select('data')
        .eq('id', '__system_ai_keys__')
        .maybeSingle();
      if (error || !data || !data.data) return null;
      return data.data as { groqKey?: string; geminiKey?: string };
    } catch {
      return null;
    }
  }

  /**
   * Sincroniza as listas de lojas por vigência mensal no Supabase (configuração compartilhada).
   */
  async syncMonthlyStoreLists(lists: Record<string, string[]>): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client.from('bills').upsert({
        id: '__monthly_store_lists_v1__',
        type: 'config',
        month: 'global',
        data: { lists },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      return !error;
    } catch {
      return false;
    }
  }

  /**
   * Busca as listas de lojas por vigência mensal armazenadas no Supabase.
   */
  async fetchMonthlyStoreLists(): Promise<Record<string, string[]> | null> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('bills')
        .select('data')
        .eq('id', '__monthly_store_lists_v1__')
        .maybeSingle();

      if (!error && data && data.data && data.data.lists) {
        return data.data.lists as Record<string, string[]>;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Sincroniza a configuração independente por utilidade (Luz, Água, Gás) de lojas ocultas para o Técnico em Campo (TEC) no Supabase.
   */
  async syncHiddenFromTech(
    payloadOrHiddenIds:
      | {
          version: 2;
          byUtility: {
            luz: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
            agua: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
            gas: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
          };
        }
      | string[],
    legacyHiddenLucs: string[] = []
  ): Promise<boolean> {
    try {
      const client = this.getClient();
      const dataPayload = Array.isArray(payloadOrHiddenIds)
        ? { hiddenIds: payloadOrHiddenIds, hiddenLucs: legacyHiddenLucs }
        : payloadOrHiddenIds;

      const { error } = await client.from('bills').upsert({
        id: '__hidden_from_tech_v1__',
        type: 'config',
        month: 'global',
        data: dataPayload,
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      return !error;
    } catch {
      return false;
    }
  }

  /**
   * Busca a configuração por utilidade (Luz, Água, Gás) de lojas ocultas para o Técnico em Campo (TEC) no Supabase,
   * preservando retrocompatibilidade transparente com o formato v1 legado.
   */
  async fetchHiddenFromTech(): Promise<{
    version?: number;
    byUtility?: {
      luz: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
      agua: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
      gas: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
    };
    hiddenIds: string[];
    hiddenLucs: string[];
  } | null> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('bills')
        .select('data')
        .eq('id', '__hidden_from_tech_v1__')
        .maybeSingle();

      if (!error && data && data.data) {
        const raw = data.data;
        if (raw.byUtility && typeof raw.byUtility === 'object') {
          const norm = (u: unknown) => {
            const parsed = SupabaseHiddenFromTechUtilitySchema.safeParse(u);
            return parsed.success
              ? parsed.data
              : { hiddenIds: [], hiddenLucs: [], hiddenContratos: [] };
          };
          return {
            version: 2,
            byUtility: {
              luz: norm(raw.byUtility.luz),
              agua: norm(raw.byUtility.agua),
              gas: norm(raw.byUtility.gas)
            },
            hiddenIds: [],
            hiddenLucs: []
          };
        }

        return {
          hiddenIds: Array.isArray(raw.hiddenIds) ? raw.hiddenIds : [],
          hiddenLucs: Array.isArray(raw.hiddenLucs) ? raw.hiddenLucs : [],
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  private isGovernanceMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
    if (!error) return false;
    const code = error.code;
    const msg = error.message || '';
    return (
      code === 'PGRST205' ||
      code === '42P01' ||
      msg.includes('Could not find the table') ||
      msg.includes('schema cache') ||
      msg.includes('does not exist')
    );
  }

  /**
   * Busca logs de auditoria no Supabase (opcionalmente filtrados por utilidade e mês).
   * Retorna null graciosamente caso a tabela ainda não exista ou haja falha de rede.
   */
  async fetchAuditLogs(utilityType?: string, month?: string): Promise<any[] | null> {
    try {
      const client = this.getClient();
      let query = client
        .from('rateio_audit_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(500);

      if (utilityType) {
        query = query.eq('utility_type', utilityType);
      }
      if (month) {
        query = query.eq('month', month);
      }

      const { data, error } = await query;
      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao buscar logs de auditoria no Supabase:', error);
        }
        return null;
      }

      return Array.isArray(data) ? data : [];
    } catch {
      return null;
    }
  }

  /**
   * Insere (de forma idempotente e append-only, sem UPDATE) um registro de auditoria no Supabase.
   */
  async insertAuditLog(entry: Record<string, unknown>): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client
        .from('rateio_audit_logs')
        .upsert(entry, { onConflict: 'id', ignoreDuplicates: true });

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao salvar log de auditoria no Supabase:', error);
        }
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Busca aprovações de fechamento em 2 níveis armazenadas no Supabase.
   */
  async fetchClosingApprovals(): Promise<any[] | null> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('rateio_closing_approvals')
        .select('*');

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao buscar aprovações de fechamento no Supabase:', error);
        }
        return null;
      }

      return Array.isArray(data) ? data : [];
    } catch {
      return null;
    }
  }

  /**
   * Salva ou atualiza uma aprovação de fechamento em 2 níveis no Supabase.
   */
  async upsertClosingApproval(record: Record<string, unknown>): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client
        .from('rateio_closing_approvals')
        .upsert(record, { onConflict: 'id' });

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao salvar aprovação de fechamento no Supabase:', error);
        }
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Remove uma aprovação de fechamento no Supabase (ao reiniciar aprovação do mês).
   */
  async deleteClosingApproval(utilityType: string, month: string): Promise<boolean> {
    try {
      const client = this.getClient();
      const id = `${utilityType}:${month}`;
      const { error } = await client
        .from('rateio_closing_approvals')
        .delete()
        .eq('id', id);

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao excluir aprovação de fechamento no Supabase:', error);
        }
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Busca configurações de limiar de variação e exigência de evidência no Supabase.
   */
  async fetchVariationConfigs(): Promise<any[] | null> {
    try {
      const client = this.getClient();
      const { data, error } = await client
        .from('rateio_variation_configs')
        .select('*');

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao buscar configurações de variação no Supabase:', error);
        }
        return null;
      }

      return Array.isArray(data) ? data : [];
    } catch {
      return null;
    }
  }

  /**
   * Salva ou atualiza a configuração de variação de uma utilidade no Supabase.
   */
  async upsertVariationConfig(config: Record<string, unknown>): Promise<boolean> {
    try {
      const client = this.getClient();
      const { error } = await client
        .from('rateio_variation_configs')
        .upsert(config, { onConflict: 'utility_type' });

      if (error) {
        if (!this.isGovernanceMissingTableError(error)) {
          console.warn('Erro ao salvar configuração de variação no Supabase:', error);
        }
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private addLog(entry: string) {
    const time = new Date().toLocaleTimeString('pt-BR');
    this.syncLog.update(prev => [`[${time}] ${entry}`, ...prev.slice(0, 49)]);
  }
}
