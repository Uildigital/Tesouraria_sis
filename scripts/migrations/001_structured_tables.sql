-- ============================================================================
-- Migração 001: Tabelas Relacionais Dedicadas (substituindo JSON Blobs em settings)
-- Executar no SQL Editor do Supabase (idempotente — seguro para reexecução).
-- ============================================================================

-- 1. Conferências Mensais (substitui settings.reconciliations_data)
CREATE TABLE IF NOT EXISTS public.monthly_reconciliations (
  year INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2100),
  month INTEGER NOT NULL CHECK (month >= 0 AND month <= 11),
  corrente_value NUMERIC(14, 2),
  poupanca_value NUMERIC(14, 2),
  corrente_url TEXT,
  poupanca_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (year, month)
);

-- 2. Totais Históricos Mensais (substitui settings.historical_totals)
CREATE TABLE IF NOT EXISTS public.historical_monthly_totals (
  year INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2100),
  month INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  income NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expense NUMERIC(14, 2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (year, month)
);

-- 3. Deduções / Recursos de Terceiros e Repasses (substitui settings.comparative_deductions)
CREATE TABLE IF NOT EXISTS public.third_party_deductions (
  id TEXT PRIMARY KEY,
  fiscal_year INTEGER NOT NULL CHECK (fiscal_year >= 2000 AND fiscal_year <= 2100),
  description TEXT NOT NULL,
  income NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expense NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_third_party_deductions_year
  ON public.third_party_deductions (fiscal_year);

-- ============================================================================
-- Migração Automática de Dados Existentes em public.settings (Idempotente)
-- ============================================================================

-- A) Migrar reconciliations_data
INSERT INTO public.monthly_reconciliations (year, month, corrente_value, poupanca_value, corrente_url, poupanca_url)
SELECT
  split_part(kv.key, '-', 1)::INTEGER AS year,
  split_part(kv.key, '-', 2)::INTEGER AS month,
  NULLIF(kv.value->>'correnteValue', '')::NUMERIC(14, 2) AS corrente_value,
  NULLIF(kv.value->>'poupancaValue', '')::NUMERIC(14, 2) AS poupanca_value,
  NULLIF(kv.value->>'correnteUrl', '') AS corrente_url,
  NULLIF(kv.value->>'poupancaUrl', '') AS poupanca_url
FROM public.settings s,
LATERAL jsonb_each(s.value::jsonb) AS kv(key, value)
WHERE s.key = 'reconciliations_data'
  AND kv.key ~ '^\d{4}-\d{1,2}$'
ON CONFLICT (year, month) DO UPDATE SET
  corrente_value = EXCLUDED.corrente_value,
  poupanca_value = EXCLUDED.poupanca_value,
  corrente_url = EXCLUDED.corrente_url,
  poupanca_url = EXCLUDED.poupanca_url,
  updated_at = NOW();

-- B) Migrar historical_totals
INSERT INTO public.historical_monthly_totals (year, month, income, expense)
SELECT
  y.key::INTEGER AS year,
  m.key::INTEGER AS month,
  COALESCE(NULLIF(m.value->>'income', '')::NUMERIC(14, 2), 0) AS income,
  COALESCE(NULLIF(m.value->>'expense', '')::NUMERIC(14, 2), 0) AS expense
FROM public.settings s,
LATERAL jsonb_each(s.value::jsonb) AS y(key, value),
LATERAL jsonb_each(y.value) AS m(key, value)
WHERE s.key = 'historical_totals'
  AND y.key ~ '^\d{4}$'
  AND m.key ~ '^\d{1,2}$'
ON CONFLICT (year, month) DO UPDATE SET
  income = EXCLUDED.income,
  expense = EXCLUDED.expense,
  updated_at = NOW();

-- C) Migrar comparative_deductions
INSERT INTO public.third_party_deductions (id, fiscal_year, description, income, expense)
SELECT
  COALESCE(NULLIF(item->>'id', ''), md5(y.key || '-' || COALESCE(item->>'description', ''))) AS id,
  y.key::INTEGER AS fiscal_year,
  COALESCE(item->>'description', 'Repasse de terceiros') AS description,
  COALESCE(NULLIF(item->>'income', '')::NUMERIC(14, 2), 0) AS income,
  COALESCE(NULLIF(item->>'expense', '')::NUMERIC(14, 2), 0) AS expense
FROM public.settings s,
LATERAL jsonb_each(s.value::jsonb) AS y(key, value),
LATERAL jsonb_array_elements(y.value) AS item
WHERE s.key = 'comparative_deductions'
  AND y.key ~ '^\d{4}$'
ON CONFLICT (id) DO UPDATE SET
  description = EXCLUDED.description,
  income = EXCLUDED.income,
  expense = EXCLUDED.expense;

ALTER TABLE public.monthly_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historical_monthly_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.third_party_deductions ENABLE ROW LEVEL SECURITY;
