-- =========================================================================
-- MIGRAÇÃO OPCIONAL: RLS Estrito com Supabase Auth nas Tabelas de Governança
-- Data: 2026-12-22
-- Script 100% idempotente. Execute APENAS quando o Supabase Auth estiver
-- habilitado e obrigatório para todos os usuários em produção.
-- =========================================================================

-- 1. Garantir RLS habilitado nas 3 tabelas de governança
ALTER TABLE public.rateio_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_closing_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rateio_variation_configs ENABLE ROW LEVEL SECURITY;

-- 2. Remover políticas públicas anteriores (se existirem)
DROP POLICY IF EXISTS "Public access for rateio_audit_logs" ON public.rateio_audit_logs;
DROP POLICY IF EXISTS "Public select for rateio_audit_logs" ON public.rateio_audit_logs;
DROP POLICY IF EXISTS "Public insert for rateio_audit_logs" ON public.rateio_audit_logs;

DROP POLICY IF EXISTS "Public access for rateio_closing_approvals" ON public.rateio_closing_approvals;
DROP POLICY IF EXISTS "Public access for rateio_variation_configs" ON public.rateio_variation_configs;

-- 3. Políticas estritas para rateio_audit_logs (append-only: somente SELECT e INSERT; sem UPDATE/DELETE)
DROP POLICY IF EXISTS "Authenticated select for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Authenticated select for rateio_audit_logs"
  ON public.rateio_audit_logs
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Authenticated insert for rateio_audit_logs" ON public.rateio_audit_logs;
CREATE POLICY "Authenticated insert for rateio_audit_logs"
  ON public.rateio_audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

-- 4. Políticas estritas para rateio_closing_approvals
DROP POLICY IF EXISTS "Authenticated access for rateio_closing_approvals" ON public.rateio_closing_approvals;
CREATE POLICY "Authenticated access for rateio_closing_approvals"
  ON public.rateio_closing_approvals
  FOR ALL
  TO authenticated
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

-- 5. Políticas estritas para rateio_variation_configs
DROP POLICY IF EXISTS "Authenticated access for rateio_variation_configs" ON public.rateio_variation_configs;
CREATE POLICY "Authenticated access for rateio_variation_configs"
  ON public.rateio_variation_configs
  FOR ALL
  TO authenticated
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);
