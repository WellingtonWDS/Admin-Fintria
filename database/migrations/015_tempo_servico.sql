-- Tempo real por serviço: cada tarefa padrão e cada tarefa da empresa pode ser ligada a um
-- serviço do catálogo da precificação (campo "servico" nos documentos de tarefas, validado pelo
-- backend). Estas funções dão:
--  • o catálogo de serviços das tabelas ativas, para escolher na tela de Tarefas;
--  • o tempo registrado por empresa, tarefa e mês, para o relatório "Tempo real" e para a
--    sugestão de tempo no editor da tabela de preço.
-- Só funções: nenhuma tabela muda.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Serviços das tabelas de preço ativas (mesmo id em várias tabelas aparece uma vez).
CREATE FUNCTION adm_private.pricing_service_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((
  SELECT jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome) ORDER BY lower(x.nome))
  FROM (
   SELECT DISTINCT ON (s->>'id') s->>'id' AS id, s->>'nome' AS nome
   FROM adm_private.pricing_tables t, jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'servicos') = 'array' THEN t.doc->'servicos' ELSE '[]'::jsonb END) s
   WHERE t.active AND coalesce(s->>'id', '') <> '' AND coalesce(s->>'nome', '') <> ''
   ORDER BY s->>'id', t.updated_at DESC
  ) x), '[]'::jsonb)
$$;

-- Catálogo para escolher o serviço de uma tarefa (tela de Tarefas).
CREATE FUNCTION adm_api.pricing_services() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('tarefas');
 RETURN adm_private.pricing_service_list();
END $$;

-- Tempo trabalhado entre p_from e p_to (primeiros dias de mês), somado por empresa, tarefa e
-- mês (horário de Brasília), com as tarefas de cada empresa, as tarefas padrão e o plano de
-- cada empresa. Não traz quem trabalhou: só o tempo de cada empresa.
CREATE FUNCTION adm_api.pricing_time_data(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE fim timestamptz; inicio timestamptz;
BEGIN
 PERFORM adm_private.require_module('precificacao');
 IF p_from IS NULL OR p_to IS NULL OR extract(day FROM p_from) <> 1 OR extract(day FROM p_to) <> 1 OR p_to < p_from OR p_to > p_from + interval '24 months' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 inicio := p_from::timestamp AT TIME ZONE 'America/Sao_Paulo';
 fim := (p_to + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo';
 RETURN jsonb_build_object(
  'from', p_from, 'to', p_to,
  'services', adm_private.pricing_service_list(),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'tableId', c.pricing_table_id, 'planId', c.pricing_plan_id,
     'routines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r->>'id', 'nome', r->>'nome', 'modelo', r->>'modelo', 'servico', r->>'servico'))
        FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') r WHERE cr.company_id = c.id), '[]'::jsonb))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL), '[]'::jsonb),
  'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m->>'id', 'nome', m->>'nome', 'servico', m->>'servico'))
    FROM adm_private.tasks_config tc, jsonb_array_elements(CASE WHEN jsonb_typeof(tc.doc->'modelos') = 'array' THEN tc.doc->'modelos' ELSE '[]'::jsonb END) m), '[]'::jsonb),
  'time', coalesce((SELECT jsonb_agg(jsonb_build_object('companyId', x.company_id, 'routineId', x.routine_id, 'month', x.mes, 'minutes', x.minutos))
    FROM (
     SELECT s.company_id, s.routine_id, date_trunc('month', s.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS mes,
      round(sum(adm_private.session_seconds(s)) / 60.0)::integer AS minutos
     FROM adm_private.time_sessions s
     WHERE s.deleted_at IS NULL AND s.ended_at IS NOT NULL AND s.started_at >= inicio AND s.started_at < fim
     GROUP BY 1, 2, 3
    ) x WHERE x.minutos > 0), '[]'::jsonb)
 );
END $$;

GRANT EXECUTE ON FUNCTION adm_api.pricing_services(), adm_api.pricing_time_data(date, date) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('015_tempo_servico');
NOTIFY pgrst, 'reload schema';
COMMIT;
