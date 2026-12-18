-- Ajustes da auditoria da Fase 16.
--  1. E-mail com anexo da empresa não fecha mais o pedido de documento: marca "chegou anexo,
--     conferir" (o anexo pode ser outro arquivo, como o logotipo da assinatura). Os lembretes
--     continuam até a equipe marcar "Já recebi" (que, com anexo, conta como recebido por e-mail
--     na data em que o anexo chegou) ou cancelar.
--  2. Relatório ao cliente: o link (token) é gravado antes de o e-mail sair; o envio é confirmado
--     depois (client_report_mark_sent). O link abre mesmo que a confirmação falhe.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.doc_requests ADD COLUMN attachment_at timestamptz;

CREATE OR REPLACE FUNCTION adm_private.doc_request_json(d adm_private.doc_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', d.id, 'c', d.company_id, 'r', d.routine_id, 'k', d.due_key, 'item', d.item, 'message', d.message,
  'recipient', d.recipient, 'requestedAt', d.requested_at, 'by', adm_private.user_name(d.requested_by), 'reminders', d.reminders,
  'lastSentAt', d.last_sent_at, 'nextReminder', d.next_reminder_on, 'closedAt', d.closed_at, 'closedHow', d.closed_how,
  'closedBy', adm_private.user_name(d.closed_by), 'attachmentAt', d.attachment_at,
  'email', (SELECT jsonb_build_object('id', m.id, 'from', m.from_email, 'subject', m.subject, 'attachments', jsonb_array_length(m.attachments))
   FROM adm_private.communications m WHERE m.id = d.communication_id))
$$;

-- E-mail com anexo da empresa: liga o e-mail aos pedidos em aberto feitos antes dele (sem fechar)
-- e avisa quem pediu e o responsável da tarefa para conferir.
CREATE OR REPLACE FUNCTION adm_private.doc_requests_received() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE d adm_private.doc_requests; info jsonb;
BEGIN
 IF NEW.company_id IS NULL OR jsonb_array_length(NEW.attachments) = 0 THEN RETURN NULL; END IF;
 IF TG_OP = 'UPDATE' AND OLD.company_id IS NOT DISTINCT FROM NEW.company_id THEN RETURN NULL; END IF;
 FOR d IN UPDATE adm_private.doc_requests SET communication_id = NEW.id, attachment_at = NEW.received_at
   WHERE company_id = NEW.company_id AND closed_at IS NULL AND requested_at <= NEW.received_at RETURNING * LOOP
  info := adm_private.routine_info(d.company_id, d.routine_id);
  PERFORM adm_private.notify(u, 'documento.recebido', jsonb_build_object('companyId', d.company_id, 'company', adm_private.company_name(d.company_id),
   'item', d.item, 'task', info->>'name', 'date', d.due_key, 'from', NEW.from_email, 'subject', NEW.subject,
   'attachments', jsonb_array_length(NEW.attachments), 'receivedAt', NEW.received_at))
  FROM (SELECT DISTINCT x AS u FROM unnest(ARRAY[d.requested_by, (info->>'owner')::uuid]) x WHERE x IS NOT NULL) s;
 END LOOP;
 RETURN NULL;
END $$;

-- "Já recebi" depois de chegar anexo: recebido por e-mail (vale a data do anexo).
CREATE OR REPLACE FUNCTION adm_api.doc_request_close(p_id uuid, p_received boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; d adm_private.doc_requests;
BEGIN
 SELECT * INTO d FROM adm_private.doc_requests WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pedido não encontrado.'; END IF;
 who := adm_private.require_task_company(d.company_id, true);
 IF d.closed_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este pedido já foi fechado.'; END IF;
 UPDATE adm_private.doc_requests SET closed_at = now(), closed_by = who, next_reminder_on = NULL,
  closed_how = CASE WHEN NOT p_received THEN 'cancelado' WHEN attachment_at IS NOT NULL THEN 'email' ELSE 'manual' END
  WHERE id = p_id RETURNING * INTO d;
 RETURN adm_private.doc_request_json(d);
END $$;

-- Relatório: o token pode existir no rascunho (gravado antes do e-mail sair).
ALTER TABLE adm_private.client_reports DROP CONSTRAINT client_reports_check;
ALTER TABLE adm_private.client_reports ADD CONSTRAINT client_reports_check
 CHECK (status <> 'enviado' OR (public_token IS NOT NULL AND sent_at IS NOT NULL));

-- Grava o rascunho; p_token preenchido guarda o link (o mesmo, se já existir) sem marcar como enviado.
CREATE OR REPLACE FUNCTION adm_api.client_report_save(p_company uuid, p_month date, p_revision integer, p_summary jsonb, p_highlights text,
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
  INSERT INTO adm_private.client_reports (company_id, month, summary, highlights, recipient, created_by, updated_by, public_token)
  VALUES (p_company, p_month, p_summary, coalesce(p_highlights, ''), coalesce(p_recipient, ''), who, who, p_token) RETURNING * INTO r;
 ELSE
  UPDATE adm_private.client_reports SET summary = p_summary, highlights = coalesce(p_highlights, ''), recipient = coalesce(p_recipient, ''),
   public_token = coalesce(public_token, p_token), revision = revision + 1, updated_by = who, updated_at = now() WHERE id = r.id RETURNING * INTO r;
 END IF;
 RETURN adm_private.client_report_json(r);
END $$;

-- O e-mail com o link saiu: marca como enviado.
CREATE FUNCTION adm_api.client_report_mark_sent(p_company uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); r adm_private.client_reports;
BEGIN
 UPDATE adm_private.client_reports SET status = 'enviado', sent_at = now(), sent_by = who
  WHERE company_id = p_company AND month = p_month AND public_token IS NOT NULL RETURNING * INTO r;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Relatório não encontrado. Recarregue a página.'; END IF;
 PERFORM adm_private.audit_log(who, 'client_report.send', 'company', p_company::text, jsonb_build_object('month', p_month, 'to', r.recipient));
 RETURN adm_private.client_report_json(r);
END $$;

-- Página do cliente: vale o token (só sai no e-mail de envio), mesmo antes da confirmação.
CREATE OR REPLACE FUNCTION adm_api.pub_client_report(p_token text, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r adm_private.client_reports;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO r FROM adm_private.client_reports WHERE public_token = p_token AND p_token IS NOT NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Relatório não encontrado. Peça um novo link à Fintria.'; END IF;
 IF p_view THEN UPDATE adm_private.client_reports SET viewed_at = coalesce(viewed_at, now()), view_count = view_count + 1 WHERE id = r.id; END IF;
 RETURN jsonb_build_object('month', to_char(r.month, 'YYYY-MM'), 'company', adm_private.company_name(r.company_id), 'summary', r.summary,
  'highlights', r.highlights, 'sentAt', r.sent_at,
  'from', (SELECT jsonb_build_object('name', name, 'email', email) FROM adm_private.users WHERE id = coalesce(r.sent_by, r.updated_by)));
END $$;

GRANT EXECUTE ON FUNCTION adm_api.client_report_mark_sent(uuid, date) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('036_ajustes_auditoria_f16');
NOTIFY pgrst, 'reload schema';
COMMIT;
