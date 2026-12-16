-- Fase 13 — Implantação automática ao assinar.
--  • Ao assinar um contrato (gatilho na tabela de contratos, sem mexer no aceite), a empresa
--    recebe como rotinas as tarefas padrão ligadas aos serviços do plano contratado (sem
--    responsável), o checklist de implantação ganha prazo a partir do início do contrato e fica
--    registrada uma "implantação pendente" para o gestor escolher os responsáveis.
--  • Troca de plano (contrato novo de uma empresa que já é cliente): entram as rotinas dos
--    serviços novos e a implantação lista as rotinas de serviços que saíram do plano, para o
--    gestor decidir se mantém ou encerra.
--  • Avisos (n8n): implantação pendente (responsável principal e quem criou o contrato) e item
--    do checklist passado para alguém (com o prazo).
-- Se algo falhar na preparação, a assinatura continua valendo (o erro vai para a auditoria).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.company_onboarding (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 contract_id uuid REFERENCES adm_private.contracts ON DELETE SET NULL,
 table_id uuid REFERENCES adm_private.pricing_tables ON DELETE SET NULL,
 plan_id text,
 plan_name text NOT NULL DEFAULT '',
 start_date date NOT NULL,
 change boolean NOT NULL DEFAULT false,
 added text[] NOT NULL DEFAULT '{}',
 leaving text[] NOT NULL DEFAULT '{}',
 status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'concluida', 'substituida')),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 done_at timestamptz,
 done_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE INDEX company_onboarding_company ON adm_private.company_onboarding (company_id, created_at DESC);
CREATE INDEX company_onboarding_pending ON adm_private.company_onboarding (status) WHERE status = 'pendente';
ALTER TABLE adm_private.company_onboarding ENABLE ROW LEVEL SECURITY;

-- Novos tipos de aviso.
DO $$ DECLARE n text; BEGIN
 FOR n IN SELECT conname FROM pg_constraint WHERE conrelid = 'adm_private.outbox'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' LOOP
  EXECUTE format('ALTER TABLE adm_private.outbox DROP CONSTRAINT %I', n);
 END LOOP;
END $$;
ALTER TABLE adm_private.outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta',
 'comunicacao.recebida', 'proposta.aceita', 'proposta.recusada', 'contrato.assinado', 'implantacao.pendente', 'checklist.atribuido'));

-- Serviços de um plano (ids do catálogo da tabela de preço).
CREATE FUNCTION adm_private.plan_services(p_table uuid, p_plan text) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(array_agg(DISTINCT s->>'servicoId'), '{}')
 FROM adm_private.pricing_tables t, jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'planos') = 'array' THEN t.doc->'planos' ELSE '[]'::jsonb END) p,
  jsonb_array_elements(CASE WHEN jsonb_typeof(p->'servicos') = 'array' THEN p->'servicos' ELSE '[]'::jsonb END) s
 WHERE t.id = p_table AND p->>'id' = p_plan AND coalesce(s->>'servicoId', '') <> ''
$$;

-- Serviço de uma rotina: o dela ou o da tarefa padrão de onde veio.
CREATE FUNCTION adm_private.routine_service(r jsonb, cfg jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(nullif(r->>'servico', ''),
  (SELECT nullif(m->>'servico', '') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg->'modelos') = 'array' THEN cfg->'modelos' ELSE '[]'::jsonb END) m
   WHERE m->>'id' = r->>'modelo' LIMIT 1))
$$;

-- Prepara a implantação de uma empresa para o plano dado. Devolve o id da implantação (ou nulo
-- se não há nada a fazer). p_actor: quem fica como autor (no aceite, quem criou o contrato).
CREATE FUNCTION adm_private.onboarding_start(p_company uuid, p_contract uuid, p_table uuid, p_plan text, p_start date, p_actor uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE cfg jsonb := (SELECT doc FROM adm_private.tasks_config); servicos text[]; atual jsonb; rotinas jsonb; m jsonb; r jsonb;
 novas text[] := '{}'; saem text[] := '{}'; rid text; inicio date := greatest(coalesce(p_start, adm_private.today_br()), adm_private.today_br());
 tinha boolean; ob adm_private.company_onboarding; nome_plano text; lider uuid;
BEGIN
 servicos := CASE WHEN p_table IS NOT NULL AND p_plan IS NOT NULL THEN adm_private.plan_services(p_table, p_plan) ELSE '{}' END;
 SELECT p->>'nome' INTO nome_plano FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p WHERE t.id = p_table AND p->>'id' = p_plan;
 SELECT cr.doc INTO atual FROM adm_private.company_routines cr WHERE cr.company_id = p_company FOR UPDATE;
 tinha := atual IS NOT NULL;
 rotinas := coalesce(atual->'rotinas', '[]'::jsonb);

 -- Rotinas de serviços que saíram do plano (só quando há plano novo e a rotina tem serviço).
 IF cardinality(servicos) > 0 THEN
  FOR r IN SELECT x FROM jsonb_array_elements(rotinas) x
   WHERE coalesce((x->>'ativa')::boolean, true) AND (x->>'fim' IS NULL OR (x->>'fim')::date > inicio) LOOP
   IF adm_private.routine_service(r, cfg) IS NOT NULL AND NOT adm_private.routine_service(r, cfg) = ANY (servicos) THEN
    saem := saem || (r->>'id');
   END IF;
  END LOOP;
 END IF;

 -- Tarefas padrão dos serviços do plano que a empresa ainda não tem (pela tarefa padrão de origem).
 FOR m IN SELECT x FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg->'modelos') = 'array' THEN cfg->'modelos' ELSE '[]'::jsonb END) x
  WHERE nullif(x->>'servico', '') = ANY (servicos) LOOP
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(rotinas) y WHERE y->>'modelo' = m->>'id' AND coalesce((y->>'ativa')::boolean, true)) THEN CONTINUE; END IF;
  IF jsonb_array_length(rotinas) >= 300 THEN EXIT; END IF;
  rid := 'imp-' || substr(md5(gen_random_uuid()::text), 1, 12);
  rotinas := rotinas || jsonb_build_array(jsonb_build_object('id', rid, 'modelo', m->>'id', 'servico', NULL, 'nome', m->>'nome',
   'prioridade', coalesce(m->>'prioridade', 'media'), 'responsavel', NULL, 'inicio', inicio, 'fim', NULL,
   'repeticao', m->'repeticao', 'subitens', coalesce(m->'subitens', '[]'::jsonb), 'observacoes', coalesce(m->>'observacoes', ''), 'ativa', true));
  novas := novas || rid;
 END LOOP;
 IF cardinality(novas) > 0 THEN
  IF tinha THEN
   UPDATE adm_private.company_routines cr SET doc = jsonb_set(cr.doc, '{rotinas}', rotinas), revision = cr.revision + 1, updated_by = p_actor, updated_at = now()
   WHERE cr.company_id = p_company;
  ELSE
   INSERT INTO adm_private.company_routines (company_id, doc, updated_by) VALUES (p_company, jsonb_build_object('versao', 1, 'rotinas', rotinas), p_actor);
  END IF;
 END IF;

 -- Checklist de implantação: prazo contado do início do contrato (itens em aberto, sem responsável).
 UPDATE adm_private.checklist_items i SET due_date = inicio + (c.i->>'prazoDias')::integer, updated_at = now()
 FROM (SELECT x AS i FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg->'checklist') = 'array' THEN cfg->'checklist' ELSE '[]'::jsonb END) x) c
 WHERE i.company_id = p_company AND i.template_id = c.i->>'id' AND i.done_at IS NULL AND i.assignee_id IS NULL AND c.i->>'prazoDias' IS NOT NULL;

 -- Sem rotinas para entrar ou sair, só vale a pena na primeira implantação (checklist sem responsável).
 IF cardinality(novas) = 0 AND cardinality(saem) = 0
  AND (EXISTS (SELECT 1 FROM adm_private.company_onboarding WHERE company_id = p_company)
   OR NOT EXISTS (SELECT 1 FROM adm_private.checklist_items WHERE company_id = p_company AND done_at IS NULL AND assignee_id IS NULL)) THEN
  RETURN NULL;
 END IF;
 UPDATE adm_private.company_onboarding SET status = 'substituida' WHERE company_id = p_company AND status = 'pendente';
 INSERT INTO adm_private.company_onboarding (company_id, contract_id, table_id, plan_id, plan_name, start_date, change, added, leaving, created_by)
 VALUES (p_company, p_contract, p_table, p_plan, coalesce(nome_plano, ''), inicio, cardinality(saem) > 0 OR tinha, novas, saem, p_actor)
 RETURNING * INTO ob;
 PERFORM adm_private.audit_log(p_actor, 'onboarding.start', 'company', p_company::text,
  jsonb_build_object('contract', p_contract, 'plan', p_plan, 'added', cardinality(novas), 'leaving', cardinality(saem)));

 -- Aviso: responsável principal da empresa e quem criou o contrato.
 lider := (SELECT user_id FROM adm_private.company_members WHERE company_id = p_company AND lead);
 FOR rid IN SELECT DISTINCT u::text FROM unnest(ARRAY[lider, CASE WHEN p_contract IS NOT NULL THEN p_actor END]) u WHERE u IS NOT NULL LOOP
  PERFORM adm_private.notify(rid::uuid, 'implantacao.pendente', jsonb_build_object('companyId', p_company,
   'company', adm_private.company_name(p_company), 'plan', coalesce(nome_plano, ''), 'startDate', inicio,
   'added', cardinality(novas), 'leaving', cardinality(saem), 'change', ob.change,
   'contractNumber', (SELECT number FROM adm_private.contracts WHERE id = p_contract)));
 END LOOP;
 RETURN ob.id;
END $$;

-- Gatilho: contrato assinado → prepara a implantação. Nunca impede a assinatura.
CREATE FUNCTION adm_private.contract_onboarding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE t jsonb := NEW.doc->'terms';
BEGIN
 BEGIN
  PERFORM adm_private.onboarding_start(NEW.company_id, NEW.id, nullif(t->>'tableId', '')::uuid, nullif(t->>'planId', ''),
   (t->>'startDate')::date, NEW.created_by);
 EXCEPTION WHEN OTHERS THEN
  PERFORM adm_private.audit_log(NULL, 'onboarding.error', 'contract', NEW.id::text, jsonb_build_object('error', SQLERRM));
 END;
 RETURN NEW;
END $$;
CREATE TRIGGER contract_onboarding AFTER UPDATE OF status ON adm_private.contracts FOR EACH ROW
 WHEN (OLD.status IS DISTINCT FROM 'assinado' AND NEW.status = 'assinado' AND NEW.company_id IS NOT NULL)
 EXECUTE FUNCTION adm_private.contract_onboarding();

-- Item do checklist passado para alguém: avisa com o prazo.
CREATE FUNCTION adm_private.checklist_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NEW.assignee_id IS NOT NULL AND NEW.done_at IS NULL AND (TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id) THEN
  PERFORM adm_private.notify(NEW.assignee_id, 'checklist.atribuido', jsonb_build_object('companyId', NEW.company_id,
   'company', adm_private.company_name(NEW.company_id), 'item', NEW.name, 'description', NEW.description, 'due', NEW.due_date,
   'by', adm_private.user_name(adm_private.actor())));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER checklist_notify AFTER INSERT OR UPDATE OF assignee_id ON adm_private.checklist_items FOR EACH ROW EXECUTE FUNCTION adm_private.checklist_notify();

-- JSON de uma implantação, com as rotinas e o checklist em aberto da empresa.
CREATE FUNCTION adm_private.onboarding_json(o adm_private.company_onboarding) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', o.id, 'companyId', o.company_id, 'company', adm_private.company_name(o.company_id),
  'status', o.status, 'plan', o.plan_name, 'startDate', o.start_date, 'change', o.change,
  'contractId', o.contract_id, 'contractNumber', (SELECT number FROM adm_private.contracts WHERE id = o.contract_id),
  'createdAt', o.created_at, 'createdBy', adm_private.user_name(o.created_by),
  'doneAt', o.done_at, 'doneBy', adm_private.user_name(o.done_by),
  'added', coalesce((SELECT jsonb_agg(x ORDER BY lower(x->>'nome')) FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') x
    WHERE cr.company_id = o.company_id AND x->>'id' = ANY (o.added)), '[]'::jsonb),
  'leaving', coalesce((SELECT jsonb_agg(x ORDER BY lower(x->>'nome')) FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') x
    WHERE cr.company_id = o.company_id AND x->>'id' = ANY (o.leaving) AND coalesce((x->>'ativa')::boolean, true)), '[]'::jsonb),
  'checklist', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'description', i.description, 'due', i.due_date,
     'assignee', i.assignee_id) ORDER BY i.position, i.created_at)
    FROM adm_private.checklist_items i WHERE i.company_id = o.company_id AND i.done_at IS NULL), '[]'::jsonb))
$$;

-- API da equipe ---------------------------------------------------------------------------------
-- Implantações pendentes das empresas ao alcance (para o aviso na tela Hoje).
CREATE FUNCTION adm_api.onboarding_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('tarefas');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'companyId', o.company_id, 'company', adm_private.company_name(o.company_id),
   'plan', o.plan_name, 'startDate', o.start_date, 'change', o.change, 'createdAt', o.created_at) ORDER BY o.created_at)
  FROM adm_private.company_onboarding o JOIN adm_private.companies c ON c.id = o.company_id AND c.deleted_at IS NULL
  WHERE o.status = 'pendente' AND adm_private.tasks_sees(o.company_id)), '[]'::jsonb);
END $$;

-- Implantação de uma empresa: a pendente ou a última concluída, a equipe e se dá para preparar.
CREATE FUNCTION adm_api.onboarding_get(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, false); o adm_private.company_onboarding; c adm_private.companies;
BEGIN
 SELECT * INTO o FROM adm_private.company_onboarding WHERE company_id = p_company AND status IN ('pendente', 'concluida')
 ORDER BY (status = 'pendente') DESC, created_at DESC LIMIT 1;
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('tarefas', true),
  'onboarding', CASE WHEN o.id IS NOT NULL THEN adm_private.onboarding_json(o) END,
  'plan', (SELECT jsonb_build_object('table', t.name, 'name', p->>'nome', 'services', cardinality(adm_private.plan_services(t.id, c.pricing_plan_id)))
    FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id),
  'templatesWithService', (SELECT count(*) FROM adm_private.tasks_config tc, jsonb_array_elements(CASE WHEN jsonb_typeof(tc.doc->'modelos') = 'array' THEN tc.doc->'modelos' ELSE '[]'::jsonb END) m
    WHERE nullif(m->>'servico', '') IS NOT NULL),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name))
    FROM adm_private.team_profiles t JOIN adm_private.users u ON u.id = t.user_id WHERE u.active), '[]'::jsonb),
  'members', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'lead', m.lead)) FROM adm_private.company_members m WHERE m.company_id = p_company), '[]'::jsonb));
END $$;

-- Preparar a implantação pelo plano atual da empresa (empresa cadastrada à mão ou plano trocado na ficha).
CREATE FUNCTION adm_api.onboarding_prepare(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); c adm_private.companies; oid uuid;
BEGIN
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 IF c.pricing_table_id IS NULL OR c.pricing_plan_id IS NULL THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'A empresa não tem plano vinculado. Vincule a tabela e o plano na ficha da empresa.';
 END IF;
 oid := adm_private.onboarding_start(p_company, NULL, c.pricing_table_id, c.pricing_plan_id, adm_private.today_br(), who);
 IF oid IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Nada a preparar: a empresa já tem as rotinas dos serviços do plano e o checklist está em dia.'; END IF;
 RETURN adm_private.onboarding_json((SELECT o FROM adm_private.company_onboarding o WHERE id = oid));
END $$;

-- Concluir: responsáveis das rotinas novas e do checklist; rotinas que saem: manter ou encerrar.
-- p_routines {idRotina: uuid|null}; p_checklist {idItem: uuid|null}; p_leaving {idRotina: "manter"|"encerrar"}.
CREATE FUNCTION adm_api.onboarding_finish(p_id uuid, p_routines jsonb, p_checklist jsonb, p_leaving jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE o adm_private.company_onboarding; who uuid; atual jsonb; rotinas jsonb := '[]'::jsonb; r jsonb; k text; v jsonb;
 hoje date := adm_private.today_br(); pessoa uuid; mudou boolean := false; encerradas integer := 0;
BEGIN
 SELECT * INTO o FROM adm_private.company_onboarding WHERE id = p_id FOR UPDATE;
 IF o.id IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Implantação não encontrada.'; END IF;
 who := adm_private.require_task_company(o.company_id, true);
 IF o.status <> 'pendente' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta implantação já foi concluída. Recarregue a página.'; END IF;
 IF jsonb_typeof(coalesce(p_routines, '{}')) <> 'object' OR jsonb_typeof(coalesce(p_checklist, '{}')) <> 'object' OR jsonb_typeof(coalesce(p_leaving, '{}')) <> 'object' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados da implantação inválidos.';
 END IF;
 -- Pessoas escolhidas: da equipe e ativas.
 FOR k, v IN SELECT * FROM jsonb_each(coalesce(p_routines, '{}') || coalesce(p_checklist, '{}')) LOOP
  IF jsonb_typeof(v) = 'string' AND NOT EXISTS (SELECT 1 FROM adm_private.team_profiles t JOIN adm_private.users u ON u.id = t.user_id
   WHERE u.active AND t.user_id::text = v #>> '{}') THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha responsáveis da equipe.';
  END IF;
 END LOOP;

 SELECT cr.doc INTO atual FROM adm_private.company_routines cr WHERE cr.company_id = o.company_id FOR UPDATE;
 IF atual IS NOT NULL THEN
  FOR r IN SELECT x FROM jsonb_array_elements(atual->'rotinas') x LOOP
   IF r->>'id' = ANY (o.added) AND p_routines ? (r->>'id') THEN
    r := jsonb_set(r, '{responsavel}', CASE WHEN jsonb_typeof(p_routines->(r->>'id')) = 'string' THEN p_routines->(r->>'id') ELSE 'null'::jsonb END);
    mudou := true;
   END IF;
   IF r->>'id' = ANY (o.leaving) AND p_leaving->>(r->>'id') = 'encerrar' AND coalesce((r->>'ativa')::boolean, true) THEN
    -- Encerra a partir de hoje: some das próximas datas e o histórico fica. Rotina que ainda nem
    -- começou fica inativa.
    r := CASE WHEN (r->>'inicio')::date > hoje THEN jsonb_set(r, '{ativa}', 'false'::jsonb)
     ELSE jsonb_set(r, '{fim}', to_jsonb(hoje)) END;
    mudou := true;
    encerradas := encerradas + 1;
   END IF;
   rotinas := rotinas || jsonb_build_array(r);
  END LOOP;
  IF mudou THEN
   UPDATE adm_private.company_routines cr SET doc = jsonb_set(cr.doc, '{rotinas}', rotinas), revision = cr.revision + 1, updated_by = who, updated_at = now()
   WHERE cr.company_id = o.company_id;
  END IF;
 END IF;

 FOR k, v IN SELECT * FROM jsonb_each(coalesce(p_checklist, '{}')) LOOP
  pessoa := CASE WHEN jsonb_typeof(v) = 'string' THEN (v #>> '{}')::uuid END;
  UPDATE adm_private.checklist_items SET assignee_id = pessoa, updated_at = now()
  WHERE id::text = k AND company_id = o.company_id AND done_at IS NULL AND assignee_id IS DISTINCT FROM pessoa;
 END LOOP;

 UPDATE adm_private.company_onboarding SET status = 'concluida', done_at = now(), done_by = who WHERE id = o.id RETURNING * INTO o;
 PERFORM adm_private.audit_log(who, 'onboarding.finish', 'company', o.company_id::text, jsonb_build_object('onboarding', o.id, 'closed', encerradas));
 RETURN adm_private.onboarding_json(o);
END $$;

REVOKE ALL ON FUNCTION adm_api.onboarding_list(), adm_api.onboarding_get(uuid), adm_api.onboarding_prepare(uuid),
 adm_api.onboarding_finish(uuid, jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.onboarding_list(), adm_api.onboarding_get(uuid), adm_api.onboarding_prepare(uuid),
 adm_api.onboarding_finish(uuid, jsonb, jsonb, jsonb) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('022_implantacao');
NOTIFY pgrst, 'reload schema';
COMMIT;
