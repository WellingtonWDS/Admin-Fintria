-- Fase 2 — Tarefas e checklists: configuração (regras, feriados, tarefas padrão, checklist
-- padrão), rotinas de cada empresa, registro das ocorrências (concluída, movida, reaberta)
-- e checklist de implantação por empresa. As datas de cada rotina são calculadas pelo
-- backend a partir da regra de repetição (assets/js/shared/tarefas.js); o banco guarda só
-- o que acontece com cada ocorrência.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Configuração geral (um documento): validada pelo backend.
CREATE TABLE adm_private.tasks_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 524288),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Rotinas de cada empresa (um documento por empresa, com revisão).
CREATE TABLE adm_private.company_routines (
 company_id uuid PRIMARY KEY REFERENCES adm_private.companies ON DELETE CASCADE,
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND jsonb_typeof(doc->'rotinas') = 'array' AND octet_length(doc::text) <= 1048576),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- O que aconteceu com cada ocorrência. due_key é a data prevista pela regra (identifica a
-- ocorrência); moved_to é a nova data quando foi antecipada ou adiada.
CREATE TABLE adm_private.task_records (
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 routine_id text NOT NULL CHECK (routine_id ~ '^[a-z0-9-]{1,40}$'),
 due_key date NOT NULL,
 moved_to date,
 done_at timestamptz,
 done_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 checks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checks) = 'array' AND jsonb_array_length(checks) <= 30),
 reopen_count integer NOT NULL DEFAULT 0 CHECK (reopen_count >= 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (company_id, routine_id, due_key)
);
CREATE INDEX task_records_due ON adm_private.task_records (due_key);

-- Reaberturas (com motivo): base do indicador de retrabalho.
CREATE TABLE adm_private.task_reopens (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 routine_id text NOT NULL,
 due_key date NOT NULL,
 reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
 reopened_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 reopened_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_reopens_company ON adm_private.task_reopens (company_id, reopened_at DESC);

-- Checklist de implantação (e atividades eventuais) de cada empresa.
CREATE TABLE adm_private.checklist_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 template_id text CHECK (template_id IS NULL OR template_id ~ '^[a-z0-9-]{1,40}$'),
 name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 160),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
 assignee_id uuid REFERENCES adm_private.users ON DELETE SET NULL,
 due_date date,
 link_url text NOT NULL DEFAULT '' CHECK (link_url = '' OR (link_url ~ '^https?://' AND length(link_url) <= 1000)),
 done_at timestamptz,
 done_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 position integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checklist_items_company ON adm_private.checklist_items (company_id, position);

ALTER TABLE adm_private.tasks_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.company_routines ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.task_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.task_reopens ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.checklist_items ENABLE ROW LEVEL SECURITY;

-- Configuração inicial: regras, tarefas padrão e checklist padrão genéricos de BPO.
INSERT INTO adm_private.tasks_config (doc) VALUES ($json${
 "versao": 1, "diariasNaoAtrasam": false, "diasAtraso": 60, "carnaval": true, "corpusChristi": true, "quartaCinzas": false,
 "feriados": [],
 "modelos": [
  {"id": "conciliar-banco", "nome": "Conciliar banco", "prioridade": "alta", "repeticao": {"tipo": "diaria", "diasUteis": true}, "subitens": ["Baixar extrato (OFX)", "Conciliar lançamentos", "Conferir saldo final"], "observacoes": ""},
  {"id": "contas-pagar", "nome": "Registrar contas a pagar", "prioridade": "alta", "repeticao": {"tipo": "diaria", "diasUteis": true}, "subitens": [], "observacoes": ""},
  {"id": "contas-receber", "nome": "Registrar contas a receber", "prioridade": "media", "repeticao": {"tipo": "diaria", "diasUteis": true}, "subitens": [], "observacoes": ""},
  {"id": "agendar-pagamentos", "nome": "Agendar pagamentos", "prioridade": "alta", "repeticao": {"tipo": "semanal", "diasSemana": [1, 4], "ajuste": "antecipar"}, "subitens": [], "observacoes": ""},
  {"id": "conciliar-cartao", "nome": "Conciliar fatura de cartão", "prioridade": "media", "repeticao": {"tipo": "mensal", "regraDia": "util", "dia": 3}, "subitens": [], "observacoes": ""},
  {"id": "emitir-boletos", "nome": "Emitir boletos", "prioridade": "media", "repeticao": {"tipo": "mensal", "regraDia": "util", "dia": 1}, "subitens": [], "observacoes": ""},
  {"id": "emitir-notas", "nome": "Emitir notas fiscais", "prioridade": "media", "repeticao": {"tipo": "mensal", "regraDia": "util", "dia": 1}, "subitens": [], "observacoes": ""},
  {"id": "enviar-contador", "nome": "Enviar movimentação ao contador", "prioridade": "media", "repeticao": {"tipo": "mensal", "regraDia": "util", "dia": 5}, "subitens": ["Extratos", "Relatório de pagamentos e recebimentos", "Notas fiscais"], "observacoes": ""},
  {"id": "fluxo-caixa", "nome": "Atualizar relatório de fluxo de caixa", "prioridade": "baixa", "repeticao": {"tipo": "mensal", "regraDia": "ultimoUtil"}, "subitens": [], "observacoes": ""}
 ],
 "checklist": [
  {"id": "acesso-financeiro", "nome": "Acesso ao sistema financeiro", "descricao": "Usuário e senha do ERP/sistema financeiro do cliente.", "prazoDias": 7},
  {"id": "bancos", "nome": "Agências e contas bancárias", "descricao": "Lista de contas e acesso ao internet banking.", "prazoDias": 7},
  {"id": "certificado", "nome": "Certificado digital", "descricao": "Validade e forma de acesso.", "prazoDias": 10},
  {"id": "cadastros", "nome": "Cadastrar clientes, fornecedores e serviços", "descricao": "", "prazoDias": 15},
  {"id": "boleto-nf", "nome": "Configurar emissão de boleto e nota fiscal", "descricao": "", "prazoDias": 20},
  {"id": "contador", "nome": "Contato com o contador", "descricao": "Combinar o envio mensal da movimentação.", "prazoDias": 15}
 ]
}$json$::jsonb);

UPDATE adm_private.modules SET available = true, description = 'Rotinas e tarefas de cada empresa, checklist de implantação, calendário e feriados.' WHERE key = 'tarefas';

-- Regras de acesso --------------------------------------------------------------------
CREATE FUNCTION adm_private.tasks_sees(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('tarefas') AND (adm_private.sees_all_companies(adm_private.actor())
  OR EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = p_company AND user_id = adm_private.actor()))
$$;

CREATE FUNCTION adm_private.require_task_company(p_company uuid, p_write boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', p_write);
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL) OR NOT adm_private.tasks_sees(p_company) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 RETURN who;
END $$;

-- Configura regras, feriados e padrões: admin ou gestor com edição em Tarefas.
CREATE FUNCTION adm_private.can_manage_tasks() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('tarefas', true) AND EXISTS (SELECT 1 FROM adm_private.users u
  LEFT JOIN adm_private.team_profiles t ON t.user_id = u.id WHERE u.id = adm_private.actor() AND (u.is_admin OR t.role = 'gestor'))
$$;

-- Empresa nova recebe o checklist padrão.
CREATE FUNCTION adm_private.company_checklist_seed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 INSERT INTO adm_private.checklist_items (company_id, template_id, name, description, due_date, position, created_by)
 SELECT NEW.id, i->>'id', i->>'nome', coalesce(i->>'descricao', ''),
  CASE WHEN i->>'prazoDias' IS NOT NULL THEN current_date + (i->>'prazoDias')::integer END, n::integer, NEW.created_by
 FROM adm_private.tasks_config c, jsonb_array_elements(c.doc->'checklist') WITH ORDINALITY AS x(i, n);
 RETURN NEW;
END $$;
CREATE TRIGGER companies_checklist_seed AFTER INSERT ON adm_private.companies
 FOR EACH ROW EXECUTE FUNCTION adm_private.company_checklist_seed();

CREATE FUNCTION adm_private.checklist_json(i adm_private.checklist_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', i.id, 'companyId', i.company_id, 'templateId', i.template_id, 'nome', i.name, 'descricao', i.description,
  'responsavel', i.assignee_id, 'prazo', i.due_date, 'link', i.link_url, 'feitoEm', i.done_at,
  'feitoPor', (SELECT name FROM adm_private.users WHERE id = i.done_by), 'posicao', i.position)
$$;

-- API: leitura ---------------------------------------------------------------------------
-- Tudo o que o backend precisa para montar as listas: empresas visíveis (ou uma), rotinas,
-- registros desde p_from e checklist. Sem p_company: todas as empresas visíveis e ativas.
CREATE FUNCTION adm_api.tasks_load(p_company uuid, p_from date, p_to date, p_checklist boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); ids uuid[];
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
 RETURN jsonb_build_object(
  'me', who,
  'canEdit', adm_private.has_module('tarefas', true),
  'canManage', adm_private.can_manage_tasks(),
  'seesAll', adm_private.sees_all_companies(who),
  'config', (SELECT doc FROM adm_private.tasks_config),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', t.role) ORDER BY lower(u.name))
    FROM adm_private.team_profiles t JOIN adm_private.users u ON u.id = t.user_id WHERE u.active), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'status', c.status, 'priority', c.priority,
     'members', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', u.name, 'lead', m.lead) ORDER BY m.lead DESC, lower(u.name))
       FROM adm_private.company_members m JOIN adm_private.users u ON u.id = m.user_id WHERE m.company_id = c.id), '[]'::jsonb),
     'routines', coalesce(r.doc->'rotinas', '[]'::jsonb), 'routinesRevision', r.revision)
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c LEFT JOIN adm_private.company_routines r ON r.company_id = c.id WHERE c.id = ANY (ids)), '[]'::jsonb),
  'records', coalesce((SELECT jsonb_agg(jsonb_build_object('c', t.company_id, 'r', t.routine_id, 'k', t.due_key, 'm', t.moved_to,
     'd', t.done_at, 'b', u.name, 'x', t.checks, 'n', t.reopen_count))
    FROM adm_private.task_records t LEFT JOIN adm_private.users u ON u.id = t.done_by
    WHERE t.company_id = ANY (ids) AND (t.due_key BETWEEN p_from - 60 AND p_to + 60 OR t.moved_to BETWEEN p_from AND p_to)), '[]'::jsonb),
  'checklist', CASE WHEN p_checklist THEN coalesce((SELECT jsonb_agg(adm_private.checklist_json(i) ORDER BY i.company_id, i.position, i.created_at)
    FROM adm_private.checklist_items i WHERE i.company_id = ANY (ids)), '[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION adm_api.tasks_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.tasks_config;
BEGIN
 PERFORM adm_private.require_module('tarefas');
 SELECT * INTO c FROM adm_private.tasks_config;
 RETURN jsonb_build_object('doc', c.doc, 'revision', c.revision, 'updatedAt', c.updated_at,
  'updatedBy', (SELECT name FROM adm_private.users WHERE id = c.updated_by), 'canManage', adm_private.can_manage_tasks());
END $$;

-- API: ações nas ocorrências ----------------------------------------------------------------
CREATE FUNCTION adm_private.task_routine_exists(p_company uuid, p_routine text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.company_routines WHERE company_id = p_company
  AND doc->'rotinas' @> jsonb_build_array(jsonb_build_object('id', p_routine)))
$$;

-- p_action: complete | reopen | move | checks. O backend confere que a data é uma ocorrência
-- real da rotina; aqui ficam permissão, existência da rotina e coerência do registro.
CREATE FUNCTION adm_private.task_do(p_who uuid, p_company uuid, p_routine text, p_key date, p_action text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE t adm_private.task_records; v_to date;
BEGIN
 IF NOT adm_private.task_routine_exists(p_company, p_routine) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tarefa não encontrada. Recarregue a página.';
 END IF;
 IF p_key IS NULL OR p_key < current_date - 800 OR p_key > current_date + 800 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Data inválida.';
 END IF;
 INSERT INTO adm_private.task_records (company_id, routine_id, due_key) VALUES (p_company, p_routine, p_key) ON CONFLICT DO NOTHING;
 SELECT * INTO t FROM adm_private.task_records WHERE company_id = p_company AND routine_id = p_routine AND due_key = p_key FOR UPDATE;
 IF p_action = 'complete' THEN
  IF t.done_at IS NULL THEN
   UPDATE adm_private.task_records SET done_at = now(), done_by = p_who, updated_at = now(),
    checks = CASE WHEN jsonb_typeof(p_value->'checks') = 'array' THEN p_value->'checks' ELSE checks END
   WHERE company_id = p_company AND routine_id = p_routine AND due_key = p_key RETURNING * INTO t;
  END IF;
 ELSIF p_action = 'reopen' THEN
  IF t.done_at IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A tarefa não está concluída.'; END IF;
  UPDATE adm_private.task_records SET done_at = NULL, done_by = NULL, reopen_count = reopen_count + 1, updated_at = now()
   WHERE company_id = p_company AND routine_id = p_routine AND due_key = p_key RETURNING * INTO t;
  INSERT INTO adm_private.task_reopens (company_id, routine_id, due_key, reason, reopened_by)
  VALUES (p_company, p_routine, p_key, left(coalesce(p_value->>'reason', ''), 500), p_who);
  PERFORM adm_private.audit_log(p_who, 'task.reopen', 'company', p_company::text, jsonb_build_object('routine', p_routine, 'date', p_key, 'reason', left(coalesce(p_value->>'reason', ''), 500)));
 ELSIF p_action = 'move' THEN
  BEGIN v_to := (p_value->>'to')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Data inválida.'; END;
  IF v_to IS NOT NULL AND (v_to < current_date - 800 OR v_to > current_date + 800) THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Data inválida.'; END IF;
  UPDATE adm_private.task_records SET moved_to = CASE WHEN v_to = p_key THEN NULL ELSE v_to END, updated_at = now()
   WHERE company_id = p_company AND routine_id = p_routine AND due_key = p_key RETURNING * INTO t;
  PERFORM adm_private.audit_log(p_who, 'task.move', 'company', p_company::text, jsonb_build_object('routine', p_routine, 'date', p_key, 'to', v_to));
 ELSIF p_action = 'checks' THEN
  IF jsonb_typeof(p_value->'checks') IS DISTINCT FROM 'array' OR jsonb_array_length(p_value->'checks') > 30 THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Subitens inválidos.';
  END IF;
  UPDATE adm_private.task_records SET checks = p_value->'checks', updated_at = now()
   WHERE company_id = p_company AND routine_id = p_routine AND due_key = p_key RETURNING * INTO t;
 ELSE
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Ação inválida.';
 END IF;
 RETURN jsonb_build_object('c', t.company_id, 'r', t.routine_id, 'k', t.due_key, 'm', t.moved_to, 'd', t.done_at,
  'b', (SELECT name FROM adm_private.users WHERE id = t.done_by), 'x', t.checks, 'n', t.reopen_count);
END $$;

CREATE FUNCTION adm_api.task_action(p_company uuid, p_routine text, p_key date, p_action text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true);
BEGIN
 RETURN adm_private.task_do(who, p_company, p_routine, p_key, p_action, p_value);
END $$;

-- "Finalizar todas": p_items = [{"company": uuid, "routine": "...", "key": "AAAA-MM-DD"}].
CREATE FUNCTION adm_api.tasks_complete_many(p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); item jsonb; n integer := 0;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 500 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Lista inválida.';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  PERFORM adm_private.require_task_company((item->>'company')::uuid, true);
  PERFORM adm_private.task_do(who, (item->>'company')::uuid, item->>'routine', (item->>'key')::date, 'complete', '{}'::jsonb);
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

-- API: rotinas e configuração ------------------------------------------------------------
CREATE FUNCTION adm_private.check_assignees(p_doc jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc->'rotinas') r
  WHERE r->>'responsavel' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.users u WHERE u.id::text = r->>'responsavel')) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável inexistente em uma das tarefas.';
 END IF;
END $$;

CREATE FUNCTION adm_api.routines_save(p_company uuid, p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.company_routines;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc->'rotinas') IS DISTINCT FROM 'array' OR octet_length(p_doc::text) > 1048576 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Rotinas inválidas.';
 END IF;
 PERFORM adm_private.check_assignees(p_doc);
 SELECT * INTO r FROM adm_private.company_routines WHERE company_id = p_company FOR UPDATE;
 IF coalesce(r.revision, 0) IS DISTINCT FROM coalesce(p_revision, 0) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'As tarefas desta empresa foram alteradas por outra pessoa. Recarregue a página.';
 END IF;
 INSERT INTO adm_private.company_routines AS x (company_id, doc, updated_by) VALUES (p_company, p_doc, who)
 ON CONFLICT (company_id) DO UPDATE SET doc = EXCLUDED.doc, revision = x.revision + 1, updated_by = who, updated_at = now()
 RETURNING * INTO r;
 PERFORM adm_private.audit_log(who, 'routines.update', 'company', p_company::text, jsonb_build_object('count', jsonb_array_length(p_doc->'rotinas')));
 RETURN jsonb_build_object('revision', r.revision, 'updatedAt', r.updated_at);
END $$;

-- Acrescenta uma tarefa (avulsa, por exemplo) sem exigir a revisão de quem está na tela.
CREATE FUNCTION adm_api.routine_add(p_company uuid, p_routine jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.company_routines;
BEGIN
 IF p_routine IS NULL OR jsonb_typeof(p_routine) <> 'object' OR p_routine->>'id' IS NULL THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tarefa inválida.';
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

CREATE FUNCTION adm_api.tasks_config_save(p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); c adm_private.tasks_config;
BEGIN
 IF NOT adm_private.can_manage_tasks() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Só administradores e gestores alteram as configurações de tarefas.';
 END IF;
 IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' OR octet_length(p_doc::text) > 524288 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Configuração inválida.';
 END IF;
 SELECT * INTO c FROM adm_private.tasks_config FOR UPDATE;
 IF c.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'A configuração foi alterada por outra pessoa. Recarregue a página.';
 END IF;
 UPDATE adm_private.tasks_config SET doc = p_doc, revision = revision + 1, updated_by = who, updated_at = now() RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'tasks.config', 'tasks_config', NULL, jsonb_build_object('revision', c.revision));
 RETURN jsonb_build_object('revision', c.revision, 'updatedAt', c.updated_at);
END $$;

-- API: checklist da empresa ----------------------------------------------------------------
CREATE FUNCTION adm_api.checklist_save(p_company uuid, p_id uuid, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); i adm_private.checklist_items;
BEGIN
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.checklist_items (company_id, name, description, assignee_id, due_date, link_url, position, created_by)
   VALUES (p_company, btrim(p_doc->>'nome'), coalesce(p_doc->>'descricao', ''), (p_doc->>'responsavel')::uuid, (p_doc->>'prazo')::date,
    coalesce(p_doc->>'link', ''), coalesce((SELECT max(position) + 1 FROM adm_private.checklist_items WHERE company_id = p_company), 1), who)
   RETURNING * INTO i;
  ELSE
   UPDATE adm_private.checklist_items SET name = btrim(p_doc->>'nome'), description = coalesce(p_doc->>'descricao', ''),
    assignee_id = (p_doc->>'responsavel')::uuid, due_date = (p_doc->>'prazo')::date, link_url = coalesce(p_doc->>'link', ''), updated_at = now()
   WHERE id = p_id AND company_id = p_company RETURNING * INTO i;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.'; END IF;
  END IF;
 EXCEPTION
  WHEN foreign_key_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável inexistente.';
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR invalid_datetime_format THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados do item.';
 END;
 PERFORM adm_private.audit_log(who, CASE WHEN p_id IS NULL THEN 'checklist.create' ELSE 'checklist.update' END, 'company', p_company::text, jsonb_build_object('item', i.id, 'name', i.name));
 RETURN adm_private.checklist_json(i);
END $$;

CREATE FUNCTION adm_api.checklist_toggle(p_company uuid, p_id uuid, p_done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); i adm_private.checklist_items;
BEGIN
 UPDATE adm_private.checklist_items SET done_at = CASE WHEN p_done THEN coalesce(done_at, now()) END,
  done_by = CASE WHEN p_done THEN coalesce(done_by, who) END, updated_at = now()
 WHERE id = p_id AND company_id = p_company RETURNING * INTO i;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.'; END IF;
 RETURN adm_private.checklist_json(i);
END $$;

CREATE FUNCTION adm_api.checklist_delete(p_company uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); v_name text;
BEGIN
 DELETE FROM adm_private.checklist_items WHERE id = p_id AND company_id = p_company RETURNING name INTO v_name;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.'; END IF;
 PERFORM adm_private.audit_log(who, 'checklist.delete', 'company', p_company::text, jsonb_build_object('item', p_id, 'name', v_name));
END $$;

-- Copia para a empresa os itens do checklist padrão que ela ainda não tem.
CREATE FUNCTION adm_api.checklist_apply(p_company uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); n integer;
BEGIN
 INSERT INTO adm_private.checklist_items (company_id, template_id, name, description, due_date, position, created_by)
 SELECT p_company, i->>'id', i->>'nome', coalesce(i->>'descricao', ''),
  CASE WHEN i->>'prazoDias' IS NOT NULL THEN current_date + (i->>'prazoDias')::integer END,
  coalesce((SELECT max(position) FROM adm_private.checklist_items WHERE company_id = p_company), 0) + x.n::integer, who
 FROM adm_private.tasks_config c, jsonb_array_elements(c.doc->'checklist') WITH ORDINALITY AS x(i, n)
 WHERE NOT EXISTS (SELECT 1 FROM adm_private.checklist_items e WHERE e.company_id = p_company AND e.template_id = i->>'id');
 GET DIAGNOSTICS n = ROW_COUNT;
 PERFORM adm_private.audit_log(who, 'checklist.apply', 'company', p_company::text, jsonb_build_object('count', n));
 RETURN n;
END $$;

-- Permissões ------------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION adm_api.tasks_load(uuid, date, date, boolean), adm_api.tasks_config_get(),
 adm_api.task_action(uuid, text, date, text, jsonb), adm_api.tasks_complete_many(jsonb),
 adm_api.routines_save(uuid, integer, jsonb), adm_api.routine_add(uuid, jsonb), adm_api.tasks_config_save(integer, jsonb),
 adm_api.checklist_save(uuid, uuid, jsonb), adm_api.checklist_toggle(uuid, uuid, boolean), adm_api.checklist_delete(uuid, uuid),
 adm_api.checklist_apply(uuid)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('004_tarefas');
NOTIFY pgrst, 'reload schema';
COMMIT;
