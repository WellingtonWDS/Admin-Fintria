-- Caixa de recebimento pelo remetente: a caixa lida pelo n8n pode ser uma caixa geral (que recebe
-- cópia de todas as outras). A empresa é identificada:
--  1. pela chave do endereço (docs+chave@…), como antes;
--  2. senão, pelo e-mail do remetente: e-mail de um contato ou do contador cadastrado na empresa;
--  3. senão, pelo domínio de um contato (ex.: @padaria.com.br), exceto domínios de e-mail gratuito
--     (gmail, hotmail…) e o domínio da própria equipe.
-- Remetente de mais de uma empresa: entra sem empresa, para um gestor escolher.
-- E-mail que não é de cliente e não foi enviado para a caixa (INBOX_ADDRESS): é ignorado.
-- Só funções: nenhuma tabela muda.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE FUNCTION adm_private.free_email_domain(p_domain text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT lower(p_domain) = ANY (ARRAY['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.br', 'outlook.com', 'outlook.com.br',
  'live.com', 'live.com.br', 'msn.com', 'yahoo.com', 'yahoo.com.br', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com', 'r7.com', 'oi.com.br', 'zipmail.com.br',
  'protonmail.com', 'proton.me', 'zoho.com', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com'])
$$;

-- E-mails cadastrados da empresa: contatos e contador (em minúsculas).
CREATE FUNCTION adm_private.company_emails(c adm_private.companies) RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = pg_catalog, adm_private AS $$
 SELECT DISTINCT lower(btrim(x.e)) FROM (
  SELECT ct->>'email' AS e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END) ct
  UNION ALL SELECT c.details->'accountant'->>'email'
 ) x WHERE x.e ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
$$;

-- Decide o que fazer com um e-mail: empresa, se entra e por quê.
CREATE FUNCTION adm_private.inbox_route(p_key text, p_from text, p_in_inbox boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE
 de text := lower(btrim(coalesce(p_from, '')));
 dominio text := split_part(lower(btrim(coalesce(p_from, ''))), '@', 2);
 empresa uuid;
 achadas uuid[];
 como text := '';
BEGIN
 IF coalesce(p_key, '') <> '' THEN
  SELECT id INTO empresa FROM adm_private.companies WHERE inbox_key = lower(p_key) AND deleted_at IS NULL;
  IF FOUND THEN como := 'endereco'; END IF;
 END IF;
 -- Remetente da equipe só entra quando mandou para a caixa (ex.: encaminhou para docs+chave@).
 IF empresa IS NULL AND NOT coalesce(p_in_inbox, false) AND EXISTS (SELECT 1 FROM adm_private.users WHERE email = de) THEN
  RETURN jsonb_build_object('accept', false, 'companyId', NULL, 'how', '', 'reason', 'Remetente da equipe.');
 END IF;
 IF empresa IS NULL AND de LIKE '%_@_%' THEN
  SELECT array_agg(c.id) INTO achadas FROM adm_private.companies c
   WHERE c.deleted_at IS NULL AND de IN (SELECT adm_private.company_emails(c));
  IF coalesce(cardinality(achadas), 0) = 0 AND NOT adm_private.free_email_domain(dominio)
   AND NOT EXISTS (SELECT 1 FROM adm_private.users WHERE split_part(email, '@', 2) = dominio) THEN
   SELECT array_agg(c.id) INTO achadas FROM adm_private.companies c
    WHERE c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM adm_private.company_emails(c) e WHERE split_part(e, '@', 2) = dominio);
   IF cardinality(achadas) > 0 THEN como := 'dominio'; END IF;
  ELSIF cardinality(achadas) > 0 THEN
   como := 'remetente';
  END IF;
  IF cardinality(achadas) = 1 THEN empresa := achadas[1]; END IF;
 END IF;
 IF empresa IS NULL AND como = '' AND NOT coalesce(p_in_inbox, false) THEN
  RETURN jsonb_build_object('accept', false, 'companyId', NULL, 'how', '', 'reason', 'Remetente não é de nenhum cliente e o e-mail não foi enviado para a caixa de recebimento.');
 END IF;
 RETURN jsonb_build_object('accept', true, 'companyId', empresa, 'how', CASE WHEN como = '' THEN 'caixa' ELSE como END,
  'ambiguous', empresa IS NULL AND como <> '', 'reason', '');
END $$;

DROP FUNCTION adm_api.int_inbox_lookup(text, text);
DROP FUNCTION adm_api.int_inbox_save(text, text, text, text, text, text, text, timestamptz, jsonb);

-- Diz a empresa, se o e-mail entra e se o remetente está bloqueado (ignorado volta como bloqueado).
CREATE FUNCTION adm_api.int_inbox_lookup(p_key text, p_from text, p_in_inbox boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb; c adm_private.companies;
BEGIN
 PERFORM adm_private.require_integration();
 r := adm_private.inbox_route(p_key, p_from, p_in_inbox);
 IF NOT (r->>'accept')::boolean THEN
  RETURN jsonb_build_object('found', false, 'companyId', NULL, 'company', NULL, 'driveUrl', '', 'blocked', true, 'ignored', r->>'reason', 'how', '');
 END IF;
 SELECT * INTO c FROM adm_private.companies WHERE id = (r->>'companyId')::uuid;
 RETURN jsonb_build_object('found', c.id IS NOT NULL, 'companyId', c.id, 'company', coalesce(nullif(c.trade_name, ''), c.legal_name),
  'driveUrl', coalesce(c.drive_url, ''), 'blocked', adm_private.sender_blocked(c.id, p_from), 'how', r->>'how',
  'ambiguous', (r->>'ambiguous')::boolean);
END $$;

-- Registra a comunicação (a mesma mensagem só entra uma vez). Bloqueado ou ignorado não entra.
CREATE FUNCTION adm_api.int_inbox_save(p_key text, p_in_inbox boolean, p_message_id text, p_to text, p_from text, p_from_name text,
 p_subject text, p_body text, p_received_at timestamptz, p_attachments jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb; empresa uuid; c adm_private.communications;
BEGIN
 PERFORM adm_private.require_integration();
 r := adm_private.inbox_route(p_key, p_from, p_in_inbox);
 IF NOT (r->>'accept')::boolean THEN RETURN jsonb_build_object('status', 'ignorada', 'motivo', r->>'reason'); END IF;
 empresa := (r->>'companyId')::uuid;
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
 RETURN jsonb_build_object('status', 'registrada', 'id', c.id, 'companyId', c.company_id, 'how', r->>'how');
END $$;

GRANT EXECUTE ON FUNCTION adm_api.int_inbox_lookup(text, text, boolean),
 adm_api.int_inbox_save(text, boolean, text, text, text, text, text, text, timestamptz, jsonb)
 TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('014_remetente_cliente');
NOTIFY pgrst, 'reload schema';
COMMIT;
