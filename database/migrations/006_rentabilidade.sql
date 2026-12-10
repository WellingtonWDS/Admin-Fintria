-- Fase 4 — Rentabilidade: gasto da operação por mês (do Custo da hora ou informado), receitas
-- avulsas por empresa, tempo contratado por empresa (previsto) e a consulta que reúne receita,
-- tempo apontado e equipe para os cálculos (feitos no backend: assets/js/shared/rentabilidade.js).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.modules (key, name, description, position, available) VALUES
 ('rentabilidade', 'Rentabilidade', 'Receita × gasto da operação por empresa, capacidade da equipe, previsto × real, tendência e simulador.', 45, true);

-- Gasto da operação do mês. Sem registro = usa o custo mensal do Custo da hora (Precificação).
CREATE TABLE adm_private.profit_months (
 month date PRIMARY KEY CHECK (extract(day FROM month) = 1),
 cost_source text NOT NULL CHECK (cost_source IN ('custos', 'informado')),
 cost_amount numeric(14, 2) CHECK (cost_amount IS NULL OR cost_amount BETWEEN 0 AND 100000000),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (cost_source = 'custos' OR cost_amount IS NOT NULL)
);

-- Receitas avulsas (serviços extras cobrados à parte) de uma empresa num mês.
CREATE TABLE adm_private.company_extra_revenue (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 month date NOT NULL CHECK (extract(day FROM month) = 1),
 description text NOT NULL CHECK (description = btrim(description) AND length(description) BETWEEN 1 AND 160),
 amount numeric(12, 2) NOT NULL CHECK (amount > 0 AND amount <= 10000000),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_extra_revenue_month ON adm_private.company_extra_revenue (month, company_id);

-- Tempo contratado por mês (minutos). Sem registro = tempo dos serviços do plano vinculado.
CREATE TABLE adm_private.company_planned_time (
 company_id uuid PRIMARY KEY REFERENCES adm_private.companies ON DELETE CASCADE,
 minutes integer NOT NULL CHECK (minutes BETWEEN 0 AND 100000),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE adm_private.profit_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.company_extra_revenue ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.company_planned_time ENABLE ROW LEVEL SECURITY;

-- Tudo o que os cálculos precisam entre p_from e p_to (primeiros dias de mês).
CREATE FUNCTION adm_api.profit_data(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade'); fim date;
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR extract(day FROM p_from) <> 1 OR extract(day FROM p_to) <> 1 OR p_to < p_from OR p_to > p_from + interval '24 months' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 fim := (p_to + interval '1 month')::date;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('rentabilidade', true),
  'costs', (SELECT doc FROM adm_private.pricing_costs LIMIT 1),
  'calendar', (SELECT jsonb_build_object('carnaval', doc->'carnaval', 'corpusChristi', doc->'corpusChristi', 'quartaCinzas', doc->'quartaCinzas', 'feriados', doc->'feriados') FROM adm_private.tasks_config),
  'months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'source', m.cost_source, 'amount', m.cost_amount, 'notes', m.notes,
     'updatedAt', m.updated_at, 'updatedBy', (SELECT name FROM adm_private.users WHERE id = m.updated_by)))
    FROM adm_private.profit_months m WHERE m.month BETWEEN p_from AND p_to), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'status', c.status, 'clientSince', c.client_since, 'contractEnd', c.contract_end,
     'lead', (SELECT u.name FROM adm_private.company_members cm JOIN adm_private.users u ON u.id = cm.user_id WHERE cm.company_id = c.id AND cm.lead),
     'fees', coalesce((SELECT jsonb_agg(jsonb_build_object('startsOn', f.starts_on, 'amount', f.amount) ORDER BY f.starts_on) FROM adm_private.company_fees f WHERE f.company_id = c.id), '[]'::jsonb),
     'plan', (SELECT jsonb_build_object('table', t.name, 'name', p->>'nome',
        'minutes', coalesce((SELECT sum((s->>'minutos')::numeric) FROM jsonb_array_elements(p->'servicos') s), 0))
       FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id),
     'planned', (SELECT minutes FROM adm_private.company_planned_time WHERE company_id = c.id))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL), '[]'::jsonb),
  'extras', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'companyId', e.company_id, 'month', e.month, 'description', e.description, 'amount', e.amount) ORDER BY e.created_at)
    FROM adm_private.company_extra_revenue e WHERE e.month BETWEEN p_from AND p_to), '[]'::jsonb),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'admin', u.is_admin, 'active', u.active,
     'monthlyHours', t.monthly_hours, 'countsHours', t.counts_hours) ORDER BY lower(u.name))
    FROM adm_private.users u LEFT JOIN adm_private.team_profiles t ON t.user_id = u.id
    WHERE t.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM adm_private.time_sessions s WHERE s.user_id = u.id AND s.deleted_at IS NULL)), '[]'::jsonb),
  -- Segundos trabalhados por mês, empresa e pessoa (mês do início da sessão, horário de Brasília).
  'time', coalesce((SELECT jsonb_agg(jsonb_build_object('m', x.mes, 'c', x.company_id, 'u', x.user_id, 's', x.seg))
    FROM (SELECT date_trunc('month', s.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS mes, s.company_id, s.user_id,
       sum(adm_private.session_seconds(s))::bigint AS seg
      FROM adm_private.time_sessions s
      WHERE s.deleted_at IS NULL AND s.started_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo') - interval '1 day'
       AND (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date >= p_from AND (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date < fim
      GROUP BY 1, 2, 3) x), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.profit_month_save(p_month date, p_source text, p_amount numeric, p_notes text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true);
BEGIN
 IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Mês inválido.'; END IF;
 IF p_source NOT IN ('custos', 'informado') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Origem do gasto inválida.'; END IF;
 IF p_source = 'informado' AND (p_amount IS NULL OR p_amount < 0 OR p_amount > 100000000) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe o gasto da operação do mês.';
 END IF;
 INSERT INTO adm_private.profit_months (month, cost_source, cost_amount, notes, updated_by)
 VALUES (p_month, p_source, CASE WHEN p_source = 'informado' THEN p_amount END, left(coalesce(p_notes, ''), 500), who)
 ON CONFLICT (month) DO UPDATE SET cost_source = EXCLUDED.cost_source, cost_amount = EXCLUDED.cost_amount, notes = EXCLUDED.notes,
  updated_by = who, updated_at = now();
 PERFORM adm_private.audit_log(who, 'profit.month', 'profit_month', p_month::text, jsonb_build_object('source', p_source, 'amount', p_amount));
END $$;

CREATE FUNCTION adm_api.profit_extra_save(p_company uuid, p_month date, p_description text, p_amount numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true); e adm_private.company_extra_revenue;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 BEGIN
  INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
  VALUES (p_company, p_month, btrim(coalesce(p_description, '')), p_amount, who) RETURNING * INTO e;
 EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira a descrição e o valor da receita avulsa.';
 END;
 PERFORM adm_private.audit_log(who, 'profit.extra.create', 'company', p_company::text, jsonb_build_object('month', p_month, 'description', e.description, 'amount', e.amount));
 RETURN jsonb_build_object('id', e.id, 'companyId', e.company_id, 'month', e.month, 'description', e.description, 'amount', e.amount);
END $$;

CREATE FUNCTION adm_api.profit_extra_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true); e adm_private.company_extra_revenue;
BEGIN
 DELETE FROM adm_private.company_extra_revenue WHERE id = p_id RETURNING * INTO e;
 IF e.id IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Receita avulsa não encontrada.'; END IF;
 PERFORM adm_private.audit_log(who, 'profit.extra.delete', 'company', e.company_id::text, jsonb_build_object('month', e.month, 'description', e.description, 'amount', e.amount));
END $$;

-- p_minutes nulo = volta a usar o tempo do plano.
CREATE FUNCTION adm_api.profit_planned_save(p_company uuid, p_minutes integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true);
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 IF p_minutes IS NULL THEN
  DELETE FROM adm_private.company_planned_time WHERE company_id = p_company;
 ELSIF p_minutes < 0 OR p_minutes > 100000 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tempo contratado inválido.';
 ELSE
  INSERT INTO adm_private.company_planned_time (company_id, minutes, updated_by) VALUES (p_company, p_minutes, who)
  ON CONFLICT (company_id) DO UPDATE SET minutes = EXCLUDED.minutes, updated_by = who, updated_at = now();
 END IF;
 PERFORM adm_private.audit_log(who, 'profit.planned', 'company', p_company::text, jsonb_build_object('minutes', p_minutes));
END $$;

GRANT EXECUTE ON FUNCTION adm_api.profit_data(date, date), adm_api.profit_month_save(date, text, numeric, text),
 adm_api.profit_extra_save(uuid, date, text, numeric), adm_api.profit_extra_delete(uuid), adm_api.profit_planned_save(uuid, integer)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('006_rentabilidade');
NOTIFY pgrst, 'reload schema';
COMMIT;
