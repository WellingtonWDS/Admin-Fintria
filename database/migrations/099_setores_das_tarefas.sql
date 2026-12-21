-- NNN: setor das tarefas.
-- Cada tarefa (rotina da empresa) pertence a um setor = um perfil de acesso (Comercial, Operação…),
-- ou a "Todos os setores" (sem setor). Sem setor próprio, a rotina segue o setor da tarefa padrão de
-- onde veio. Quem vê: administradores e gestores, todos os setores; os demais, as tarefas do próprio
-- setor (o perfil de acesso da pessoa), as de "Todos os setores" e as que estão com ela como responsável.
-- Tarefas internas: cadastre a própria Fintria como empresa.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Todos terão tarefas: os perfis sem o módulo Tarefas passam a tê-lo (com edição), e seus usuários também.
UPDATE adm_private.access_profiles SET modules = (SELECT jsonb_agg(e ORDER BY m.position, m.key)
  FROM jsonb_array_elements(modules || '[{"key": "tarefas", "access": "write"}]'::jsonb) e JOIN adm_private.modules m ON m.key = e->>'key'),
 revision = revision + 1, updated_at = now()
WHERE NOT modules @> '[{"key": "tarefas"}]'::jsonb;
INSERT INTO adm_private.user_modules (user_id, module_key, access)
SELECT u.id, 'tarefas', 'write' FROM adm_private.users u JOIN adm_private.access_profiles p ON p.id = u.access_profile_id
WHERE p.modules @> '[{"key": "tarefas", "access": "write"}]'::jsonb
ON CONFLICT (user_id, module_key) DO UPDATE SET access = 'write';

-- Tarefas e tarefas padrão de hoje passam para o setor Operação (se o perfil existir).
UPDATE adm_private.tasks_config SET doc = jsonb_set(doc, '{modelos}', (SELECT coalesce(jsonb_agg(
  CASE WHEN nullif(m->>'setor', '') IS NULL THEN m || jsonb_build_object('setor', p.id) ELSE m END), '[]'::jsonb)
  FROM jsonb_array_elements(doc->'modelos') m)), revision = revision + 1
FROM (SELECT id FROM adm_private.access_profiles WHERE lower(name) = 'operação' LIMIT 1) p
WHERE jsonb_typeof(doc->'modelos') = 'array';

UPDATE adm_private.company_routines cr SET doc = jsonb_set(cr.doc, '{rotinas}', (SELECT coalesce(jsonb_agg(
  CASE WHEN nullif(r->>'setor', '') IS NULL AND nullif(r->>'modelo', '') IS NULL THEN r || jsonb_build_object('setor', p.id) ELSE r END), '[]'::jsonb)
  FROM jsonb_array_elements(cr.doc->'rotinas') r)), revision = cr.revision + 1
FROM (SELECT id FROM adm_private.access_profiles WHERE lower(name) = 'operação' LIMIT 1) p;

-- Setor efetivo da rotina: o dela ou o da tarefa padrão de origem; nulo = todos os setores.
CREATE FUNCTION adm_private.routine_sector(r jsonb, cfg jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(nullif(r->>'setor', ''), (SELECT nullif(m->>'setor', '') FROM jsonb_array_elements(
  CASE WHEN jsonb_typeof(cfg->'modelos') = 'array' THEN cfg->'modelos' ELSE '[]'::jsonb END) m WHERE m->>'id' = r->>'modelo' LIMIT 1))
$$;

-- Alcance de quem está usando: {all, me, sector}.
CREATE FUNCTION adm_private.task_scope() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('all', u.is_admin OR coalesce(t.role = 'gestor', false), 'me', u.id, 'sector', u.access_profile_id)
 FROM adm_private.users u LEFT JOIN adm_private.team_profiles t ON t.user_id = u.id WHERE u.id = adm_private.actor()
$$;

CREATE FUNCTION adm_private.routine_ok(r jsonb, cfg jsonb, s jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((s->>'all')::boolean, false) OR coalesce(r->>'responsavel' = s->>'me', false)
  OR coalesce(adm_private.routine_sector(r, cfg), '') IN ('', coalesce(s->>'sector', ''))
$$;

-- Só as rotinas que a pessoa pode ver.
CREATE FUNCTION adm_private.routines_visible(p_rotinas jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN (s->>'all')::boolean THEN coalesce(p_rotinas, '[]'::jsonb)
  ELSE coalesce((SELECT jsonb_agg(r ORDER BY n) FROM jsonb_array_elements(coalesce(p_rotinas, '[]'::jsonb)) WITH ORDINALITY x(r, n)
   WHERE adm_private.routine_ok(r, cfg, s)), '[]'::jsonb) END
 FROM (SELECT adm_private.task_scope() AS s, (SELECT doc FROM adm_private.tasks_config) AS cfg) z
$$;

CREATE FUNCTION adm_private.require_routine(p_company uuid, p_routine text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.company_routines cr, jsonb_array_elements(adm_private.routines_visible(cr.doc->'rotinas')) x
  WHERE cr.company_id = p_company AND x->>'id' = p_routine) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tarefa não encontrada. Recarregue a página.';
 END IF;
END $$;

-- Igual à versão da migração 004, com as rotinas e os registros filtrados pelo setor, e os setores.
CREATE OR REPLACE FUNCTION adm_api.tasks_load(p_company uuid, p_from date, p_to date, p_checklist boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); ids uuid[]; s jsonb := adm_private.task_scope(); vis jsonb;
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 800 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 IF p_company IS NOT NULL THEN
  PERFORM adm_private.require_task_company(p_company, false);
  ids := ARRAY[p_company];
 ELSE
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM adm_private.companies c
   WHERE c.deleted_at IS NULL AND c.status IN ('implantacao', 'ativa') AND adm_private.tasks_sees(c.id);
 END IF;
 -- Rotinas visíveis de cada empresa: {"<empresa>": [rotinas]}.
 SELECT coalesce(jsonb_object_agg(cr.company_id::text, adm_private.routines_visible(cr.doc->'rotinas')), '{}'::jsonb) INTO vis
 FROM adm_private.company_routines cr WHERE cr.company_id = ANY (ids);
 RETURN jsonb_build_object(
  'me', who,
  'canEdit', adm_private.has_module('tarefas', true),
  'canManage', adm_private.can_manage_tasks(),
  'seesAll', adm_private.sees_all_companies(who),
  'seesAllSectors', (s->>'all')::boolean,
  'mySector', s->>'sector',
  'sectors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY lower(p.name)) FROM adm_private.access_profiles p), '[]'::jsonb),
  'config', (SELECT doc FROM adm_private.tasks_config),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', t.role) ORDER BY lower(u.name))
    FROM adm_private.team_profiles t JOIN adm_private.users u ON u.id = t.user_id WHERE u.active), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'status', c.status, 'priority', c.priority,
     'members', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', u.name, 'lead', m.lead) ORDER BY m.lead DESC, lower(u.name))
       FROM adm_private.company_members m JOIN adm_private.users u ON u.id = m.user_id WHERE m.company_id = c.id), '[]'::jsonb),
     'routines', coalesce(vis->(c.id::text), '[]'::jsonb), 'routinesRevision', r.revision)
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c LEFT JOIN adm_private.company_routines r ON r.company_id = c.id WHERE c.id = ANY (ids)), '[]'::jsonb),
  'records', coalesce((SELECT jsonb_agg(jsonb_build_object('c', t.company_id, 'r', t.routine_id, 'k', t.due_key, 'm', t.moved_to,
     'd', t.done_at, 'b', u.name, 'x', t.checks, 'n', t.reopen_count))
    FROM adm_private.task_records t LEFT JOIN adm_private.users u ON u.id = t.done_by
    WHERE t.company_id = ANY (ids) AND (t.due_key BETWEEN p_from - 60 AND p_to + 60 OR t.moved_to BETWEEN p_from AND p_to)
     AND ((s->>'all')::boolean OR coalesce(vis->(t.company_id::text), '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', t.routine_id)))), '[]'::jsonb),
  'checklist', CASE WHEN p_checklist THEN coalesce((SELECT jsonb_agg(adm_private.checklist_json(i) ORDER BY i.company_id, i.position, i.created_at)
    FROM adm_private.checklist_items i WHERE i.company_id = ANY (ids)), '[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

-- Iguais às versões da migração 004, conferindo também o setor da tarefa.
CREATE OR REPLACE FUNCTION adm_api.task_action(p_company uuid, p_routine text, p_key date, p_action text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true);
BEGIN
 PERFORM adm_private.require_routine(p_company, p_routine);
 RETURN adm_private.task_do(who, p_company, p_routine, p_key, p_action, p_value);
END $$;

CREATE OR REPLACE FUNCTION adm_api.tasks_complete_many(p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); item jsonb; n integer := 0;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 500 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Lista inválida.';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  PERFORM adm_private.require_task_company((item->>'company')::uuid, true);
  PERFORM adm_private.require_routine((item->>'company')::uuid, item->>'routine');
  PERFORM adm_private.task_do(who, (item->>'company')::uuid, item->>'routine', (item->>'key')::date, 'complete', '{}'::jsonb);
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

-- Salvar as rotinas: quem não vê todos os setores só grava as do seu alcance; as outras continuam como estão.
CREATE OR REPLACE FUNCTION adm_api.routines_save(p_company uuid, p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.company_routines; s jsonb := adm_private.task_scope();
 cfg jsonb := (SELECT doc FROM adm_private.tasks_config); ocultas jsonb;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc->'rotinas') IS DISTINCT FROM 'array' OR octet_length(p_doc::text) > 1048576 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Rotinas inválidas.';
 END IF;
 PERFORM adm_private.check_assignees(p_doc);
 SELECT * INTO r FROM adm_private.company_routines WHERE company_id = p_company FOR UPDATE;
 IF coalesce(r.revision, 0) IS DISTINCT FROM coalesce(p_revision, 0) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'As tarefas desta empresa foram alteradas por outra pessoa. Recarregue a página.';
 END IF;
 IF NOT (s->>'all')::boolean THEN
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc->'rotinas') x WHERE NOT adm_private.routine_ok(x, cfg, s)) THEN
   RAISE SQLSTATE 'PT403' USING MESSAGE = 'Você só pode cadastrar tarefas do seu setor (ou de todos os setores).';
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY n), '[]'::jsonb) INTO ocultas
  FROM jsonb_array_elements(coalesce(r.doc->'rotinas', '[]'::jsonb)) WITH ORDINALITY y(x, n) WHERE NOT adm_private.routine_ok(x, cfg, s);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(ocultas) o, jsonb_array_elements(p_doc->'rotinas') x WHERE o->>'id' = x->>'id') THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'Tarefa repetida. Recarregue a página.';
  END IF;
  IF jsonb_array_length(p_doc->'rotinas') + jsonb_array_length(ocultas) > 300 THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'No máximo 300 tarefas por empresa.';
  END IF;
  p_doc := jsonb_set(p_doc, '{rotinas}', (p_doc->'rotinas') || ocultas);
 END IF;
 INSERT INTO adm_private.company_routines AS x (company_id, doc, updated_by) VALUES (p_company, p_doc, who)
 ON CONFLICT (company_id) DO UPDATE SET doc = EXCLUDED.doc, revision = x.revision + 1, updated_by = who, updated_at = now()
 RETURNING * INTO r;
 PERFORM adm_private.audit_log(who, 'routines.update', 'company', p_company::text, jsonb_build_object('count', jsonb_array_length(p_doc->'rotinas')));
 RETURN jsonb_build_object('revision', r.revision, 'updatedAt', r.updated_at);
END $$;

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
 IF adm_private.task_routine_exists(p_company, p_routine->>'id') THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Tarefa repetida.'; END IF;
 UPDATE adm_private.company_routines SET doc = jsonb_set(doc, '{rotinas}', (doc->'rotinas') || jsonb_build_array(p_routine)),
  revision = revision + 1, updated_by = who, updated_at = now() WHERE company_id = p_company RETURNING * INTO r;
 PERFORM adm_private.audit_log(who, 'routines.add', 'company', p_company::text, jsonb_build_object('name', p_routine->>'nome'));
 RETURN jsonb_build_object('revision', r.revision);
END $$;

-- Igual à versão da migração 004, mais a lista de setores (para as tarefas padrão).
CREATE OR REPLACE FUNCTION adm_api.tasks_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.tasks_config;
BEGIN
 PERFORM adm_private.require_module('tarefas');
 SELECT * INTO c FROM adm_private.tasks_config;
 RETURN jsonb_build_object('doc', c.doc, 'revision', c.revision, 'updatedAt', c.updated_at,
  'updatedBy', (SELECT name FROM adm_private.users WHERE id = c.updated_by), 'canManage', adm_private.can_manage_tasks(),
  'sectors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY lower(p.name)) FROM adm_private.access_profiles p), '[]'::jsonb));
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('NNN_setores_das_tarefas');
NOTIFY pgrst, 'reload schema';
COMMIT;
