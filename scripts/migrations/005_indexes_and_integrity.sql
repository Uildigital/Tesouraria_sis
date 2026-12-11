-- ============================================================================
-- Migration 005: Índices de performance para consultas financeiras e auditoria
-- Idempotente — seguro para executar múltiplas vezes no Supabase SQL Editor.
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.transactions') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_transactions_date_desc ON public.transactions (date DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_category_id ON public.transactions (category_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON public.transactions (account, date DESC);
  END IF;

  IF to_regclass('public.categories') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON public.categories (parent_id);
    CREATE INDEX IF NOT EXISTS idx_categories_type ON public.categories (type);
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc ON public.audit_logs (created_at DESC);
  END IF;

  IF to_regclass('public.monthly_bill_items') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_monthly_bill_items_tx_id ON public.monthly_bill_items (transaction_id);
  END IF;

  IF to_regclass('public.worship_offerings') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_worship_offerings_tx_id ON public.worship_offerings (transaction_id);
  END IF;
END $$;
