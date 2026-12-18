-- Fase 17 — Capacidade da equipe (Rentabilidade › Capacidade).
--  • team_absences: férias e ausências de cada pessoa (dias inteiros).
--  • capacity_data: o necessário para calcular, no servidor (assets/js/shared/capacidade.js),
--    as horas disponíveis de cada pessoa no mês, a carga prevista (tempo do plano das empresas
--    de que é responsável principal), a carga real (tempo registrado) e a simulação de cliente novo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.team_absences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('ferias', 'ausencia')),
 starts_on date NOT NULL,
 ends_on date NOT NULL,
 note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (ends_on >= starts_on AND ends_on <= starts_on + 366)
);
CREATE INDEX team_absences_period ON adm_private.team_absences (ends_on, starts_on);
ALTER TABLE adm_private.team_absences ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION adm_api.capacity_data(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE fim date := (p_month + interval '1 month')::date;
BEGIN
 PERFORM adm_private.require_module('rentabilidade');
 IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Mês inválido.'; END IF;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('rentabilidade', true),
  'calendar', (SELECT jsonb_build_object('carnaval', doc->'carnaval', 'corpusChristi', doc->'corpusChristi', 'quartaCinzas', doc->'quartaCinzas', 'feriados', doc->'feriados') FROM adm_private.tasks_config),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'admin', u.is_admin, 'active', u.active,
     'monthlyHours', t.monthly_hours, 'countsHours', t.counts_hours) ORDER BY lower(u.name))
    FROM adm_private.users u JOIN adm_private.team_profiles t ON t.user_id = u.id), '[]'::jsonb),
  -- Ausências do mês e das próximas (até um ano), para a lista da tela.
  'absences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'userId', a.user_id, 'kind', a.kind, 'from', a.starts_on, 'to', a.ends_on, 'note', a.note)
     ORDER BY a.starts_on)
    FROM adm_private.team_absences a WHERE a.ends_on >= p_month AND a.starts_on < (p_month + interval '13 months')::date), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'status', c.status,
     'leadId', (SELECT user_id FROM adm_private.company_members WHERE company_id = c.id AND lead),
     'planned', coalesce((SELECT minutes FROM adm_private.company_planned_time WHERE company_id = c.id),
       (SELECT sum((s->>'minutos')::numeric) FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p, jsonb_array_elements(p->'servicos') s
        WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id)))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL AND c.status IN ('ativa', 'implantacao')), '[]'::jsonb),
  -- Minutos registrados no mês por pessoa (mês do início da sessão, horário de Brasília).
  'time', coalesce((SELECT jsonb_object_agg(x.user_id, x.minutos) FROM (
    SELECT s.user_id, round(sum(adm_private.session_seconds(s)) / 60.0) AS minutos FROM adm_private.time_sessions s
    WHERE s.deleted_at IS NULL AND s.started_at >= (p_month::timestamp AT TIME ZONE 'America/Sao_Paulo') AND s.started_at < (fim::timestamp AT TIME ZONE 'America/Sao_Paulo')
    GROUP BY 1) x), '{}'::jsonb),
  -- Planos das tabelas ativas (simulação de cliente novo).
  'tables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
     'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p->>'id', 'name', p->>'nome',
        'minutes', coalesce((SELECT sum((s->>'minutos')::numeric) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'servicos') = 'array' THEN p->'servicos' ELSE '[]'::jsonb END) s), 0)))
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'planos') = 'array' THEN t.doc->'planos' ELSE '[]'::jsonb END) p), '[]'::jsonb))
     ORDER BY lower(t.name))
    FROM adm_private.pricing_tables t WHERE t.active), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.absence_save(p_id uuid, p_user uuid, p_kind text, p_from date, p_to date, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true); novo uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.team_profiles WHERE user_id = p_user) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pessoa não encontrada na equipe.';
 END IF;
 IF p_kind NOT IN ('ferias', 'ausencia') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tipo inválido.'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.'; END IF;
 IF p_to > p_from + 366 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Cadastre períodos de até um ano.'; END IF;
 IF p_id IS NULL THEN
  INSERT INTO adm_private.team_absences (user_id, kind, starts_on, ends_on, note, created_by)
  VALUES (p_user, p_kind, p_from, p_to, left(btrim(coalesce(p_note, '')), 200), who) RETURNING id INTO novo;
 ELSE
  UPDATE adm_private.team_absences SET user_id = p_user, kind = p_kind, starts_on = p_from, ends_on = p_to, note = left(btrim(coalesce(p_note, '')), 200)
   WHERE id = p_id RETURNING id INTO novo;
  IF novo IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Ausência não encontrada. Recarregue a página.'; END IF;
 END IF;
 PERFORM adm_private.audit_log(who, 'absence.save', 'user', p_user::text, jsonb_build_object('kind', p_kind, 'from', p_from, 'to', p_to));
 RETURN novo;
END $$;

CREATE FUNCTION adm_api.absence_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('rentabilidade', true); a adm_private.team_absences;
BEGIN
 DELETE FROM adm_private.team_absences WHERE id = p_id RETURNING * INTO a;
 IF FOUND THEN
  PERFORM adm_private.audit_log(who, 'absence.delete', 'user', a.user_id::text, jsonb_build_object('kind', a.kind, 'from', a.starts_on, 'to', a.ends_on));
 END IF;
END $$;

GRANT EXECUTE ON FUNCTION adm_api.capacity_data(date), adm_api.absence_save(uuid, uuid, text, date, date, text), adm_api.absence_delete(uuid)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('037_capacidade');
NOTIFY pgrst, 'reload schema';
COMMIT;
