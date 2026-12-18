-- Limite do formulário de contato (proteção contra envio em massa por robôs):
-- - o mesmo e-mail ou telefone cria no máximo 3 leads em 24 horas (depois devolve o último);
-- - acima de 20 leads do formulário na última hora, o lead é gravado sem avisar a equipe
--   (o funil mostra; os e-mails param para não encher as caixas nem marcar o envio como spam).
-- Conta também os leads apagados, para quem apaga o spam não reabrir o limite.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Leads do formulário são os sem autor (criados pela conta de integração).
CREATE INDEX leads_form_recent ON adm_private.leads (created_at) WHERE created_by IS NULL;

CREATE OR REPLACE FUNCTION adm_api.int_lead_create(p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE l adm_private.leads; v_email text := coalesce(p_doc->>'email', ''); v_fone text := coalesce(p_doc->>'phone', '');
 na_hora integer; avisar boolean;
BEGIN
 PERFORM adm_private.require_integration();
 -- Um envio por vez: as contagens abaixo não podem ser furadas por envios simultâneos.
 PERFORM pg_advisory_xact_lock(hashtext('adm_api.int_lead_create'));
 -- Mesmo e-mail em até 1 hora (formulário enviado duas vezes, reenvio do n8n): o mesmo lead.
 SELECT * INTO l FROM adm_private.leads WHERE deleted_at IS NULL AND v_email <> '' AND leads.email = v_email
  AND created_at > now() - interval '1 hour' ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id', l.id, 'number', l.number, 'duplicate', true); END IF;
 -- Mesmo e-mail ou telefone: no máximo 3 leads do formulário em 24 horas.
 SELECT * INTO l FROM adm_private.leads WHERE created_by IS NULL AND created_at > now() - interval '24 hours'
  AND ((v_email <> '' AND leads.email = v_email) OR (v_fone <> '' AND leads.phone = v_fone))
  ORDER BY created_at DESC LIMIT 1 OFFSET 2;
 IF FOUND THEN
  SELECT * INTO l FROM adm_private.leads WHERE created_by IS NULL AND created_at > now() - interval '24 hours'
   AND ((v_email <> '' AND leads.email = v_email) OR (v_fone <> '' AND leads.phone = v_fone))
  ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('id', l.id, 'number', l.number, 'duplicate', true, 'limited', true);
 END IF;
 SELECT count(*) INTO na_hora FROM adm_private.leads WHERE created_by IS NULL AND created_at > now() - interval '1 hour';
 avisar := na_hora < 20;
 INSERT INTO adm_private.leads (name, contact_name, email, phone, source, segment, revenue, notes)
 VALUES (p_doc->>'name', p_doc->>'contactName', p_doc->>'email', p_doc->>'phone', p_doc->>'source', p_doc->>'segment',
  (p_doc->>'revenue')::numeric, p_doc->>'notes')
 RETURNING * INTO l;
 PERFORM adm_private.lead_log(l.id, 'criado', 'Pelo formulário de contato.' ||
  CASE WHEN avisar THEN '' ELSE ' Sem aviso à equipe: mais de 20 envios na última hora.' END, NULL, 'novo');
 PERFORM adm_private.audit_log(NULL, 'lead.create', 'lead', l.id::text, jsonb_build_object('number', l.number, 'source', l.source, 'notified', avisar));
 IF avisar THEN
  -- Avisa quem pode editar o CRM (administradores e quem tem escrita no módulo).
  PERFORM adm_private.notify(u.id, 'crm.lead', jsonb_build_object('leadId', l.id, 'lead', l.name, 'contactName', l.contact_name,
   'email', l.email, 'phone', l.phone, 'notes', l.notes))
  FROM adm_private.users u WHERE u.active AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.user_modules m
   WHERE m.user_id = u.id AND m.module_key = 'crm' AND m.access = 'write'));
 END IF;
 RETURN jsonb_build_object('id', l.id, 'number', l.number, 'duplicate', false, 'notified', avisar);
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('032_limite_formulario');
NOTIFY pgrst, 'reload schema';
COMMIT;
