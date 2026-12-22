/**
 * Script SQL completo e idempotente para criação das tabelas no Supabase SQL Editor.
 */
export const SUPABASE_SCHEMA_SQL = `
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
-- Ou execute supabase/migrations/20261222_governance_rls_strict_auth.sql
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
