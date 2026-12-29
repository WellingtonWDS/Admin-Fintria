-- 051: setor no checklist de implantação e nos pedidos de documento; alertas do sistema no sino.
-- Checklist: cada item tem setor (perfil de acesso) ou "Todos os setores" (vazio), como as tarefas
-- (043). O item copiado do checklist padrão herda o setor de lá. Quem vê: administradores e gestores,
-- tudo; os demais, os itens do próprio setor, os de todos os setores e os que estão com eles.
-- Pedidos de documento: seguem o setor da tarefa a que pertencem.
-- Alertas: um fluxo do n8n parado ou a fila de avisos travada viram notificação no sino dos
-- administradores, uma vez por problema (o problema resolvido fecha o alerta e avisa de novo).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.checklist_items ADD COLUMN sector_id uuid REFERENCES adm_private.access_profiles ON DELETE SET NULL;
-- Itens já copiados herdam o setor do checklist padrão.
UPDATE adm_private.checklist_items i SET sector_id = (x->>'setor')::uuid
FROM adm_private.tasks_config c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.doc->'checklist') = 'array' THEN c.doc->'checklist' ELSE '[]'::jsonb END) x
WHERE i.template_id = x->>'id' AND nullif(x->>'setor', '') IS NOT NULL AND EXISTS (SELECT 1 FROM adm_private.access_profiles p WHERE p.id::text = x->>'setor');

CREATE FUNCTION adm_private.checklist_ok(i adm_private.checklist_items, s jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((s->>'all')::boolean, false) OR i.sector_id IS NULL OR i.sector_id::text = coalesce(s->>'sector', '')
  OR coalesce(i.assignee_id::text = s->>'me', false)
$$;

CREATE OR REPLACE FUNCTION adm_private.checklist_json(i adm_private.checklist_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', i.id, 'companyId', i.company_id, 'templateId', i.template_id, 'nome', i.name, 'descricao', i.description,
  'responsavel', i.assignee_id, 'prazo', i.due_date, 'link', i.link_url, 'feitoEm', i.done_at,
  'feitoPor', (SELECT name FROM adm_private.users WHERE id = i.done_by), 'posicao', i.position, 'setor', i.sector_id)
$$;

-- Item do checklist que a pessoa pode mexer (senão, "não encontrado").
CREATE FUNCTION adm_private.require_checklist_item(p_company uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE i adm_private.checklist_items;
BEGIN
 SELECT * INTO i FROM adm_private.checklist_items WHERE id = p_id AND company_id = p_company;
 IF NOT FOUND OR NOT adm_private.checklist_ok(i, adm_private.task_scope()) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.';
 END IF;
END $$;

-- Igual à versão da migração 043, com o checklist filtrado pelo setor.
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
    FROM adm_private.checklist_items i WHERE i.company_id = ANY (ids) AND adm_private.checklist_ok(i, s)), '[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

-- Iguais às versões da migração 004, com o setor do item.
CREATE OR REPLACE FUNCTION adm_api.checklist_save(p_company uuid, p_id uuid, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); i adm_private.checklist_items; s jsonb := adm_private.task_scope();
 v_setor uuid;
BEGIN
 BEGIN
  v_setor := nullif(p_doc->>'setor', '')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Setor inválido.';
 END;
 IF NOT (s->>'all')::boolean AND v_setor IS NOT NULL AND v_setor::text IS DISTINCT FROM s->>'sector' THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Você só pode cadastrar itens do seu setor (ou de todos os setores).';
 END IF;
 IF p_id IS NOT NULL THEN PERFORM adm_private.require_checklist_item(p_company, p_id); END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.checklist_items (company_id, name, description, assignee_id, due_date, link_url, position, created_by, sector_id)
   VALUES (p_company, btrim(p_doc->>'nome'), coalesce(p_doc->>'descricao', ''), (p_doc->>'responsavel')::uuid, (p_doc->>'prazo')::date,
    coalesce(p_doc->>'link', ''), coalesce((SELECT max(position) + 1 FROM adm_private.checklist_items WHERE company_id = p_company), 1), who, v_setor)
   RETURNING * INTO i;
  ELSE
   UPDATE adm_private.checklist_items SET name = btrim(p_doc->>'nome'), description = coalesce(p_doc->>'descricao', ''),
    assignee_id = (p_doc->>'responsavel')::uuid, due_date = (p_doc->>'prazo')::date, link_url = coalesce(p_doc->>'link', ''),
    sector_id = v_setor, updated_at = now()
   WHERE id = p_id AND company_id = p_company RETURNING * INTO i;
  END IF;
 EXCEPTION
  WHEN foreign_key_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável ou setor inexistente.';
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR invalid_datetime_format THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados do item.';
 END;
 PERFORM adm_private.audit_log(who, CASE WHEN p_id IS NULL THEN 'checklist.create' ELSE 'checklist.update' END, 'company', p_company::text, jsonb_build_object('item', i.id, 'name', i.name));
 RETURN adm_private.checklist_json(i);
END $$;

CREATE OR REPLACE FUNCTION adm_api.checklist_toggle(p_company uuid, p_id uuid, p_done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); i adm_private.checklist_items;
BEGIN
 PERFORM adm_private.require_checklist_item(p_company, p_id);
 UPDATE adm_private.checklist_items SET done_at = CASE WHEN p_done THEN coalesce(done_at, now()) END,
  done_by = CASE WHEN p_done THEN coalesce(done_by, who) END, updated_at = now()
 WHERE id = p_id AND company_id = p_company RETURNING * INTO i;
 RETURN adm_private.checklist_json(i);
END $$;

CREATE OR REPLACE FUNCTION adm_api.checklist_delete(p_company uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); v_name text;
BEGIN
 PERFORM adm_private.require_checklist_item(p_company, p_id);
 DELETE FROM adm_private.checklist_items WHERE id = p_id AND company_id = p_company RETURNING name INTO v_name;
 PERFORM adm_private.audit_log(who, 'checklist.delete', 'company', p_company::text, jsonb_build_object('item', p_id, 'name', v_name));
END $$;

CREATE OR REPLACE FUNCTION adm_api.checklist_apply(p_company uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); n integer;
BEGIN
 INSERT INTO adm_private.checklist_items (company_id, template_id, name, description, due_date, position, created_by, sector_id)
 SELECT p_company, i->>'id', i->>'nome', coalesce(i->>'descricao', ''),
  CASE WHEN i->>'prazoDias' IS NOT NULL THEN current_date + (i->>'prazoDias')::integer END,
  coalesce((SELECT max(position) FROM adm_private.checklist_items WHERE company_id = p_company), 0) + x.n::integer, who,
  (SELECT p.id FROM adm_private.access_profiles p WHERE p.id::text = i->>'setor')
 FROM adm_private.tasks_config c, jsonb_array_elements(c.doc->'checklist') WITH ORDINALITY AS x(i, n)
 WHERE NOT EXISTS (SELECT 1 FROM adm_private.checklist_items e WHERE e.company_id = p_company AND e.template_id = i->>'id');
 GET DIAGNOSTICS n = ROW_COUNT;
 PERFORM adm_private.audit_log(who, 'checklist.apply', 'company', p_company::text, jsonb_build_object('count', n));
 RETURN n;
END $$;

-- Empresa nova recebe o checklist padrão (igual à versão da 004, com o setor).
CREATE OR REPLACE FUNCTION adm_private.company_checklist_seed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 INSERT INTO adm_private.checklist_items (company_id, template_id, name, description, due_date, position, created_by, sector_id)
 SELECT NEW.id, i->>'id', i->>'nome', coalesce(i->>'descricao', ''),
  CASE WHEN i->>'prazoDias' IS NOT NULL THEN current_date + (i->>'prazoDias')::integer END, n::integer, NEW.created_by,
  (SELECT p.id FROM adm_private.access_profiles p WHERE p.id::text = i->>'setor')
 FROM adm_private.tasks_config c, jsonb_array_elements(c.doc->'checklist') WITH ORDINALITY AS x(i, n);
 RETURN NEW;
END $$;

-- Pedidos de documento: só os das tarefas que a pessoa vê (iguais às versões da 035 e da 036).
CREATE FUNCTION adm_private.doc_request_ok(d adm_private.doc_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((adm_private.task_scope()->>'all')::boolean, false) OR EXISTS (SELECT 1 FROM adm_private.company_routines cr,
  jsonb_array_elements(adm_private.routines_visible(cr.doc->'rotinas')) x WHERE cr.company_id = d.company_id AND x->>'id' = d.routine_id)
$$;

CREATE OR REPLACE FUNCTION adm_api.doc_requests_list(p_company uuid, p_from date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('tarefas', false);
 RETURN coalesce((SELECT jsonb_agg(adm_private.doc_request_json(d) ORDER BY d.requested_at) FROM adm_private.doc_requests d
  WHERE (p_company IS NULL OR d.company_id = p_company) AND adm_private.tasks_sees(d.company_id)
   AND (d.closed_at IS NULL OR d.closed_at >= p_from OR d.requested_at >= p_from OR d.due_key >= p_from)
   AND adm_private.doc_request_ok(d)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_api.doc_request_create(p_company uuid, p_routine text, p_key date, p_item text, p_message text,
 p_recipient text, p_next date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); d adm_private.doc_requests; c adm_private.companies;
BEGIN
 PERFORM adm_private.require_routine(p_company, p_routine);
 INSERT INTO adm_private.doc_requests (company_id, routine_id, due_key, item, message, recipient, requested_by, next_reminder_on)
 VALUES (p_company, p_routine, p_key, btrim(p_item), coalesce(btrim(p_message), ''), btrim(p_recipient), who, p_next) RETURNING * INTO d;
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 PERFORM adm_private.audit_log(who, 'doc_request.create', 'company', p_company::text, jsonb_build_object('item', d.item, 'routine', p_routine, 'date', p_key));
 RETURN adm_private.doc_request_json(d) || jsonb_build_object('company', adm_private.company_name(p_company), 'inboxKey', c.inbox_key,
  'task', adm_private.routine_info(p_company, p_routine)->>'name', 'fromName', adm_private.user_name(who),
  'fromEmail', (SELECT email FROM adm_private.users WHERE id = who));
END $$;

CREATE OR REPLACE FUNCTION adm_api.doc_request_close(p_id uuid, p_received boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; d adm_private.doc_requests;
BEGIN
 SELECT * INTO d FROM adm_private.doc_requests WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pedido não encontrado.'; END IF;
 who := adm_private.require_task_company(d.company_id, true);
 IF NOT adm_private.doc_request_ok(d) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pedido não encontrado.'; END IF;
 IF d.closed_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este pedido já foi fechado.'; END IF;
 UPDATE adm_private.doc_requests SET closed_at = now(), closed_by = who, next_reminder_on = NULL,
  closed_how = CASE WHEN NOT p_received THEN 'cancelado' WHEN attachment_at IS NOT NULL THEN 'email' ELSE 'manual' END
  WHERE id = p_id RETURNING * INTO d;
 RETURN adm_private.doc_request_json(d);
END $$;

-- Alertas do sistema --------------------------------------------------------------------------
CREATE TABLE adm_private.system_alerts (
 key text PRIMARY KEY CHECK (key ~ '^[a-z]+:[A-Za-z]{1,40}$'),
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
 opened_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE adm_private.system_alerts ENABLE ROW LEVEL SECURITY;

-- p_open: [{key, title}] dos problemas de agora (calculados pelo servidor a partir de system_health).
-- Problema novo: abre e avisa os administradores; problema que sumiu: fecha e avisa que voltou.
CREATE FUNCTION adm_api.system_alerts_sync(p_open jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE a record; n integer := 0;
BEGIN
 PERFORM adm_private.require_admin();
 IF p_open IS NULL OR jsonb_typeof(p_open) <> 'array' OR jsonb_array_length(p_open) > 20 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Alertas inválidos.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('adm.system_alerts'));
 FOR a IN DELETE FROM adm_private.system_alerts s WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_open) x WHERE x->>'key' = s.key) RETURNING * LOOP
  INSERT INTO adm_private.user_notifications (user_id, kind, payload)
  SELECT u.id, 'sistema.normalizado', jsonb_build_object('key', a.key, 'title', a.title, 'since', a.opened_at) FROM adm_private.users u WHERE u.active AND u.is_admin;
 END LOOP;
 FOR a IN INSERT INTO adm_private.system_alerts (key, title)
   SELECT x->>'key', left(x->>'title', 200) FROM jsonb_array_elements(p_open) x ON CONFLICT (key) DO NOTHING RETURNING * LOOP
  INSERT INTO adm_private.user_notifications (user_id, kind, payload)
  SELECT u.id, 'sistema.alerta', jsonb_build_object('key', a.key, 'title', a.title) FROM adm_private.users u WHERE u.active AND u.is_admin;
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION adm_api.system_alerts_sync(jsonb) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('051_setor_checklist_e_alertas');
NOTIFY pgrst, 'reload schema';
COMMIT;
