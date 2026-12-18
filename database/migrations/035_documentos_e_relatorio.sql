-- Fase 16 — Relatório mensal ao cliente e cobrança de documentos.
--  • doc_requests: tarefa "aguardando cliente". A equipe pede um documento (e-mail ao cliente);
--    o sistema manda lembretes até chegar e-mail com anexo da empresa pela caixa de recebimento
--    (aí o pedido fecha sozinho e quem pediu é avisado) ou até a equipe marcar como recebido.
--  • client_reports: relatório do mês para o cliente (rascunho revisado pelo responsável e
--    enviado por e-mail com link para a página do cliente, que baixa em PDF).
--  • client_report_rounds: no início de cada mês, avisa os responsáveis uma vez só.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.doc_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 routine_id text NOT NULL CHECK (routine_id ~ '^[a-z0-9-]{1,40}$'),
 due_key date NOT NULL,
 item text NOT NULL CHECK (item = btrim(item) AND length(item) BETWEEN 1 AND 300),
 message text NOT NULL DEFAULT '' CHECK (length(message) <= 2000),
 recipient text NOT NULL CHECK (length(recipient) BETWEEN 3 AND 500),
 requested_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 reminders integer NOT NULL DEFAULT 0 CHECK (reminders >= 0),
 last_sent_at timestamptz NOT NULL DEFAULT now(),
 next_reminder_on date,
 closed_at timestamptz,
 closed_how text CHECK (closed_how IN ('email', 'manual', 'cancelado')),
 closed_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 communication_id uuid REFERENCES adm_private.communications ON DELETE SET NULL,
 CHECK ((closed_at IS NULL) = (closed_how IS NULL))
);
CREATE INDEX doc_requests_open ON adm_private.doc_requests (company_id) WHERE closed_at IS NULL;
CREATE INDEX doc_requests_task ON adm_private.doc_requests (company_id, routine_id, due_key);
CREATE INDEX doc_requests_reminder ON adm_private.doc_requests (next_reminder_on) WHERE closed_at IS NULL;

CREATE TABLE adm_private.client_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 month date NOT NULL CHECK (extract(day FROM month) = 1),
 summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object' AND octet_length(summary::text) <= 262144),
 highlights text NOT NULL DEFAULT '' CHECK (length(highlights) <= 4000),
 recipient text NOT NULL DEFAULT '' CHECK (length(recipient) <= 500),
 status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'enviado')),
 public_token text UNIQUE CHECK (public_token ~ '^[A-Za-z0-9_-]{40,64}$'),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 sent_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 sent_at timestamptz,
 viewed_at timestamptz,
 view_count integer NOT NULL DEFAULT 0,
 UNIQUE (company_id, month),
 CHECK ((status = 'enviado') = (public_token IS NOT NULL AND sent_at IS NOT NULL))
);

CREATE TABLE adm_private.client_report_rounds (month date PRIMARY KEY, notified_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE adm_private.doc_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.client_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.client_report_rounds ENABLE ROW LEVEL SECURITY;

ALTER TABLE adm_private.outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE adm_private.outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta',
 'comunicacao.recebida', 'proposta.aceita', 'proposta.recusada', 'contrato.assinado', 'implantacao.pendente', 'checklist.atribuido',
 'crm.atividade', 'crm.lead', 'documento.recebido', 'documento.sem_resposta', 'relatorio.mensal'));

-- Funções internas -----------------------------------------------------------------------------
-- Rotina (nome e responsável: o da rotina ou o responsável principal da empresa).
CREATE FUNCTION adm_private.routine_info(p_company uuid, p_routine text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('name', coalesce(r->>'nome', 'Tarefa'),
  'owner', coalesce((SELECT u.id::text FROM adm_private.users u WHERE u.id::text = r->>'responsavel'),
   (SELECT user_id::text FROM adm_private.company_members WHERE company_id = p_company AND lead)))
 FROM (SELECT (SELECT x FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') x
   WHERE cr.company_id = p_company AND x->>'id' = p_routine LIMIT 1) AS r) s
$$;

-- Contato padrão do cliente: o principal com e-mail, senão o primeiro contato com e-mail.
CREATE FUNCTION adm_private.company_contact(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((SELECT jsonb_build_object('name', coalesce(x->>'name', ''), 'email', x->>'email', 'phone', coalesce(x->>'phone', ''))
   FROM adm_private.companies c, jsonb_array_elements(coalesce(c.details->'contacts', '[]')) WITH ORDINALITY AS t(x, n)
   WHERE c.id = p_company AND coalesce(x->>'email', '') <> '' ORDER BY (x->>'main')::boolean IS TRUE DESC, n LIMIT 1),
  '{"name": "", "email": "", "phone": ""}'::jsonb)
$$;

CREATE FUNCTION adm_private.doc_request_json(d adm_private.doc_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', d.id, 'c', d.company_id, 'r', d.routine_id, 'k', d.due_key, 'item', d.item, 'message', d.message,
  'recipient', d.recipient, 'requestedAt', d.requested_at, 'by', adm_private.user_name(d.requested_by), 'reminders', d.reminders,
  'lastSentAt', d.last_sent_at, 'nextReminder', d.next_reminder_on, 'closedAt', d.closed_at, 'closedHow', d.closed_how,
  'closedBy', adm_private.user_name(d.closed_by),
  'email', (SELECT jsonb_build_object('id', m.id, 'from', m.from_email, 'subject', m.subject) FROM adm_private.communications m WHERE m.id = d.communication_id))
$$;

-- E-mail com anexo da empresa chegou (ou teve a empresa definida): fecha os pedidos em aberto
-- feitos antes dele e avisa quem pediu e o responsável da tarefa.
CREATE FUNCTION adm_private.doc_requests_received() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE d adm_private.doc_requests; info jsonb;
BEGIN
 IF NEW.company_id IS NULL OR jsonb_array_length(NEW.attachments) = 0 THEN RETURN NULL; END IF;
 IF TG_OP = 'UPDATE' AND OLD.company_id IS NOT DISTINCT FROM NEW.company_id THEN RETURN NULL; END IF;
 FOR d IN UPDATE adm_private.doc_requests SET closed_at = now(), closed_how = 'email', communication_id = NEW.id, next_reminder_on = NULL
   WHERE company_id = NEW.company_id AND closed_at IS NULL AND requested_at <= NEW.received_at RETURNING * LOOP
  info := adm_private.routine_info(d.company_id, d.routine_id);
  PERFORM adm_private.notify(u, 'documento.recebido', jsonb_build_object('companyId', d.company_id, 'company', adm_private.company_name(d.company_id),
   'item', d.item, 'task', info->>'name', 'date', d.due_key, 'from', NEW.from_email, 'subject', NEW.subject,
   'attachments', jsonb_array_length(NEW.attachments), 'receivedAt', NEW.received_at))
  FROM (SELECT DISTINCT x AS u FROM unnest(ARRAY[d.requested_by, (info->>'owner')::uuid]) x WHERE x IS NOT NULL) s;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER communications_doc_requests AFTER INSERT OR UPDATE OF company_id ON adm_private.communications
 FOR EACH ROW EXECUTE FUNCTION adm_private.doc_requests_received();

CREATE FUNCTION adm_private.client_report_json(r adm_private.client_reports) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', r.id, 'companyId', r.company_id, 'month', to_char(r.month, 'YYYY-MM'), 'summary', r.summary,
  'highlights', r.highlights, 'recipient', r.recipient, 'status', r.status, 'revision', r.revision,
  'token', CASE WHEN adm_private.has_module('tarefas', true) THEN r.public_token END,
  'updatedAt', r.updated_at, 'updatedBy', adm_private.user_name(r.updated_by), 'sentAt', r.sent_at, 'sentBy', adm_private.user_name(r.sent_by),
  'viewedAt', r.viewed_at, 'viewCount', r.view_count)
$$;

-- API: pedidos de documento --------------------------------------------------------------------
-- p_next: data do primeiro lembrete (calculada pelo backend com o calendário de dias úteis).
CREATE FUNCTION adm_api.doc_request_create(p_company uuid, p_routine text, p_key date, p_item text, p_message text,
 p_recipient text, p_next date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); d adm_private.doc_requests; c adm_private.companies;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.company_routines cr,
   jsonb_array_elements(cr.doc->'rotinas') x WHERE cr.company_id = p_company AND x->>'id' = p_routine) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tarefa não encontrada. Recarregue a página.';
 END IF;
 INSERT INTO adm_private.doc_requests (company_id, routine_id, due_key, item, message, recipient, requested_by, next_reminder_on)
 VALUES (p_company, p_routine, p_key, btrim(p_item), coalesce(btrim(p_message), ''), btrim(p_recipient), who, p_next) RETURNING * INTO d;
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 PERFORM adm_private.audit_log(who, 'doc_request.create', 'company', p_company::text, jsonb_build_object('item', d.item, 'routine', p_routine, 'date', p_key));
 RETURN adm_private.doc_request_json(d) || jsonb_build_object('company', adm_private.company_name(p_company), 'inboxKey', c.inbox_key,
  'task', adm_private.routine_info(p_company, p_routine)->>'name', 'fromName', adm_private.user_name(who),
  'fromEmail', (SELECT email FROM adm_private.users WHERE id = who));
END $$;

-- O e-mail do pedido não saiu: desfaz o pedido recém-criado (só quem pediu, antes de qualquer lembrete).
CREATE FUNCTION adm_api.doc_request_discard(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true);
BEGIN
 DELETE FROM adm_private.doc_requests WHERE id = p_id AND requested_by = who AND reminders = 0 AND closed_at IS NULL
  AND requested_at > now() - interval '10 minutes';
END $$;

-- Fecha à mão: recebido (por outro meio, como WhatsApp) ou cancelado.
CREATE FUNCTION adm_api.doc_request_close(p_id uuid, p_received boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; d adm_private.doc_requests;
BEGIN
 SELECT * INTO d FROM adm_private.doc_requests WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pedido não encontrado.'; END IF;
 who := adm_private.require_task_company(d.company_id, true);
 IF d.closed_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este pedido já foi fechado.'; END IF;
 UPDATE adm_private.doc_requests SET closed_at = now(), closed_how = CASE WHEN p_received THEN 'manual' ELSE 'cancelado' END,
  closed_by = who, next_reminder_on = NULL WHERE id = p_id RETURNING * INTO d;
 RETURN adm_private.doc_request_json(d);
END $$;

-- Dados para o pedido: contato do cliente e chave da caixa de recebimento.
CREATE FUNCTION adm_api.doc_request_context(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_task_company(p_company, false);
 RETURN jsonb_build_object('company', adm_private.company_name(p_company), 'contact', adm_private.company_contact(p_company),
  'inboxKey', (SELECT inbox_key FROM adm_private.companies WHERE id = p_company), 'me', adm_private.user_name(adm_private.actor()));
END $$;

-- Pedidos das empresas visíveis: em aberto e os fechados ou feitos desde p_from.
CREATE FUNCTION adm_api.doc_requests_list(p_company uuid, p_from date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('tarefas', false);
 RETURN coalesce((SELECT jsonb_agg(adm_private.doc_request_json(d) ORDER BY d.requested_at) FROM adm_private.doc_requests d
  WHERE (p_company IS NULL OR d.company_id = p_company) AND adm_private.tasks_sees(d.company_id)
   AND (d.closed_at IS NULL OR d.closed_at >= p_from OR d.requested_at >= p_from OR d.due_key >= p_from)), '[]'::jsonb);
END $$;

-- API: relatório ao cliente --------------------------------------------------------------------
CREATE FUNCTION adm_api.client_report_get(p_company uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r adm_private.client_reports;
BEGIN
 PERFORM adm_private.require_task_company(p_company, false);
 SELECT * INTO r FROM adm_private.client_reports WHERE company_id = p_company AND month = p_month;
 RETURN jsonb_build_object('report', CASE WHEN FOUND THEN adm_private.client_report_json(r) END,
  'company', adm_private.company_name(p_company), 'defaultRecipient', adm_private.company_contact(p_company)->>'email',
  'lead', (SELECT adm_private.user_name(user_id) FROM adm_private.company_members WHERE company_id = p_company AND lead),
  'canEdit', adm_private.has_module('tarefas', true));
END $$;

-- Grava o rascunho, ou envia (p_token preenchido). Reenviar mantém o mesmo link.
CREATE FUNCTION adm_api.client_report_save(p_company uuid, p_month date, p_revision integer, p_summary jsonb, p_highlights text,
 p_recipient text, p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.client_reports;
BEGIN
 IF p_month IS NULL OR extract(day FROM p_month) <> 1 OR p_month > date_trunc('month', adm_private.today_br())::date THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Mês inválido.';
 END IF;
 SELECT * INTO r FROM adm_private.client_reports WHERE company_id = p_company AND month = p_month FOR UPDATE;
 IF FOUND AND r.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'O relatório foi alterado por outra pessoa. Recarregue a página.';
 END IF;
 IF NOT FOUND THEN
  INSERT INTO adm_private.client_reports (company_id, month, summary, highlights, recipient, created_by, updated_by)
  VALUES (p_company, p_month, p_summary, coalesce(p_highlights, ''), coalesce(p_recipient, ''), who, who) RETURNING * INTO r;
 ELSE
  UPDATE adm_private.client_reports SET summary = p_summary, highlights = coalesce(p_highlights, ''), recipient = coalesce(p_recipient, ''),
   revision = revision + 1, updated_by = who, updated_at = now() WHERE id = r.id RETURNING * INTO r;
 END IF;
 IF p_token IS NOT NULL THEN
  UPDATE adm_private.client_reports SET status = 'enviado', public_token = coalesce(public_token, p_token), sent_at = now(), sent_by = who
   WHERE id = r.id RETURNING * INTO r;
  PERFORM adm_private.audit_log(who, 'client_report.send', 'company', p_company::text, jsonb_build_object('month', p_month, 'to', r.recipient));
 END IF;
 RETURN adm_private.client_report_json(r);
END $$;

-- Empresas do mês (ativas ou em implantação) com a situação do relatório.
CREATE FUNCTION adm_api.client_reports_month(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('tarefas', false);
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', adm_private.company_name(c.id), 'status', c.status,
   'lead', (SELECT adm_private.user_name(user_id) FROM adm_private.company_members WHERE company_id = c.id AND lead),
   'leadId', (SELECT user_id FROM adm_private.company_members WHERE company_id = c.id AND lead),
   'report', (SELECT jsonb_build_object('status', r.status, 'sentAt', r.sent_at, 'viewedAt', r.viewed_at, 'updatedAt', r.updated_at)
     FROM adm_private.client_reports r WHERE r.company_id = c.id AND r.month = p_month))
   ORDER BY lower(adm_private.company_name(c.id)))
  FROM adm_private.companies c WHERE c.deleted_at IS NULL AND c.status IN ('ativa', 'implantacao') AND adm_private.tasks_sees(c.id)), '[]'::jsonb);
END $$;

-- API: página do cliente -----------------------------------------------------------------------
CREATE FUNCTION adm_api.pub_client_report(p_token text, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r adm_private.client_reports;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO r FROM adm_private.client_reports WHERE public_token = p_token AND p_token IS NOT NULL AND status = 'enviado';
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Relatório não encontrado. Peça um novo link à Fintria.'; END IF;
 IF p_view THEN UPDATE adm_private.client_reports SET viewed_at = coalesce(viewed_at, now()), view_count = view_count + 1 WHERE id = r.id; END IF;
 RETURN jsonb_build_object('month', to_char(r.month, 'YYYY-MM'), 'company', adm_private.company_name(r.company_id), 'summary', r.summary,
  'highlights', r.highlights, 'sentAt', r.sent_at,
  'from', (SELECT jsonb_build_object('name', name, 'email', email) FROM adm_private.users WHERE id = r.sent_by));
END $$;

-- API: n8n (chamadas de "reminders") -----------------------------------------------------------
-- Lembretes devidos hoje (até p_max lembretes por pedido).
CREATE FUNCTION adm_api.int_doc_reminders(p_today date, p_max integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 RETURN coalesce((SELECT jsonb_agg(adm_private.doc_request_json(d) || jsonb_build_object('company', adm_private.company_name(d.company_id),
   'inboxKey', c.inbox_key, 'task', adm_private.routine_info(d.company_id, d.routine_id)->>'name',
   'fromName', adm_private.user_name(d.requested_by), 'fromEmail', (SELECT email FROM adm_private.users WHERE id = d.requested_by)))
  FROM adm_private.doc_requests d JOIN adm_private.companies c ON c.id = d.company_id
  WHERE d.closed_at IS NULL AND d.next_reminder_on <= p_today AND d.reminders < p_max AND c.deleted_at IS NULL), '[]'::jsonb);
END $$;

-- Lembrete enviado: conta e marca o próximo (p_next NULL = acabaram os lembretes; avisa quem pediu).
CREATE FUNCTION adm_api.int_doc_reminder_sent(p_id uuid, p_next date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE d adm_private.doc_requests; info jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 UPDATE adm_private.doc_requests SET reminders = reminders + 1, last_sent_at = now(), next_reminder_on = p_next
  WHERE id = p_id AND closed_at IS NULL RETURNING * INTO d;
 IF FOUND AND p_next IS NULL THEN
  info := adm_private.routine_info(d.company_id, d.routine_id);
  PERFORM adm_private.notify(u, 'documento.sem_resposta', jsonb_build_object('companyId', d.company_id, 'company', adm_private.company_name(d.company_id),
   'item', d.item, 'task', info->>'name', 'date', d.due_key, 'requestedAt', d.requested_at, 'reminders', d.reminders))
  FROM (SELECT DISTINCT x AS u FROM unnest(ARRAY[d.requested_by, (info->>'owner')::uuid]) x WHERE x IS NOT NULL) s;
 END IF;
END $$;

-- Início do mês: avisa uma vez cada responsável principal das empresas ativas que faltam os
-- relatórios do mês anterior. Devolve quantas pessoas foram avisadas (0 se já avisou no mês).
CREATE FUNCTION adm_api.int_client_reports_round(p_month date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE n integer := 0; x record; anterior date := (p_month - interval '1 month')::date;
BEGIN
 PERFORM adm_private.require_integration();
 INSERT INTO adm_private.client_report_rounds (month) VALUES (p_month) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR x IN SELECT m.user_id, jsonb_agg(adm_private.company_name(c.id) ORDER BY lower(adm_private.company_name(c.id))) AS empresas
  FROM adm_private.companies c JOIN adm_private.company_members m ON m.company_id = c.id AND m.lead
  WHERE c.deleted_at IS NULL AND c.status = 'ativa'
   AND NOT EXISTS (SELECT 1 FROM adm_private.client_reports r WHERE r.company_id = c.id AND r.month = anterior AND r.status = 'enviado')
  GROUP BY m.user_id LOOP
  PERFORM adm_private.notify(x.user_id, 'relatorio.mensal', jsonb_build_object('month', to_char(anterior, 'YYYY-MM'), 'companies', x.empresas,
   'count', jsonb_array_length(x.empresas)));
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION adm_api.doc_request_create(uuid, text, date, text, text, text, date), adm_api.doc_request_discard(uuid),
 adm_api.doc_request_close(uuid, boolean), adm_api.doc_requests_list(uuid, date), adm_api.doc_request_context(uuid), adm_api.client_report_get(uuid, date),
 adm_api.client_report_save(uuid, date, integer, jsonb, text, text, text), adm_api.client_reports_month(date)
 TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.pub_client_report(text, boolean), adm_api.int_doc_reminders(date, integer),
 adm_api.int_doc_reminder_sent(uuid, date), adm_api.int_client_reports_round(date)
 TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('035_documentos_e_relatorio');
NOTIFY pgrst, 'reload schema';
COMMIT;
