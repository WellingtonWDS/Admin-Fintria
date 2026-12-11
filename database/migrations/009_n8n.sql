-- Fase 7 — n8n: avisos e e-mail de recebimento.
-- Saída: eventos (tarefa atribuída, tarefa reaberta, comunicação recebida) entram numa fila
-- (outbox); o servidor envia cada um ao webhook do n8n, assinado, e tenta de novo se falhar.
-- O resumo diário (atrasadas, do dia e checklist vencido) é pedido pelo n8n.
-- Entrada: o n8n lê a caixa de recebimento, descobre a empresa pelo endereço
-- (docs+<chave>@…), salva os anexos no Drive e registra uma comunicação pendente.
-- O n8n usa a mesma conta técnica do login (adm_identity_gateway), com o propósito
-- "integration": só alcança as funções int_* abaixo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Chave de cada empresa no endereço de recebimento (docs+<chave>@…) ------------------------
CREATE FUNCTION adm_private.slug(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT nullif(btrim(left(regexp_replace(lower(translate(coalesce(p, ''),
  'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')),
  '[^a-z0-9]+', '-', 'g'), 30), '-'), '')
$$;

ALTER TABLE adm_private.companies ADD COLUMN inbox_key text CHECK (inbox_key ~ '^[a-z0-9][a-z0-9-]{0,39}$');
CREATE UNIQUE INDEX companies_inbox_key ON adm_private.companies (inbox_key);

CREATE FUNCTION adm_private.free_inbox_key(p_name text, p_except uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE base text := coalesce(adm_private.slug(p_name), 'empresa'); k text := base; n integer := 1;
BEGIN
 WHILE EXISTS (SELECT 1 FROM adm_private.companies WHERE inbox_key = k AND id IS DISTINCT FROM p_except) LOOP
  n := n + 1; k := left(base, 36) || '-' || n;
 END LOOP;
 RETURN k;
END $$;

CREATE FUNCTION adm_private.company_inbox_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NEW.inbox_key IS NULL THEN NEW.inbox_key := adm_private.free_inbox_key(coalesce(nullif(NEW.trade_name, ''), NEW.legal_name), NEW.id); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER company_inbox_key BEFORE INSERT ON adm_private.companies FOR EACH ROW EXECUTE FUNCTION adm_private.company_inbox_key();

DO $$
DECLARE c record;
BEGIN
 FOR c IN SELECT id, coalesce(nullif(trade_name, ''), legal_name) AS nome FROM adm_private.companies ORDER BY created_at LOOP
  UPDATE adm_private.companies SET inbox_key = adm_private.free_inbox_key(c.nome, c.id) WHERE id = c.id;
 END LOOP;
END $$;

-- Remetentes bloqueados: e-mail completo ou "@dominio". company_id nulo = vale para todas.
CREATE TABLE adm_private.inbox_blocked (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid REFERENCES adm_private.companies ON DELETE CASCADE,
 sender text NOT NULL CHECK (sender = lower(btrim(sender)) AND length(sender) BETWEEN 3 AND 254 AND sender ~ '^([^@[:space:]]+)?@[^@[:space:]]+\.[^@[:space:]]+$'),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX inbox_blocked_unique ON adm_private.inbox_blocked (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), sender);

-- Comunicações recebidas por e-mail. company_id nulo = não foi possível identificar a empresa.
CREATE TABLE adm_private.communications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid REFERENCES adm_private.companies ON DELETE CASCADE,
 message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 500),
 inbox_to text NOT NULL DEFAULT '' CHECK (length(inbox_to) <= 500),
 from_email text NOT NULL CHECK (length(from_email) BETWEEN 3 AND 254),
 from_name text NOT NULL DEFAULT '' CHECK (length(from_name) <= 200),
 subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 500),
 body text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
 received_at timestamptz NOT NULL,
 attachments jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attachments) = 'array' AND jsonb_array_length(attachments) <= 50),
 status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'tratada')),
 handled_note text NOT NULL DEFAULT '' CHECK (length(handled_note) <= 1000),
 handled_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 handled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX communications_message ON adm_private.communications (message_id);
CREATE INDEX communications_company ON adm_private.communications (company_id, status, received_at DESC);

-- Preferências de aviso de cada pessoa (sem registro = recebe tudo).
CREATE TABLE adm_private.notification_prefs (
 user_id uuid PRIMARY KEY REFERENCES adm_private.users ON DELETE CASCADE,
 events boolean NOT NULL DEFAULT true,
 digest boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Fila de avisos a enviar ao n8n.
CREATE TABLE adm_private.outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta', 'comunicacao.recebida')),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
 state text NOT NULL DEFAULT 'pendente' CHECK (state IN ('pendente', 'enviado', 'falhou', 'expirado')),
 attempts integer NOT NULL DEFAULT 0,
 next_try timestamptz NOT NULL DEFAULT now(),
 last_error text NOT NULL DEFAULT '' CHECK (length(last_error) <= 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz
);
CREATE INDEX outbox_pending ON adm_private.outbox (next_try) WHERE state = 'pendente';

ALTER TABLE adm_private.inbox_blocked ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.communications ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.outbox ENABLE ROW LEVEL SECURITY;

-- Integração -----------------------------------------------------------------------------------
CREATE FUNCTION adm_private.integration_valid() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.claims() @> '{"role":"adm_identity_gateway","iss":"fintria-admin-api","aud":"fintria-admin-postgrest","purpose":"integration"}'::jsonb
$$;

CREATE FUNCTION adm_private.require_integration() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NOT adm_private.integration_valid() THEN RAISE SQLSTATE 'PT401' USING MESSAGE = 'Integração não autorizada.'; END IF;
END $$;

-- Antes de cada requisição: sessão válida, login (identity) ou integração.
CREATE OR REPLACE FUNCTION adm_api.check_session() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NOT adm_private.gateway_valid() AND NOT adm_private.integration_valid() AND adm_private.actor() IS NULL THEN
  RAISE SQLSTATE 'PT401' USING MESSAGE = 'Sessão inválida, expirada ou revogada.';
 END IF;
END $$;

-- Avisos ---------------------------------------------------------------------------------------
CREATE FUNCTION adm_private.company_name(p_company uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(nullif(trade_name, ''), legal_name) FROM adm_private.companies WHERE id = p_company
$$;

-- Põe um aviso na fila, se a pessoa está ativa, quer avisos e não é quem fez a ação.
CREATE FUNCTION adm_private.notify(p_user uuid, p_kind text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF p_user IS NULL OR p_user = adm_private.actor() THEN RETURN; END IF;
 IF NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = p_user AND active) THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM adm_private.notification_prefs WHERE user_id = p_user AND NOT events) THEN RETURN; END IF;
 INSERT INTO adm_private.outbox (kind, user_id, payload) VALUES (p_kind, p_user, p_payload);
END $$;

-- Tarefa atribuída: rotina nova ou com responsável trocado.
CREATE FUNCTION adm_private.routines_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb; antes jsonb; quem text := (SELECT name FROM adm_private.users WHERE id = adm_private.actor());
BEGIN
 FOR r IN SELECT x FROM jsonb_array_elements(NEW.doc->'rotinas') x WHERE coalesce(x->>'responsavel', '') <> '' AND coalesce((x->>'ativa')::boolean, true) LOOP
  antes := CASE WHEN TG_OP = 'UPDATE' THEN (SELECT y FROM jsonb_array_elements(OLD.doc->'rotinas') y WHERE y->>'id' = r->>'id' LIMIT 1) END;
  IF antes IS NULL OR antes->>'responsavel' IS DISTINCT FROM r->>'responsavel' OR NOT coalesce((antes->>'ativa')::boolean, true) THEN
   BEGIN
    PERFORM adm_private.notify((r->>'responsavel')::uuid, 'tarefa.atribuida', jsonb_build_object(
     'companyId', NEW.company_id, 'company', adm_private.company_name(NEW.company_id), 'routineId', r->>'id', 'task', r->>'nome',
     'priority', r->>'prioridade', 'oneOff', r->'repeticao'->>'tipo' = 'unica', 'date', r->>'inicio', 'by', quem));
   EXCEPTION WHEN invalid_text_representation THEN NULL;
   END;
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER routines_notify AFTER INSERT OR UPDATE OF doc ON adm_private.company_routines FOR EACH ROW EXECUTE FUNCTION adm_private.routines_notify();

-- Tarefa reaberta: avisa o responsável da rotina (ou o responsável principal da empresa).
CREATE FUNCTION adm_private.reopen_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb; alvo uuid;
BEGIN
 SELECT x INTO r FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') x
  WHERE cr.company_id = NEW.company_id AND x->>'id' = NEW.routine_id LIMIT 1;
 BEGIN
  alvo := nullif(r->>'responsavel', '')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN alvo := NULL;
 END;
 alvo := coalesce(alvo, (SELECT user_id FROM adm_private.company_members WHERE company_id = NEW.company_id AND lead));
 PERFORM adm_private.notify(alvo, 'tarefa.reaberta', jsonb_build_object(
  'companyId', NEW.company_id, 'company', adm_private.company_name(NEW.company_id), 'routineId', NEW.routine_id,
  'task', coalesce(r->>'nome', NEW.routine_id), 'date', NEW.due_key, 'reason', NEW.reason,
  'by', (SELECT name FROM adm_private.users WHERE id = NEW.reopened_by)));
 RETURN NULL;
END $$;
CREATE TRIGGER reopen_notify AFTER INSERT ON adm_private.task_reopens FOR EACH ROW EXECUTE FUNCTION adm_private.reopen_notify();

-- Comunicação recebida: avisa o responsável principal (ou todos os vinculados); sem empresa,
-- os administradores.
CREATE FUNCTION adm_private.communication_notify(c adm_private.communications) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE u uuid; dados jsonb := jsonb_build_object('communicationId', c.id, 'companyId', c.company_id, 'company', adm_private.company_name(c.company_id),
  'from', c.from_email, 'fromName', c.from_name, 'subject', c.subject, 'receivedAt', c.received_at, 'attachments', jsonb_array_length(c.attachments));
BEGIN
 FOR u IN
  SELECT user_id FROM adm_private.company_members WHERE c.company_id IS NOT NULL AND company_id = c.company_id
   AND (lead OR NOT EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = c.company_id AND lead))
  UNION SELECT id FROM adm_private.users WHERE c.company_id IS NULL AND is_admin AND active
 LOOP
  PERFORM adm_private.notify(u, 'comunicacao.recebida', dados);
 END LOOP;
END $$;

-- Bloqueio: o remetente bate com um e-mail ou domínio bloqueado da empresa ou geral.
CREATE FUNCTION adm_private.sender_blocked(p_company uuid, p_from text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.inbox_blocked b
  WHERE (b.company_id IS NULL OR b.company_id = p_company)
   AND (b.sender = lower(btrim(p_from)) OR (left(b.sender, 1) = '@' AND right(lower(btrim(p_from)), length(b.sender)) = b.sender)))
$$;

-- API do n8n (propósito "integration") ---------------------------------------------------------
-- Descobre a empresa pela chave do endereço e diz se o remetente está bloqueado.
CREATE FUNCTION adm_api.int_inbox_lookup(p_key text, p_from text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.companies;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO c FROM adm_private.companies WHERE inbox_key = lower(p_key) AND deleted_at IS NULL;
 RETURN jsonb_build_object('found', FOUND, 'companyId', c.id, 'company', coalesce(nullif(c.trade_name, ''), c.legal_name),
  'driveUrl', coalesce(c.drive_url, ''), 'blocked', adm_private.sender_blocked(c.id, p_from));
END $$;

-- Registra a comunicação (a mesma mensagem só entra uma vez). Remetente bloqueado não entra.
CREATE FUNCTION adm_api.int_inbox_save(p_key text, p_message_id text, p_to text, p_from text, p_from_name text, p_subject text,
 p_body text, p_received_at timestamptz, p_attachments jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE empresa uuid; c adm_private.communications;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT id INTO empresa FROM adm_private.companies WHERE inbox_key = lower(p_key) AND deleted_at IS NULL;
 IF adm_private.sender_blocked(empresa, p_from) THEN RETURN jsonb_build_object('status', 'bloqueada', 'companyId', empresa); END IF;
 SELECT * INTO c FROM adm_private.communications WHERE message_id = p_message_id;
 IF FOUND THEN RETURN jsonb_build_object('status', 'repetida', 'id', c.id, 'companyId', c.company_id); END IF;
 BEGIN
  INSERT INTO adm_private.communications (company_id, message_id, inbox_to, from_email, from_name, subject, body, received_at, attachments)
  VALUES (empresa, p_message_id, coalesce(p_to, ''), lower(btrim(p_from)), coalesce(p_from_name, ''), coalesce(p_subject, ''), coalesce(p_body, ''),
   coalesce(p_received_at, now()), coalesce(p_attachments, '[]'::jsonb))
  RETURNING * INTO c;
 EXCEPTION
  WHEN unique_violation THEN RETURN jsonb_build_object('status', 'repetida');
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados do e-mail inválidos.';
 END;
 PERFORM adm_private.communication_notify(c);
 RETURN jsonb_build_object('status', 'registrada', 'id', c.id, 'companyId', c.company_id);
END $$;

-- Retira avisos da fila para envio (até p_limit), já com o destinatário.
CREATE FUNCTION adm_api.int_outbox_take(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 UPDATE adm_private.outbox SET state = 'expirado' WHERE state = 'pendente' AND created_at < now() - interval '3 days';
 DELETE FROM adm_private.outbox WHERE state <> 'pendente' AND created_at < now() - interval '30 days';
 WITH alvo AS (
  SELECT id FROM adm_private.outbox WHERE state = 'pendente' AND next_try <= now() ORDER BY id LIMIT least(greatest(coalesce(p_limit, 20), 1), 100) FOR UPDATE SKIP LOCKED
 ), marcado AS (
  -- Reserva por alguns minutos (outra execução não pega o mesmo aviso); a espera cresce a cada tentativa.
  UPDATE adm_private.outbox o SET attempts = o.attempts + 1, next_try = now() + make_interval(mins => 2 * (o.attempts + 1) * (o.attempts + 1))
  FROM alvo WHERE o.id = alvo.id RETURNING o.*
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'type', m.kind, 'createdAt', m.created_at,
   'recipient', jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email), 'data', m.payload) ORDER BY m.id), '[]'::jsonb)
 INTO r FROM marcado m JOIN adm_private.users u ON u.id = m.user_id;
 RETURN r;
END $$;

CREATE FUNCTION adm_api.int_outbox_done(p_ids bigint[], p_ok boolean, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 IF p_ok THEN
  UPDATE adm_private.outbox SET state = 'enviado', sent_at = now(), last_error = '' WHERE id = ANY (p_ids) AND state = 'pendente';
 ELSE
  UPDATE adm_private.outbox SET last_error = left(coalesce(p_error, ''), 500), state = CASE WHEN attempts >= 8 THEN 'falhou' ELSE 'pendente' END
  WHERE id = ANY (p_ids) AND state = 'pendente';
 END IF;
END $$;

-- Dados para o resumo diário: todas as empresas em operação, com rotinas e registros, o
-- checklist em aberto vencido e as pessoas que querem o resumo.
CREATE FUNCTION adm_api.int_digest_data(p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE cfg jsonb := (SELECT doc FROM adm_private.tasks_config); atraso integer;
BEGIN
 PERFORM adm_private.require_integration();
 atraso := coalesce((cfg->>'diasAtraso')::integer, 60);
 RETURN jsonb_build_object(
  'config', cfg,
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email) ORDER BY lower(u.name))
    FROM adm_private.users u WHERE u.active
     AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = 'tarefas'))
     AND NOT EXISTS (SELECT 1 FROM adm_private.notification_prefs p WHERE p.user_id = u.id AND NOT p.digest)), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'members', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'lead', m.lead)) FROM adm_private.company_members m WHERE m.company_id = c.id), '[]'::jsonb),
     'routines', coalesce(r.doc->'rotinas', '[]'::jsonb)))
    FROM adm_private.companies c LEFT JOIN adm_private.company_routines r ON r.company_id = c.id
    WHERE c.deleted_at IS NULL AND c.status IN ('implantacao', 'ativa')), '[]'::jsonb),
  'records', coalesce((SELECT jsonb_agg(jsonb_build_object('c', t.company_id, 'r', t.routine_id, 'k', t.due_key, 'm', t.moved_to, 'd', t.done_at))
    FROM adm_private.task_records t JOIN adm_private.companies c ON c.id = t.company_id AND c.deleted_at IS NULL AND c.status IN ('implantacao', 'ativa')
    WHERE t.due_key BETWEEN p_today - atraso - 60 AND p_today + 60 OR t.moved_to BETWEEN p_today - atraso AND p_today), '[]'::jsonb),
  'checklist', coalesce((SELECT jsonb_agg(jsonb_build_object('companyId', i.company_id, 'company', coalesce(nullif(c.trade_name, ''), c.legal_name),
     'name', i.name, 'due', i.due_date, 'userId', coalesce(i.assignee_id, (SELECT user_id FROM adm_private.company_members WHERE company_id = i.company_id AND lead))))
    FROM adm_private.checklist_items i JOIN adm_private.companies c ON c.id = i.company_id AND c.deleted_at IS NULL AND c.status IN ('implantacao', 'ativa')
    WHERE i.done_at IS NULL AND i.due_date IS NOT NULL AND i.due_date < p_today), '[]'::jsonb),
  'communications', coalesce((SELECT jsonb_object_agg(coalesce(company_id::text, 'none'), n) FROM (SELECT company_id, count(*) n FROM adm_private.communications
    WHERE status = 'pendente' GROUP BY company_id) x), '{}'::jsonb));
END $$;

-- API da equipe: comunicações -------------------------------------------------------------------
-- Vê: empresa ao alcance em Tarefas; sem empresa: quem gerencia tarefas.
CREATE FUNCTION adm_private.comm_sees(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN p_company IS NULL THEN adm_private.can_manage_tasks() ELSE adm_private.tasks_sees(p_company) END
$$;

CREATE FUNCTION adm_private.communication_json(c adm_private.communications) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', c.id, 'companyId', c.company_id, 'company', adm_private.company_name(c.company_id),
  'to', c.inbox_to, 'from', c.from_email, 'fromName', c.from_name, 'subject', c.subject, 'body', c.body, 'receivedAt', c.received_at,
  'attachments', c.attachments, 'status', c.status, 'note', c.handled_note, 'handledAt', c.handled_at,
  'handledBy', (SELECT name FROM adm_private.users WHERE id = c.handled_by),
  'blocked', adm_private.sender_blocked(c.company_id, c.from_email))
$$;

-- Lista (de uma empresa, ou de todas as que a pessoa vê). p_status: pendente | tratada | todas.
CREATE FUNCTION adm_api.comms_list(p_company uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); gerencia boolean := adm_private.can_manage_tasks();
BEGIN
 IF p_company IS NOT NULL THEN PERFORM adm_private.require_task_company(p_company, false); END IF;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('tarefas', true),
  'canManage', gerencia,
  'items', coalesce((SELECT jsonb_agg(adm_private.communication_json(c) ORDER BY c.received_at DESC) FROM (
    SELECT * FROM adm_private.communications c
    WHERE (CASE WHEN p_company IS NULL THEN adm_private.comm_sees(c.company_id) ELSE c.company_id = p_company END)
     AND (coalesce(p_status, 'pendente') = 'todas' OR c.status = coalesce(p_status, 'pendente'))
     AND (c.company_id IS NULL OR EXISTS (SELECT 1 FROM adm_private.companies x WHERE x.id = c.company_id AND x.deleted_at IS NULL))
    ORDER BY c.received_at DESC LIMIT 300) c), '[]'::jsonb),
  'pending', (SELECT count(*) FROM adm_private.communications c WHERE c.status = 'pendente'
    AND (CASE WHEN p_company IS NULL THEN adm_private.comm_sees(c.company_id) ELSE c.company_id = p_company END)),
  'inbox', CASE WHEN p_company IS NOT NULL THEN (SELECT jsonb_build_object('key', c.inbox_key,
     'blocked', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'sender', b.sender, 'at', b.created_at,
       'by', (SELECT name FROM adm_private.users WHERE id = b.created_by)) ORDER BY b.sender) FROM adm_private.inbox_blocked b WHERE b.company_id = c.id), '[]'::jsonb))
    FROM adm_private.companies c WHERE c.id = p_company) END,
  'globalBlocked', CASE WHEN gerencia THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'sender', b.sender, 'at', b.created_at,
     'by', (SELECT name FROM adm_private.users WHERE id = b.created_by)) ORDER BY b.sender) FROM adm_private.inbox_blocked b WHERE b.company_id IS NULL), '[]'::jsonb) END,
  'companies', CASE WHEN gerencia AND p_company IS NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name))) FROM adm_private.companies c WHERE c.deleted_at IS NULL AND adm_private.tasks_sees(c.id)), '[]'::jsonb) END);
END $$;

CREATE FUNCTION adm_private.require_comm(p_id uuid, p_write boolean) RETURNS adm_private.communications
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.communications;
BEGIN
 PERFORM adm_private.require_module('tarefas', p_write);
 SELECT * INTO c FROM adm_private.communications WHERE id = p_id;
 IF NOT FOUND OR NOT adm_private.comm_sees(c.company_id) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Comunicação não encontrada.'; END IF;
 RETURN c;
END $$;

-- Marca como tratada (com observação) ou volta para pendente.
CREATE FUNCTION adm_api.comms_handle(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.communications := adm_private.require_comm(p_id, true); who uuid := adm_private.actor();
BEGIN
 IF p_status NOT IN ('pendente', 'tratada') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Situação inválida.'; END IF;
 IF length(coalesce(p_note, '')) > 1000 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Observação: até 1000 caracteres.'; END IF;
 UPDATE adm_private.communications SET status = p_status, handled_note = CASE WHEN p_status = 'tratada' THEN coalesce(btrim(p_note), '') ELSE '' END,
  handled_by = CASE WHEN p_status = 'tratada' THEN who END, handled_at = CASE WHEN p_status = 'tratada' THEN now() END
 WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'communication.' || p_status, 'communication', p_id::text, jsonb_build_object('company', c.company_id));
 RETURN adm_private.communication_json(c);
END $$;

-- Leva uma comunicação sem empresa (ou da empresa errada) para outra empresa: quem gerencia tarefas.
CREATE FUNCTION adm_api.comms_assign(p_id uuid, p_company uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.communications := adm_private.require_comm(p_id, true); who uuid := adm_private.actor();
BEGIN
 IF NOT adm_private.can_manage_tasks() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente gestores podem mudar a empresa de uma comunicação.'; END IF;
 PERFORM adm_private.require_task_company(p_company, true);
 UPDATE adm_private.communications SET company_id = p_company WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'communication.assign', 'communication', p_id::text, jsonb_build_object('company', p_company));
 PERFORM adm_private.communication_notify(c);
 RETURN adm_private.communication_json(c);
END $$;

-- Bloqueia (ou desbloqueia) um remetente. p_company nulo = para todas as empresas (gestores).
CREATE FUNCTION adm_api.inbox_block(p_company uuid, p_sender text, p_block boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s text := lower(btrim(coalesce(p_sender, '')));
BEGIN
 IF p_company IS NULL THEN
  who := adm_private.require_module('tarefas', true);
  IF NOT adm_private.can_manage_tasks() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente gestores podem bloquear para todas as empresas.'; END IF;
 ELSE
  who := adm_private.require_task_company(p_company, true);
 END IF;
 IF p_block THEN
  BEGIN
   INSERT INTO adm_private.inbox_blocked (company_id, sender, created_by) VALUES (p_company, s, who) ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe um e-mail (nome@dominio.com) ou um domínio (@dominio.com).';
  END;
 ELSE
  DELETE FROM adm_private.inbox_blocked WHERE company_id IS NOT DISTINCT FROM p_company AND sender = s;
 END IF;
 PERFORM adm_private.audit_log(who, CASE WHEN p_block THEN 'inbox.block' ELSE 'inbox.unblock' END, 'company', coalesce(p_company::text, 'todas'), jsonb_build_object('sender', s));
END $$;

-- Troca a chave do endereço de recebimento: quem gerencia tarefas.
CREATE FUNCTION adm_api.inbox_key_save(p_company uuid, p_key text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); k text := lower(btrim(coalesce(p_key, '')));
BEGIN
 IF NOT adm_private.can_manage_tasks() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente gestores podem mudar o endereço de recebimento.'; END IF;
 IF k !~ '^[a-z0-9][a-z0-9-]{0,39}$' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Use só letras minúsculas sem acento, números e hífen (até 40).';
 END IF;
 BEGIN
  UPDATE adm_private.companies SET inbox_key = k WHERE id = p_company;
 EXCEPTION WHEN unique_violation THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este endereço já é de outra empresa.';
 END;
 PERFORM adm_private.audit_log(who, 'inbox.key', 'company', p_company::text, jsonb_build_object('key', k));
 RETURN k;
END $$;

-- Preferências de aviso da própria pessoa.
CREATE FUNCTION adm_api.notify_prefs_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 RETURN coalesce((SELECT jsonb_build_object('events', events, 'digest', digest) FROM adm_private.notification_prefs WHERE user_id = who),
  '{"events": true, "digest": true}'::jsonb);
END $$;

CREATE FUNCTION adm_api.notify_prefs_save(p_events boolean, p_digest boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 INSERT INTO adm_private.notification_prefs (user_id, events, digest) VALUES (who, coalesce(p_events, true), coalesce(p_digest, true))
 ON CONFLICT (user_id) DO UPDATE SET events = excluded.events, digest = excluded.digest, updated_at = now();
 RETURN jsonb_build_object('events', coalesce(p_events, true), 'digest', coalesce(p_digest, true));
END $$;

GRANT EXECUTE ON FUNCTION adm_api.int_inbox_lookup(text, text),
 adm_api.int_inbox_save(text, text, text, text, text, text, text, timestamptz, jsonb),
 adm_api.int_outbox_take(integer), adm_api.int_outbox_done(bigint[], boolean, text), adm_api.int_digest_data(date)
 TO adm_identity_gateway;
GRANT EXECUTE ON FUNCTION adm_api.comms_list(uuid, text), adm_api.comms_handle(uuid, text, text), adm_api.comms_assign(uuid, uuid),
 adm_api.inbox_block(uuid, text, boolean), adm_api.inbox_key_save(uuid, text),
 adm_api.notify_prefs_get(), adm_api.notify_prefs_save(boolean, boolean)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('009_n8n');
NOTIFY pgrst, 'reload schema';
COMMIT;
