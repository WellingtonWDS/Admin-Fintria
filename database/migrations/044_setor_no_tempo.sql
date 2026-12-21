-- 044: o tempo registrado também respeita o setor da tarefa.
-- task_routine_exists passa a responder só pelas tarefas que a pessoa pode ver (setor, todos os
-- setores ou como responsável). Com isso cronômetro, "Quanto levou?", "Fechar o dia" e o aplicativo
-- sem internet recusam (ou, no aplicativo, deixam só na empresa) tarefas de outro setor.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE OR REPLACE FUNCTION adm_private.task_routine_exists(p_company uuid, p_routine text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.company_routines cr, jsonb_array_elements(adm_private.routines_visible(cr.doc->'rotinas')) x
  WHERE cr.company_id = p_company AND x->>'id' = p_routine)
$$;

-- Igual à versão da migração 043, mas a checagem de tarefa repetida olha todas as tarefas da empresa
-- (inclusive as de outros setores, que agora não contam em task_routine_exists).
CREATE OR REPLACE FUNCTION adm_api.routine_add(p_company uuid, p_routine jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.company_routines;
BEGIN
 IF p_routine IS NULL OR jsonb_typeof(p_routine) <> 'object' OR p_routine->>'id' IS NULL THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tarefa inválida.';
 END IF;
 IF NOT adm_private.routine_ok(p_routine, (SELECT doc FROM adm_private.tasks_config), adm_private.task_scope()) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Você só pode cadastrar tarefas do seu setor (ou de todos os setores).';
 END IF;
 PERFORM adm_private.check_assignees(jsonb_build_object('rotinas', jsonb_build_array(p_routine)));
 INSERT INTO adm_private.company_routines (company_id, doc, updated_by) VALUES (p_company, '{"versao":1,"rotinas":[]}'::jsonb, who) ON CONFLICT DO NOTHING;
 SELECT * INTO r FROM adm_private.company_routines WHERE company_id = p_company FOR UPDATE;
 IF jsonb_array_length(r.doc->'rotinas') >= 300 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'No máximo 300 tarefas por empresa.'; END IF;
 IF r.doc->'rotinas' @> jsonb_build_array(jsonb_build_object('id', p_routine->>'id')) THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Tarefa repetida.'; END IF;
 UPDATE adm_private.company_routines SET doc = jsonb_set(doc, '{rotinas}', (doc->'rotinas') || jsonb_build_array(p_routine)),
  revision = revision + 1, updated_by = who, updated_at = now() WHERE company_id = p_company RETURNING * INTO r;
 PERFORM adm_private.audit_log(who, 'routines.add', 'company', p_company::text, jsonb_build_object('name', p_routine->>'nome'));
 RETURN jsonb_build_object('revision', r.revision);
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('044_setor_no_tempo');
NOTIFY pgrst, 'reload schema';
COMMIT;
