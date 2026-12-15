-- Registro de assinatura dos contratos (prova do aceite eletrônico).
--  • contract_events: trilha só de inclusão (envio, visualização, código pedido, código errado,
--    aceite, cópia enviada, volta para rascunho, cancelamento), com data/hora, IP e navegador.
--  • Na assinatura, as evidências (partes, hash do texto, dados do aceite e a trilha até ali)
--    ficam congeladas em contracts.evidence, com o SHA-256 delas em contracts.evidence_hash.
--  • O backend manda ao cliente, logo após o aceite, a cópia do contrato com o registro.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.contracts
 ADD COLUMN evidence jsonb CHECK (evidence IS NULL OR jsonb_typeof(evidence) = 'object'),
 ADD COLUMN evidence_hash text CHECK (evidence_hash ~ '^[0-9a-f]{64}$');

CREATE TABLE adm_private.contract_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 contract_id uuid NOT NULL REFERENCES adm_private.contracts,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 kind text NOT NULL CHECK (kind IN ('enviado', 'visualizado', 'codigo_enviado', 'codigo_incorreto', 'assinado',
  'copia_enviada', 'copia_falhou', 'rascunho', 'cancelado')),
 ip text CHECK (length(ip) <= 64),
 user_agent text CHECK (length(user_agent) <= 300),
 details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 4096),
 actor_id uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE INDEX contract_events_contract ON adm_private.contract_events (contract_id, id);
ALTER TABLE adm_private.contract_events ENABLE ROW LEVEL SECURITY;

-- Trilha só de inclusão: ninguém altera nem apaga um evento.
CREATE FUNCTION adm_private.contract_events_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'O registro de assinatura não pode ser alterado.';
END $$;
CREATE TRIGGER contract_events_frozen BEFORE UPDATE OR DELETE ON adm_private.contract_events
 FOR EACH ROW EXECUTE FUNCTION adm_private.contract_events_frozen();

CREATE FUNCTION adm_private.contract_log(p_contract uuid, p_kind text, p_ip text, p_user_agent text, p_details jsonb, p_actor uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 INSERT INTO adm_private.contract_events (contract_id, kind, ip, user_agent, details, actor_id)
 VALUES (p_contract, p_kind, left(p_ip, 64), left(p_user_agent, 300), coalesce(p_details, '{}'::jsonb), p_actor)
$$;

CREATE FUNCTION adm_private.contract_events_json(p_contract uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.at, 'ip', e.ip, 'userAgent', e.user_agent,
   'details', e.details, 'by', adm_private.user_name(e.actor_id)) ORDER BY e.id), '[]'::jsonb)
 FROM adm_private.contract_events e WHERE e.contract_id = p_contract
$$;

-- Pacote de evidências do aceite (o que o hash de evidências cobre).
CREATE FUNCTION adm_private.contract_evidence(c adm_private.contracts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('versao', 1, 'contrato', c.number,
  'contratada', (SELECT jsonb_build_object('razaoSocial', doc->>'legalName', 'cnpj', doc->>'document') FROM adm_private.contract_settings),
  'contratante', jsonb_build_object('nome', c.doc->'client'->>'legalName', 'documento', c.doc->'client'->>'document'),
  'hashDoTexto', c.body_hash, 'enviadoEm', c.sent_at, 'aceite', c.signature,
  'eventos', (SELECT coalesce(jsonb_agg(jsonb_build_object('evento', e.kind, 'em', e.at, 'ip', e.ip, 'navegador', e.user_agent, 'detalhes', e.details) ORDER BY e.id), '[]'::jsonb)
   FROM adm_private.contract_events e WHERE e.contract_id = c.id))
$$;

-- Equipe: trilha e evidências de um contrato.
CREATE FUNCTION adm_api.contract_events(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN jsonb_build_object('events', adm_private.contract_events_json(c.id), 'evidence', c.evidence, 'evidenceHash', c.evidence_hash);
END $$;

-- Backend (página do cliente e envios): registra um evento do link público.
-- Visualizações do mesmo IP em menos de 30 minutos contam uma vez só.
CREATE FUNCTION adm_api.pub_contract_log(p_token text, p_kind text, p_ip text, p_user_agent text, p_details jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_integration();
 IF p_kind NOT IN ('visualizado', 'codigo_enviado', 'copia_enviada', 'copia_falhou') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Evento inválido.';
 END IF;
 SELECT * INTO c FROM adm_private.contracts WHERE public_token = p_token AND p_token IS NOT NULL;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_kind = 'visualizado' AND EXISTS (SELECT 1 FROM adm_private.contract_events WHERE contract_id = c.id AND kind = 'visualizado'
   AND ip IS NOT DISTINCT FROM left(p_ip, 64) AND at > now() - interval '30 minutes') THEN RETURN; END IF;
 PERFORM adm_private.contract_log(c.id, p_kind, p_ip, p_user_agent, p_details, NULL);
END $$;

-- Envio e mudanças de situação (versões da migração 010, agora com a trilha).
CREATE OR REPLACE FUNCTION adm_api.contract_send(p_id uuid, p_revision integer, p_body text, p_hash text, p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts := adm_private.lock_contract(p_id, p_revision);
BEGIN
 IF c.status <> 'rascunho' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato já foi enviado.'; END IF;
 IF c.template_id IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha o modelo do contrato.'; END IF;
 UPDATE adm_private.contracts SET status = 'enviado', body = p_body, body_hash = p_hash, public_token = p_token, sent_at = now(),
  viewed_at = NULL, code_hash = NULL, code_expires = NULL, code_attempts = 0, revision = revision + 1, updated_by = who, updated_at = now()
 WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'contract.send', 'contract', c.id::text, jsonb_build_object('number', c.number, 'hash', p_hash));
 PERFORM adm_private.contract_log(c.id, 'enviado', NULL, NULL, jsonb_build_object('hashDoTexto', p_hash, 'para', c.doc->'signer'->>'email'), who);
 RETURN adm_api.contract_get(c.id);
END $$;

CREATE OR REPLACE FUNCTION adm_api.contract_status(p_id uuid, p_revision integer, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts := adm_private.lock_contract(p_id, p_revision);
BEGIN
 IF c.status IN ('assinado', 'cancelado') THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não pode mais ser alterado.'; END IF;
 IF p_status = 'rascunho' AND c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato já está em rascunho.'; END IF;
 IF p_status NOT IN ('rascunho', 'cancelado') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Situação inválida.'; END IF;
 UPDATE adm_private.contracts SET status = p_status, public_token = NULL, code_hash = NULL, code_expires = NULL,
  body = CASE WHEN p_status = 'rascunho' THEN NULL ELSE body END, body_hash = CASE WHEN p_status = 'rascunho' THEN NULL ELSE body_hash END,
  revision = revision + 1, updated_by = who, updated_at = now() WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'contract.' || p_status, 'contract', c.id::text, jsonb_build_object('number', c.number));
 PERFORM adm_private.contract_log(c.id, p_status, NULL, NULL, '{}'::jsonb, who);
 RETURN adm_api.contract_get(c.id);
END $$;

-- Página do cliente (versão da migração 010) com a trilha e o hash das evidências.
CREATE OR REPLACE FUNCTION adm_api.pub_contract(p_token text, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token);
BEGIN
 IF p_view AND c.status = 'enviado' AND c.viewed_at IS NULL THEN UPDATE adm_private.contracts SET viewed_at = now() WHERE id = c.id; END IF;
 RETURN jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status, 'body', c.body, 'hash', c.body_hash,
  'client', c.doc->'client', 'signer', c.doc->'signer', 'terms', c.doc->'terms', 'sentAt', c.sent_at, 'signedAt', c.signed_at,
  'signature', c.signature, 'companyId', c.company_id, 'codeSentAt', CASE WHEN c.code_expires > now() THEN c.code_sent_at END,
  'contractor', (SELECT doc->>'legalName' FROM adm_private.contract_settings),
  'evidenceHash', c.evidence_hash,
  'events', CASE WHEN c.status = 'assinado' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.at, 'ip', e.ip) ORDER BY e.id), '[]'::jsonb)
   FROM adm_private.contract_events e WHERE e.contract_id = c.id AND e.kind IN ('enviado', 'visualizado', 'codigo_enviado', 'codigo_incorreto', 'assinado', 'copia_enviada')) END);
END $$;

-- Aceite (versão da migração 018) com a trilha e as evidências congeladas. "Cliente desde" passa a
-- ser a data mais antiga (antes, um contrato com início anterior ao da ficha dava erro).
CREATE OR REPLACE FUNCTION adm_api.pub_contract_sign(p_token text, p_code_hash text, p_hash text, p_name text, p_cpf text,
 p_ip text, p_user_agent text, p_company jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token); e adm_private.companies; t jsonb := c.doc->'terms';
 inicio date; mes date; fim date; nova boolean := false; quem uuid; projeto boolean := adm_private.contract_billing(c) = 'projeto';
 parcelas jsonb; n integer; evid jsonb; i integer := 0; x jsonb; implantacao numeric := coalesce((t->>'setupFee')::numeric, 0);
BEGIN
 IF c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não está aguardando aceite.'; END IF;
 IF p_hash IS DISTINCT FROM c.body_hash THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato mudou desde que a página foi aberta. Recarregue e leia de novo.'; END IF;
 IF c.code_hash IS NULL OR c.code_expires < now() THEN
  RETURN jsonb_build_object('ok', false, 'error', 'O código venceu. Peça um novo.');
 END IF;
 IF c.code_attempts >= 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'Muitas tentativas. Peça um novo código.'); END IF;
 IF p_code_hash IS DISTINCT FROM c.code_hash THEN
  UPDATE adm_private.contracts SET code_attempts = code_attempts + 1 WHERE id = c.id;
  PERFORM adm_private.contract_log(c.id, 'codigo_incorreto', p_ip, p_user_agent, jsonb_build_object('nome', p_name), NULL);
  RETURN jsonb_build_object('ok', false, 'error', 'Código incorreto.', 'left', 4 - c.code_attempts);
 END IF;

 inicio := (t->>'startDate')::date;
 mes := date_trunc('month', inicio)::date;
 fim := adm_private.contract_end_date(c);
 quem := c.created_by;
 -- Empresa: a ligada ao contrato, a do mesmo CNPJ/CPF ou uma nova.
 IF c.company_id IS NOT NULL THEN SELECT * INTO e FROM adm_private.companies WHERE id = c.company_id AND deleted_at IS NULL; END IF;
 IF e.id IS NULL AND nullif(p_company->>'document', '') IS NOT NULL THEN
  SELECT * INTO e FROM adm_private.companies WHERE document = p_company->>'document' AND deleted_at IS NULL AND kind <> 'estrangeira';
 END IF;
 IF e.id IS NULL THEN
  e := adm_private.company_write(NULL, CASE WHEN projeto THEN p_company || jsonb_build_object('fees', '[]'::jsonb) ELSE p_company END, quem);
  nova := true;
  PERFORM adm_private.audit_log(NULL, 'company.create', 'company', e.id::text, jsonb_build_object('contract', c.number));
 ELSIF projeto THEN
  UPDATE adm_private.companies SET status = 'ativa', client_since = least(client_since, inicio),
   revision = revision + 1, updated_at = now(), updated_by = quem
  WHERE id = e.id RETURNING * INTO e;
  PERFORM adm_private.audit_log(NULL, 'company.contract', 'company', e.id::text, jsonb_build_object('contract', c.number));
 ELSE
  UPDATE adm_private.companies SET status = 'ativa', client_since = least(client_since, inicio),
   contract_end = coalesce(fim, contract_end),
   pricing_table_id = coalesce((t->>'tableId')::uuid, pricing_table_id),
   pricing_plan_id = CASE WHEN t->>'tableId' IS NOT NULL THEN nullif(t->>'planId', '') ELSE pricing_plan_id END,
   revision = revision + 1, updated_at = now(), updated_by = quem
  WHERE id = e.id RETURNING * INTO e;
  INSERT INTO adm_private.company_fees (company_id, starts_on, amount, note)
  VALUES (e.id, mes, (t->>'monthly')::numeric, 'Contrato nº ' || c.number)
  ON CONFLICT (company_id, starts_on) DO UPDATE SET amount = excluded.amount, note = excluded.note;
  PERFORM adm_private.audit_log(NULL, 'company.contract', 'company', e.id::text, jsonb_build_object('contract', c.number));
 END IF;

 -- Receitas avulsas (Rentabilidade): parcelas do projeto e implantação.
 IF projeto THEN
  parcelas := CASE WHEN jsonb_typeof(t->'installments') = 'array' AND jsonb_array_length(t->'installments') > 0 THEN t->'installments'
   ELSE jsonb_build_array(jsonb_build_object('dueDate', inicio, 'amount', t->'monthly')) END;
  n := jsonb_array_length(parcelas);
  FOR x IN SELECT value FROM jsonb_array_elements(parcelas) LOOP
   i := i + 1;
   INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
   VALUES (e.id, date_trunc('month', (x->>'dueDate')::date)::date,
    left('Contrato nº ' || c.number || ' — ' || CASE WHEN n = 1 THEN 'projeto' ELSE 'parcela ' || i || '/' || n END
     || ' (vence ' || to_char((x->>'dueDate')::date, 'DD/MM/YYYY') || ')', 160),
    (x->>'amount')::numeric, quem);
  END LOOP;
 END IF;
 IF implantacao > 0 THEN
  INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
  VALUES (e.id, mes, 'Contrato nº ' || c.number || ' — implantação', implantacao, quem);
 END IF;

 UPDATE adm_private.contracts SET status = 'assinado', company_id = e.id, created_company = nova, signed_at = now(),
  code_hash = NULL, code_expires = NULL,
  signature = jsonb_build_object('name', p_name, 'cpf', p_cpf, 'email', c.doc->'signer'->>'email', 'ip', p_ip, 'userAgent', p_user_agent,
   'hash', c.body_hash, 'codeSentAt', c.code_sent_at, 'at', now()),
  revision = revision + 1, updated_at = now()
 WHERE id = c.id RETURNING * INTO c;
 PERFORM adm_private.audit_log(NULL, 'contract.sign', 'contract', c.id::text, jsonb_build_object('number', c.number, 'ip', p_ip, 'hash', c.body_hash));
 -- Registro de evidências: o aceite e tudo o que veio antes, congelados com o próprio hash.
 PERFORM adm_private.contract_log(c.id, 'assinado', p_ip, p_user_agent, jsonb_build_object('nome', p_name, 'cpf', p_cpf, 'email', c.doc->'signer'->>'email'), NULL);
 evid := adm_private.contract_evidence(c);
 UPDATE adm_private.contracts SET evidence = evid, evidence_hash = encode(sha256(convert_to(evid::text, 'UTF8')), 'hex') WHERE id = c.id RETURNING * INTO c;
 IF c.created_by IS NOT NULL THEN
  PERFORM adm_private.notify(c.created_by, 'contrato.assinado', jsonb_build_object('contractId', c.id, 'number', c.number,
   'companyId', e.id, 'company', adm_private.company_name(e.id), 'monthly', t->'monthly', 'startDate', t->>'startDate',
   'billing', CASE WHEN projeto THEN 'projeto' ELSE 'mensal' END, 'endDate', fim,
   'name', p_name, 'newCompany', nova));
 END IF;
 RETURN jsonb_build_object('ok', true, 'signedAt', c.signed_at, 'evidenceHash', c.evidence_hash);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.contract_events(uuid) TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.pub_contract_log(text, text, text, text, jsonb) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('019_registro_assinatura');
NOTIFY pgrst, 'reload schema';
COMMIT;
