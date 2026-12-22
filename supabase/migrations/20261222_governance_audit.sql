-- =========================================================================
-- MIGRAÇÃO: Governança, Trilha de Auditoria e Configurações Multi-Usuário
-- Data: 2026-12-22
-- Script 100% idempotente para execução no SQL Editor do Supabase.
-- =========================================================================

-- 1. Trilha de Auditoria (rateio_audit_logs)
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

-- 2. Aprovação em 2 Níveis do Fechamento (rateio_closing_approvals)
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

-- 3. Configurações de Limiar de Variação e Evidência (rateio_variation_configs)
CREATE TABLE IF NOT EXISTS public.rateio_variation_configs (
  utility_type TEXT PRIMARY KEY,
  threshold_pct INTEGER NOT NULL DEFAULT 30,
  require_evidence_for_high_variation BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Habilitar Row Level Security (RLS)
ALTER TABLE public.rateio_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_closing_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_variation_configs ENABLE ROW LEVEL SECURITY;

-- Políticas de Leitura e Escrita Públicas (padrão atual da chave Publishable / Anônima)
-- Dica de segurança: caso o projeto utilize Supabase Auth e queira restringir o acesso
-- apenas a usuários autenticados, substitua USING (true) / WITH CHECK (true) por:
--   TO authenticated USING (auth.uid() IS NOT NULL)
--   TO authenticated WITH CHECK (auth.uid() IS NOT NULL)
-- rateio_audit_logs é estritamente append-only (somente SELECT e INSERT; sem UPDATE/DELETE).
DROP POLICY IF EXISTS "Public access for rateio_audit_logs" ON public.rateio_audit_logs;
DROP POLICY IF EXISTS "Public select for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Public select for rateio_audit_logs"
  ON public.rateio_audit_logs FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Public insert for rateio_audit_logs"
  ON public.rateio_audit_logs FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for rateio_closing_approvals" ON public.rateio_closing_approvals;
CREATE POLICY "Public access for rateio_closing_approvals"
  ON public.rateio_closing_approvals FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for rateio_variation_configs" ON public.rateio_variation_configs;
CREATE POLICY "Public access for rateio_variation_configs"
  ON public.rateio_variation_configs FOR ALL USING (true) WITH CHECK (true);

-- 5. Habilitar Realtime nas 3 Tabelas de Governança (idempotente)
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
