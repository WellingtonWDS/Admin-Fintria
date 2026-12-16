-- Fase 12 — Cliente acima do plano: dados da aba "Revisar planos" da Rentabilidade.
-- Junta, para quem tem o módulo Rentabilidade (sem exigir o módulo Precificação):
--  • as tabelas de preço usadas pelas empresas, com os planos e o tempo de cada serviço;
--  • as tarefas de cada empresa com o serviço ligado (na tarefa ou na tarefa padrão);
--  • o tempo registrado por empresa, tarefa e mês (horário de Brasília), separando o de
--    administradores (a Rentabilidade pode deixá-lo de fora).
-- Os números (real × previsto, sequência de meses, plano sugerido) são calculados no servidor
-- (assets/js/shared/revisao-planos.js). Só uma função nova: nenhuma tabela muda.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE FUNCTION adm_api.profit_review_data(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE fim timestamptz; inicio timestamptz;
BEGIN
 PERFORM adm_private.require_module('rentabilidade');
 IF p_from IS NULL OR p_to IS NULL OR extract(day FROM p_from) <> 1 OR extract(day FROM p_to) <> 1 OR p_to < p_from OR p_to > p_from + interval '24 months' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 inicio := p_from::timestamp AT TIME ZONE 'America/Sao_Paulo';
 fim := (p_to + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo';
 RETURN jsonb_build_object(
  'canPropose', adm_private.has_module('propostas', true),
  'services', adm_private.pricing_service_list(),
  'tables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'active', t.active,
     'modalidade', coalesce(t.doc->>'modalidade', 'mensal'),
     'arredondarPara', coalesce((t.doc->>'arredondarPara')::numeric, 0),
     'servicos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s->>'id', 'nome', s->>'nome'))
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'servicos') = 'array' THEN t.doc->'servicos' ELSE '[]'::jsonb END) s), '[]'::jsonb),
     'planos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p->>'id', 'nome', p->>'nome',
        'valorFixo', coalesce((p->>'valorFixo')::numeric, 0),
        'servicos', coalesce((SELECT jsonb_agg(jsonb_build_object('servicoId', s->>'servicoId', 'minutos', coalesce((s->>'minutos')::numeric, 0)))
           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'servicos') = 'array' THEN p->'servicos' ELSE '[]'::jsonb END) s), '[]'::jsonb)))
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'planos') = 'array' THEN t.doc->'planos' ELSE '[]'::jsonb END) p), '[]'::jsonb)))
    FROM adm_private.pricing_tables t
    WHERE t.id IN (SELECT pricing_table_id FROM adm_private.companies WHERE deleted_at IS NULL)), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'tableId', c.pricing_table_id, 'planId', c.pricing_plan_id,
     'routines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r->>'id', 'nome', r->>'nome', 'modelo', r->>'modelo', 'servico', r->>'servico'))
        FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') r WHERE cr.company_id = c.id), '[]'::jsonb)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL), '[]'::jsonb),
  'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m->>'id', 'nome', m->>'nome', 'servico', m->>'servico'))
    FROM adm_private.tasks_config tc, jsonb_array_elements(CASE WHEN jsonb_typeof(tc.doc->'modelos') = 'array' THEN tc.doc->'modelos' ELSE '[]'::jsonb END) m), '[]'::jsonb),
  'time', coalesce((SELECT jsonb_agg(jsonb_build_object('companyId', x.company_id, 'routineId', x.routine_id, 'month', x.mes, 'admin', x.is_admin, 'minutes', x.minutos))
    FROM (
     SELECT s.company_id, s.routine_id, date_trunc('month', s.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS mes, u.is_admin,
      round(sum(adm_private.session_seconds(s)) / 60.0)::integer AS minutos
     FROM adm_private.time_sessions s JOIN adm_private.users u ON u.id = s.user_id
     WHERE s.deleted_at IS NULL AND s.started_at >= inicio AND s.started_at < fim
     GROUP BY 1, 2, 3, 4
    ) x WHERE x.minutos > 0), '[]'::jsonb)
 );
END $$;

REVOKE ALL ON FUNCTION adm_api.profit_review_data(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.profit_review_data(date, date) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('021_revisao_planos');
NOTIFY pgrst, 'reload schema';
COMMIT;
