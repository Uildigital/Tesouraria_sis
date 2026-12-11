-- ============================================================================
-- Migração 003: Módulo de Ofertas de Culto (Envelopes + Comprovantes de Depósito)
-- Executar no SQL Editor do Supabase (idempotente — seguro para reexecução).
-- Recomendado clicar em "Run and enable RLS" (o backend usa service_role).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.worship_offerings (
  id TEXT PRIMARY KEY,
  service_date TEXT NOT NULL CHECK (service_date ~ '^\d{4}-\d{2}-\d{2}$'),
  service_name TEXT NOT NULL DEFAULT 'Culto de Domingo',
  envelope_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  deposited_amount NUMERIC(14, 2) NULL,
  deposit_date TEXT NULL CHECK (deposit_date IS NULL OR deposit_date ~ '^\d{4}-\d{2}-\d{2}$'),
  status TEXT NOT NULL DEFAULT 'pending_deposit' CHECK (status IN ('pending_deposit', 'deposited')),
  account TEXT NOT NULL DEFAULT 'Corrente' CHECK (account IN ('Corrente', 'Poupança')),
  counted_by TEXT NULL,
  notes TEXT NULL,
  envelope_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  receipt_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  transaction_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_worship_offerings_service_date
  ON public.worship_offerings (service_date DESC);

CREATE INDEX IF NOT EXISTS idx_worship_offerings_status
  ON public.worship_offerings (status);

-- ============================================================================
-- Migração Automática de Dados Temporários (caso usados em settings antes do SQL)
-- ============================================================================
INSERT INTO public.worship_offerings (
  id, service_date, service_name, envelope_amount, deposited_amount,
  deposit_date, status, account, counted_by, notes,
  envelope_urls, receipt_urls, transaction_id, created_at, updated_at
)
SELECT
  item->>'id',
  item->>'service_date',
  COALESCE(NULLIF(item->>'service_name', ''), 'Culto de Domingo'),
  COALESCE(NULLIF(item->>'envelope_amount', '')::NUMERIC(14, 2), 0),
  NULLIF(item->>'deposited_amount', '')::NUMERIC(14, 2),
  NULLIF(item->>'deposit_date', ''),
  CASE WHEN item->>'status' = 'deposited' THEN 'deposited' ELSE 'pending_deposit' END,
  CASE WHEN item->>'account' = 'Poupança' THEN 'Poupança' ELSE 'Corrente' END,
  NULLIF(item->>'counted_by', ''),
  NULLIF(item->>'notes', ''),
  COALESCE(item->'envelope_urls', '[]'::jsonb),
  COALESCE(item->'receipt_urls', '[]'::jsonb),
  NULLIF(item->>'transaction_id', ''),
  COALESCE(NULLIF(item->>'created_at', '')::TIMESTAMPTZ, NOW()),
  NOW()
FROM public.settings s,
LATERAL jsonb_array_elements(s.value::jsonb) AS item
WHERE s.key = 'worship_offerings_fallback'
  AND NULLIF(item->>'id', '') IS NOT NULL
  AND (item->>'service_date') ~ '^\d{4}-\d{2}-\d{2}$'
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.worship_offerings ENABLE ROW LEVEL SECURITY;
