-- ============================================================================
-- Migração 004: Blindagem explícita de Row Level Security (RLS) em todo o schema
-- Como o backend Express acessa o banco exclusivamente via service_role key
-- (que ignora RLS), ativar RLS sem políticas permissivas para anon/authenticated
-- bloqueia qualquer acesso direto via PostgREST usando a VITE_SUPABASE_ANON_KEY.
-- Idempotente — seguro para reexecução no SQL Editor do Supabase.
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'users',
    'categories',
    'transactions',
    'settings',
    'audit_logs',
    'monthly_reconciliations',
    'historical_monthly_totals',
    'third_party_deductions',
    'recurring_bills',
    'monthly_bill_items',
    'worship_offerings'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END IF;
  END LOOP;
END $$;
