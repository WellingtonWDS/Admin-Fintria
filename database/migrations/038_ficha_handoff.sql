-- Fase 19 — Ficha de handoff Comercial → Operações e pasta do cliente no Drive.
--  • company_handoffs: a ficha (uma por empresa), em rascunho ou enviada. Os campos são validados
--    no servidor (assets/js/shared/handoff.js).
--  • Ao enviar pela primeira vez: os contatos do decisor e do financeiro entram na ficha da
--    empresa (assim a caixa de recebimento reconhece os e-mails deles), regime e segmento vazios
--    são preenchidos, o check-in D+7 entra na Agenda do responsável principal e a equipe da
--    empresa recebe o aviso "handoff.enviada".
--  • Pasta no Drive: o fluxo 7 do n8n pede as empresas com ficha enviada e sem pasta
--    (int_drive_jobs), cria a pasta com as subpastas e devolve os ids (int_drive_done). O link
--    da pasta vai para a empresa; a subpasta "10 - Recebidos por e-mail" recebe os anexos que
--    chegam pela caixa (int_inbox_lookup passa a devolver inboxFolder).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.company_handoffs (
 company_id uuid PRIMARY KEY REFERENCES adm_private.companies ON DELETE CASCADE,
 doc jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 65536),
 status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'enviada')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 submitted_at timestamptz,
 submitted_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 welcome_at timestamptz,
 checkin_event uuid REFERENCES adm_private.events ON DELETE SET NULL,
 drive_inbox text CHECK (drive_inbox ~ '^[A-Za-z0-9_-]{10,200}$'),
 drive_at timestamptz,
 drive_tries integer NOT NULL DEFAULT 0
);
ALTER TABLE adm_private.company_handoffs ENABLE ROW LEVEL SECURITY;

ALTER TABLE adm_private.outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE adm_private.outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta',
 'comunicacao.recebida', 'proposta.aceita', 'proposta.recusada', 'contrato.assinado', 'implantacao.pendente', 'checklist.atribuido',
 'crm.atividade', 'crm.lead', 'documento.recebido', 'documento.sem_resposta', 'relatorio.mensal', 'handoff.enviada'));

CREATE FUNCTION adm_private.handoff_json(h adm_private.company_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN h.company_id IS NULL THEN NULL ELSE jsonb_build_object('doc', h.doc, 'status', h.status, 'revision', h.revision,
  'updatedAt', h.updated_at, 'updatedBy', adm_private.user_name(h.updated_by),
  'submittedAt', h.submitted_at, 'submittedBy', adm_private.user_name(h.submitted_by), 'welcomeAt', h.welcome_at,
  'checkin', (SELECT jsonb_build_object('id', e.id, 'startsAt', e.starts_at) FROM adm_private.events e WHERE e.id = h.checkin_event AND e.deleted_at IS NULL),
  'driveAt', h.drive_at) END
$$;

-- Telefone só com dígitos (10 a 13, como na ficha da empresa); fora disso, vazio.
CREATE FUNCTION adm_private.handoff_phone(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE WHEN length(d) BETWEEN 10 AND 13 THEN d ELSE '' END FROM (SELECT regexp_replace(coalesce(p, ''), '\D', '', 'g') AS d) x
$$;

-- Ficha da empresa, valores sugeridos (contrato assinado, contato principal, plano) e a equipe.
CREATE FUNCTION adm_api.handoff_get(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, false); c adm_private.companies; k adm_private.contracts;
 h adm_private.company_handoffs; ct jsonb;
BEGIN
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 SELECT * INTO k FROM adm_private.contracts WHERE company_id = p_company AND status = 'assinado' ORDER BY signed_at DESC NULLS LAST LIMIT 1;
 SELECT * INTO h FROM adm_private.company_handoffs WHERE company_id = p_company;
 SELECT x INTO ct FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END) x
 ORDER BY coalesce((x->>'main')::boolean, false) DESC LIMIT 1;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('tarefas', true),
  'handoff', adm_private.handoff_json(h),
  'company', jsonb_build_object('name', adm_private.company_name(c.id), 'legalName', c.legal_name, 'document', c.document,
    'driveUrl', c.drive_url, 'inboxKey', c.inbox_key),
  'signedAt', (k.signed_at AT TIME ZONE 'America/Sao_Paulo')::date,
  'defaults', jsonb_strip_nulls(jsonb_build_object(
    'clienteNome', nullif(k.doc->'signer'->>'name', ''),
    'dataContrato', (k.signed_at AT TIME ZONE 'America/Sao_Paulo')::date,
    'vendedorId', k.created_by,
    'decisorNome', nullif(ct->>'name', ''), 'decisorEmail', nullif(ct->>'email', ''), 'decisorCargo', nullif(ct->>'role', ''),
    'decisorTelefone', nullif(ct->>'phone', ''),
    'regime', CASE WHEN c.tax_regime IN ('simples', 'presumido', 'real') THEN c.tax_regime END,
    'pacote', coalesce(nullif(k.doc->'terms'->>'planName', ''),
      (SELECT p->>'nome' FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id)),
    'valorMensal', coalesce((k.doc->'terms'->>'monthly')::numeric,
      (SELECT f.amount FROM adm_private.company_fees f WHERE f.company_id = c.id ORDER BY f.starts_on DESC LIMIT 1)))),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name)) FROM adm_private.users u WHERE u.active), '[]'::jsonb));
END $$;

-- Grava (e envia) a ficha. p_doc já validado pelo servidor. Devolve a ficha e se foi o primeiro envio.
CREATE FUNCTION adm_api.handoff_save(p_company uuid, p_revision integer, p_doc jsonb, p_submit boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); h adm_private.company_handoffs; primeiro boolean := false;
 c adm_private.companies; contatos jsonb; x jsonb; lider uuid; dia date; e adm_private.events; nome text := adm_private.company_name(p_company);
 seg text;
BEGIN
 IF jsonb_typeof(p_doc) IS DISTINCT FROM 'object' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados da ficha inválidos.'; END IF;
 IF p_doc->>'vendedorId' ~ '^[0-9a-f-]{36}$' AND NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = (p_doc->>'vendedorId')::uuid) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Vendedor não encontrado.';
 END IF;
 SELECT * INTO h FROM adm_private.company_handoffs WHERE company_id = p_company FOR UPDATE;
 IF h.company_id IS NULL THEN
  IF p_revision IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ficha foi apagada. Recarregue a página.'; END IF;
  INSERT INTO adm_private.company_handoffs (company_id, doc, updated_by) VALUES (p_company, p_doc, who) RETURNING * INTO h;
 ELSE
  IF h.revision IS DISTINCT FROM p_revision THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ficha foi alterada por outra pessoa. Recarregue a página e confira.';
  END IF;
  UPDATE adm_private.company_handoffs SET doc = p_doc, revision = revision + 1, updated_at = now(), updated_by = who
  WHERE company_id = p_company RETURNING * INTO h;
 END IF;

 IF coalesce(p_submit, false) AND h.status = 'rascunho' THEN
  primeiro := true;
  -- Contatos do decisor e do financeiro na ficha da empresa (se o e-mail ainda não está lá).
  SELECT * INTO c FROM adm_private.companies WHERE id = p_company FOR UPDATE;
  contatos := CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END;
  FOR x IN SELECT * FROM jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('name', left(coalesce(nullif(p_doc->>'decisorNome', ''), p_doc->>'decisorEmail'), 160), 'role', left(coalesce(p_doc->>'decisorCargo', ''), 80),
     'email', p_doc->>'decisorEmail', 'phone', adm_private.handoff_phone(p_doc->>'decisorTelefone'), 'notes', '',
     'main', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(contatos) y WHERE (y->>'main')::boolean)),
    jsonb_build_object('name', left(coalesce(nullif(p_doc->>'financeiroNome', ''), p_doc->>'financeiroEmail'), 160), 'role', 'Responsável financeiro',
     'email', p_doc->>'financeiroEmail', 'phone', '', 'notes', '', 'main', false))) LOOP
   IF coalesce(x->>'email', '') <> '' AND jsonb_array_length(contatos) < 30
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(contatos) y WHERE lower(y->>'email') = lower(x->>'email')) THEN
    contatos := contatos || jsonb_build_array(x);
   END IF;
  END LOOP;
  seg := CASE p_doc->>'segmento' WHEN 'comercio' THEN 'Comércio' WHEN 'servico' THEN 'Serviço' WHEN 'industria' THEN 'Indústria'
   WHEN 'terceiro' THEN 'Terceiro setor' ELSE '' END;
  UPDATE adm_private.companies SET details = jsonb_set(details, '{contacts}', contatos),
   tax_regime = coalesce(tax_regime, nullif(p_doc->>'regime', '')), segment = CASE WHEN segment = '' THEN seg ELSE segment END,
   revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = p_company;

  -- Check-in D+7 (próximo dia útil da semana) na Agenda do responsável principal.
  lider := (SELECT user_id FROM adm_private.company_members WHERE company_id = p_company AND lead);
  dia := adm_private.today_br() + 7;
  dia := dia + CASE extract(isodow FROM dia) WHEN 6 THEN 2 WHEN 7 THEN 1 ELSE 0 END;
  INSERT INTO adm_private.events (company_id, title, description, starts_at, ends_at, owner_id, participants, updated_by)
  VALUES (p_company, left('Check-in D+7 — ' || nome, 160),
   left(concat_ws(E'\n', 'Primeiro check-in com o cliente depois do kickoff (ficha de handoff).',
    'Contato: ' || concat_ws(' · ', nullif(p_doc->>'decisorNome', ''), nullif(p_doc->>'decisorEmail', ''), nullif(p_doc->>'decisorTelefone', ''))), 5000),
   (dia + time '10:00') AT TIME ZONE 'America/Sao_Paulo', (dia + time '10:30') AT TIME ZONE 'America/Sao_Paulo',
   coalesce(lider, who), CASE WHEN lider IS NOT NULL AND lider <> who THEN ARRAY[who] ELSE '{}' END, who)
  RETURNING * INTO e;
  PERFORM adm_private.event_sync_plan(e);

  UPDATE adm_private.company_handoffs SET status = 'enviada', submitted_at = now(), submitted_by = who, checkin_event = e.id
  WHERE company_id = p_company RETURNING * INTO h;

  -- Aviso à equipe da empresa (o próprio autor não recebe).
  FOR x IN SELECT to_jsonb(m.user_id) FROM adm_private.company_members m WHERE m.company_id = p_company LOOP
   PERFORM adm_private.notify((x #>> '{}')::uuid, 'handoff.enviada', jsonb_build_object('companyId', p_company, 'company', nome,
    'by', adm_private.user_name(who), 'seller', adm_private.user_name(nullif(p_doc->>'vendedorId', '')::uuid),
    'doc', p_doc, 'checkin', dia));
  END LOOP;
  PERFORM adm_private.audit_log(who, 'handoff.submit', 'company', p_company::text, jsonb_build_object('checkin', dia));
 ELSE
  PERFORM adm_private.audit_log(who, 'handoff.save', 'company', p_company::text, '{}'::jsonb);
 END IF;
 RETURN jsonb_build_object('handoff', adm_private.handoff_json(h), 'first', primeiro, 'inboxKey', (SELECT inbox_key FROM adm_private.companies WHERE id = p_company));
END $$;

-- E-mail de boas-vindas enviado (o servidor chama depois que o n8n confirma).
CREATE FUNCTION adm_api.handoff_welcome_sent(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); h adm_private.company_handoffs;
BEGIN
 UPDATE adm_private.company_handoffs SET welcome_at = now() WHERE company_id = p_company AND status = 'enviada' RETURNING * INTO h;
 IF h.company_id IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Envie a ficha antes das boas-vindas.'; END IF;
 PERFORM adm_private.audit_log(who, 'handoff.welcome', 'company', p_company::text, '{}'::jsonb);
 RETURN adm_private.handoff_json(h);
END $$;

-- n8n: empresas com ficha enviada e sem pasta no Drive (até 10; cada uma até 5 tentativas).
CREATE FUNCTION adm_api.int_drive_jobs() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 WITH alvo AS (
  SELECT h.company_id FROM adm_private.company_handoffs h JOIN adm_private.companies c ON c.id = h.company_id AND c.deleted_at IS NULL
  WHERE h.status = 'enviada' AND h.drive_at IS NULL AND h.drive_tries < 5 AND c.drive_url = ''
  ORDER BY h.submitted_at LIMIT 10 FOR UPDATE OF h SKIP LOCKED),
 marcadas AS (UPDATE adm_private.company_handoffs h SET drive_tries = h.drive_tries + 1 FROM alvo WHERE h.company_id = alvo.company_id RETURNING h.*)
 SELECT coalesce(jsonb_agg(jsonb_build_object('companyId', m.company_id,
   'folderName', left(CASE WHEN m.doc->>'porte' = 'mei' THEN 'M' ELSE CASE m.doc->>'segmento' WHEN 'comercio' THEN 'C' WHEN 'servico' THEN 'S'
     WHEN 'industria' THEN 'I' WHEN 'terceiro' THEN 'T' ELSE 'X' END END || ' - ' || c.legal_name, 200))), '[]'::jsonb)
 INTO r FROM marcadas m JOIN adm_private.companies c ON c.id = m.company_id;
 RETURN r;
END $$;

-- n8n: pasta criada. p_root = pasta do cliente; p_inbox = subpasta dos anexos recebidos por e-mail.
CREATE FUNCTION adm_api.int_drive_done(p_company uuid, p_root text, p_inbox text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 IF p_root !~ '^[A-Za-z0-9_-]{10,200}$' OR (p_inbox IS NOT NULL AND p_inbox !~ '^[A-Za-z0-9_-]{10,200}$') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Pasta do Drive inválida.';
 END IF;
 UPDATE adm_private.company_handoffs SET drive_inbox = p_inbox, drive_at = now() WHERE company_id = p_company;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Ficha não encontrada.'; END IF;
 UPDATE adm_private.companies SET drive_url = 'https://drive.google.com/drive/folders/' || p_root, revision = revision + 1, updated_at = now()
 WHERE id = p_company AND drive_url = '';
 PERFORM adm_private.audit_log(NULL, 'handoff.drive', 'company', p_company::text, jsonb_build_object('root', p_root));
 RETURN jsonb_build_object('ok', true);
END $$;

-- Caixa de recebimento: devolve também a subpasta dos anexos (inboxFolder).
CREATE OR REPLACE FUNCTION adm_api.int_inbox_lookup(p_key text, p_from text, p_in_inbox boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb; c adm_private.companies;
BEGIN
 PERFORM adm_private.require_integration();
 r := adm_private.inbox_route(p_key, p_from, p_in_inbox);
 IF NOT (r->>'accept')::boolean THEN
  RETURN jsonb_build_object('found', false, 'companyId', NULL, 'company', NULL, 'driveUrl', '', 'inboxFolder', '', 'blocked', true, 'ignored', r->>'reason', 'how', '');
 END IF;
 SELECT * INTO c FROM adm_private.companies WHERE id = (r->>'companyId')::uuid;
 RETURN jsonb_build_object('found', c.id IS NOT NULL, 'companyId', c.id, 'company', coalesce(nullif(c.trade_name, ''), c.legal_name),
  'driveUrl', coalesce(c.drive_url, ''), 'inboxFolder', coalesce((SELECT drive_inbox FROM adm_private.company_handoffs WHERE company_id = c.id), ''),
  'blocked', adm_private.sender_blocked(c.id, p_from), 'how', r->>'how', 'ambiguous', (r->>'ambiguous')::boolean);
END $$;

REVOKE ALL ON FUNCTION adm_api.handoff_get(uuid), adm_api.handoff_save(uuid, integer, jsonb, boolean), adm_api.handoff_welcome_sent(uuid),
 adm_api.int_drive_jobs(), adm_api.int_drive_done(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.handoff_get(uuid), adm_api.handoff_save(uuid, integer, jsonb, boolean), adm_api.handoff_welcome_sent(uuid)
 TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.int_drive_jobs(), adm_api.int_drive_done(uuid, text, text) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('038_ficha_handoff');
NOTIFY pgrst, 'reload schema';
COMMIT;
