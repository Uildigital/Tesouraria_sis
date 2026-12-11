-- ============================================================================
-- Migração 002: Módulo de Contas a Pagar (Recorrentes + Controle Mensal)
-- Executar no SQL Editor do Supabase (idempotente — seguro para reexecução).
-- Recomendado clicar em "Run and enable RLS" (o backend usa service_role).
-- ============================================================================

-- 1. Cadastro de Contas Fixas Mensais (ex.: Água, Luz, Côngrua, Zelador, Contabilidade)
CREATE TABLE IF NOT EXISTS public.recurring_bills (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category_id TEXT NULL,
  due_day INTEGER NOT NULL DEFAULT 10 CHECK (due_day >= 1 AND due_day <= 31),
  default_amount NUMERIC(14, 2) NULL,
  account TEXT NOT NULL DEFAULT 'Corrente' CHECK (account IN ('Corrente', 'Poupança')),
  notes TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recurring_bills_active
  ON public.recurring_bills (is_active, due_day);

-- 2. Controle Mensal de Contas (baixas das contas fixas + contas avulsas do mês)
CREATE TABLE IF NOT EXISTS public.monthly_bill_items (
  id TEXT PRIMARY KEY,
  year_month TEXT NOT NULL CHECK (year_month ~ '^\d{4}-\d{2}$'),
  recurring_bill_id TEXT NULL REFERENCES public.recurring_bills(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  category_id TEXT NULL,
  due_day INTEGER NOT NULL DEFAULT 10 CHECK (due_day >= 1 AND due_day <= 31),
  expected_amount NUMERIC(14, 2) NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'skipped')),
  paid_amount NUMERIC(14, 2) NULL,
  paid_date TEXT NULL,
  transaction_id TEXT NULL,
  account TEXT NOT NULL DEFAULT 'Corrente' CHECK (account IN ('Corrente', 'Poupança')),
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_monthly_bill_items_ym
  ON public.monthly_bill_items (year_month, due_day);

CREATE UNIQUE INDEX IF NOT EXISTS idx_monthly_bill_items_unique_recurring
  ON public.monthly_bill_items (year_month, recurring_bill_id)
  WHERE recurring_bill_id IS NOT NULL;

-- ============================================================================
-- Migração Automática de Dados Temporários (caso usados em settings antes do SQL)
-- ============================================================================
INSERT INTO public.recurring_bills (id, title, category_id, due_day, default_amount, account, notes, is_active, created_at, updated_at)
SELECT
  item->>'id',
  COALESCE(item->>'title', 'Conta Fixa'),
  NULLIF(item->>'category_id', ''),
  GREATEST(1, LEAST(31, COALESCE(NULLIF(item->>'due_day', '')::INTEGER, 10))),
  NULLIF(item->>'default_amount', '')::NUMERIC(14, 2),
  CASE WHEN item->>'account' = 'Poupança' THEN 'Poupança' ELSE 'Corrente' END,
  NULLIF(item->>'notes', ''),
  COALESCE((item->>'is_active')::BOOLEAN, TRUE),
  COALESCE(NULLIF(item->>'created_at', '')::TIMESTAMPTZ, NOW()),
  NOW()
FROM public.settings s,
LATERAL jsonb_array_elements(s.value::jsonb) AS item
WHERE s.key = 'recurring_bills_fallback'
  AND NULLIF(item->>'id', '') IS NOT NULL
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.monthly_bill_items (id, year_month, recurring_bill_id, title, category_id, due_day, expected_amount, status, paid_amount, paid_date, transaction_id, account, notes, created_at, updated_at)
SELECT
  item->>'id',
  item->>'year_month',
  NULLIF(item->>'recurring_bill_id', ''),
  COALESCE(item->>'title', 'Conta'),
  NULLIF(item->>'category_id', ''),
  GREATEST(1, LEAST(31, COALESCE(NULLIF(item->>'due_day', '')::INTEGER, 10))),
  NULLIF(item->>'expected_amount', '')::NUMERIC(14, 2),
  CASE WHEN item->>'status' IN ('pending', 'paid', 'skipped') THEN item->>'status' ELSE 'pending' END,
  NULLIF(item->>'paid_amount', '')::NUMERIC(14, 2),
  NULLIF(item->>'paid_date', ''),
  NULLIF(item->>'transaction_id', ''),
  CASE WHEN item->>'account' = 'Poupança' THEN 'Poupança' ELSE 'Corrente' END,
  NULLIF(item->>'notes', ''),
  COALESCE(NULLIF(item->>'created_at', '')::TIMESTAMPTZ, NOW()),
  NOW()
FROM public.settings s,
LATERAL jsonb_array_elements(s.value::jsonb) AS item
WHERE s.key = 'monthly_bill_items_fallback'
  AND NULLIF(item->>'id', '') IS NOT NULL
  AND (item->>'year_month') ~ '^\d{4}-\d{2}$'
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.recurring_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_bill_items ENABLE ROW LEVEL SECURITY;
