-- 049: mensalidades da Fintria no Conta Azul (Fase 24). Só administrador.
-- Conexão (uma só, da conta da Fintria): o acesso fica cifrado pelo servidor (VAULT_KEY); a cada
-- renovação o Conta Azul troca o refresh_token, então a gravação confere a versão (quem renovou
-- primeiro vence). Vínculo contrato do sistema → cliente e contrato no Conta Azul, e a cópia das
-- contas a receber da última sincronização.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.contaazul_connection (
 id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
 cipher text NOT NULL CHECK (length(cipher) <= 8000),
 version integer NOT NULL DEFAULT 1,
 settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object' AND octet_length(settings::text) <= 4096),
 connected_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 connected_at timestamptz NOT NULL DEFAULT now(),
 last_sync_at timestamptz,
 last_error text NOT NULL DEFAULT '' CHECK (length(last_error) <= 500)
);

CREATE TABLE adm_private.contaazul_links (
 contract_id uuid PRIMARY KEY REFERENCES adm_private.contracts ON DELETE CASCADE,
 person_id text NOT NULL CHECK (length(person_id) BETWEEN 1 AND 64),
 ca_contract_id text NOT NULL CHECK (length(ca_contract_id) BETWEEN 1 AND 64),
 amount numeric(12,2) NOT NULL,
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE adm_private.contaazul_receivables (
 id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
 person_id text,
 person_name text NOT NULL DEFAULT '',
 description text NOT NULL DEFAULT '',
 due_on date,
 total numeric(14,2) NOT NULL DEFAULT 0,
 paid numeric(14,2) NOT NULL DEFAULT 0,
 open numeric(14,2) NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT ''
);
CREATE INDEX contaazul_receivables_person ON adm_private.contaazul_receivables (person_id);

ALTER TABLE adm_private.contaazul_connection ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.contaazul_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.contaazul_receivables ENABLE ROW LEVEL SECURITY;

-- Administrador ou o n8n (sincronização automática).
CREATE FUNCTION adm_private.require_admin_or_integration() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NOT adm_private.integration_valid() THEN PERFORM adm_private.require_admin(); END IF;
END $$;

CREATE FUNCTION adm_api.ca_connect(p_cipher text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 IF p_cipher IS NULL OR length(p_cipher) > 8000 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Acesso inválido.'; END IF;
 INSERT INTO adm_private.contaazul_connection (cipher, connected_by) VALUES (p_cipher, who)
 ON CONFLICT (id) DO UPDATE SET cipher = excluded.cipher, version = contaazul_connection.version + 1,
  connected_by = who, connected_at = now(), last_error = '';
END $$;

CREATE FUNCTION adm_api.ca_disconnect() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 DELETE FROM adm_private.contaazul_connection;
END $$;

CREATE FUNCTION adm_api.ca_token() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin_or_integration();
 RETURN (SELECT jsonb_build_object('cipher', cipher, 'version', version, 'settings', settings, 'lastSyncAt', last_sync_at) FROM adm_private.contaazul_connection);
END $$;

-- Grava o acesso renovado só se ninguém renovou antes (mesma versão). Devolve se gravou.
CREATE FUNCTION adm_api.ca_token_put(p_version integer, p_cipher text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin_or_integration();
 IF p_cipher IS NULL OR length(p_cipher) > 8000 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Acesso inválido.'; END IF;
 UPDATE adm_private.contaazul_connection SET cipher = p_cipher, version = version + 1 WHERE version = p_version;
 RETURN FOUND;
END $$;

CREATE FUNCTION adm_api.ca_settings_save(p_settings jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' OR octet_length(p_settings::text) > 4096 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Configuração inválida.';
 END IF;
 UPDATE adm_private.contaazul_connection SET settings = p_settings;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Conecte o Conta Azul antes de configurar.'; END IF;
END $$;

-- Dados do contrato para lançar: só contrato assinado e ainda não lançado.
CREATE FUNCTION adm_api.ca_contract(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts; l adm_private.contaazul_links;
BEGIN
 PERFORM adm_private.require_admin();
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 SELECT * INTO l FROM adm_private.contaazul_links WHERE contract_id = p_contract;
 RETURN jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status, 'doc', c.doc,
  'currentAmount', adm_private.contract_current_fee(c, adm_private.today_br()), 'today', adm_private.today_br(),
  'link', CASE WHEN l.contract_id IS NULL THEN NULL ELSE jsonb_build_object('personId', l.person_id, 'caContractId', l.ca_contract_id,
   'amount', l.amount, 'createdAt', l.created_at, 'createdBy', adm_private.user_name(l.created_by)) END);
END $$;

CREATE FUNCTION adm_api.ca_link_save(p_contract uuid, p_person text, p_ca_contract text, p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 INSERT INTO adm_private.contaazul_links (contract_id, person_id, ca_contract_id, amount, created_by)
 VALUES (p_contract, p_person, p_ca_contract, p_amount, who);
EXCEPTION WHEN unique_violation THEN
 RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato já foi lançado no Conta Azul.';
END $$;

-- Troca a cópia das contas a receber pela da sincronização (ou só registra o erro).
CREATE FUNCTION adm_api.ca_sync_save(p_items jsonb, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin_or_integration();
 IF p_items IS NOT NULL THEN
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 5000 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Sincronização inválida.'; END IF;
  DELETE FROM adm_private.contaazul_receivables WHERE true;
  INSERT INTO adm_private.contaazul_receivables (id, person_id, person_name, description, due_on, total, paid, open, status)
  SELECT DISTINCT ON (x->>'id') left(x->>'id', 64), left(x->>'personId', 64), left(coalesce(x->>'personName', ''), 200), left(coalesce(x->>'description', ''), 300),
   (x->>'dueOn')::date, coalesce((x->>'total')::numeric, 0), coalesce((x->>'paid')::numeric, 0), coalesce((x->>'open')::numeric, 0), left(coalesce(x->>'status', ''), 40)
  FROM jsonb_array_elements(p_items) x WHERE coalesce(x->>'id', '') <> '';
  UPDATE adm_private.contaazul_connection SET last_sync_at = now(), last_error = '';
 ELSE
  UPDATE adm_private.contaazul_connection SET last_error = left(coalesce(p_error, ''), 500);
 END IF;
END $$;

-- Tela Conta Azul: conexão, configuração e as mensalidades dos contratos lançados.
CREATE FUNCTION adm_api.ca_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE k adm_private.contaazul_connection; hoje date := adm_private.today_br();
BEGIN
 PERFORM adm_private.require_admin();
 SELECT * INTO k FROM adm_private.contaazul_connection;
 RETURN jsonb_build_object(
  'connected', k.id IS NOT NULL, 'connectedAt', k.connected_at, 'connectedBy', adm_private.user_name(k.connected_by),
  'settings', coalesce(k.settings, '{}'::jsonb), 'lastSyncAt', k.last_sync_at, 'lastError', coalesce(k.last_error, ''), 'today', hoje,
  'contracts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
     'contractId', c.id, 'number', c.number, 'status', c.status, 'client', coalesce(nullif(c.doc->'client'->>'tradeName', ''), c.doc->'client'->>'legalName'),
     'amount', l.amount, 'currentAmount', adm_private.contract_current_fee(c, hoje), 'createdAt', l.created_at,
     'overdue', (SELECT coalesce(sum(r.open), 0) FROM adm_private.contaazul_receivables r WHERE r.person_id = l.person_id AND r.open > 0 AND r.due_on < hoje),
     'overdueCount', (SELECT count(*) FROM adm_private.contaazul_receivables r WHERE r.person_id = l.person_id AND r.open > 0 AND r.due_on < hoje),
     'nextDue', (SELECT min(r.due_on) FROM adm_private.contaazul_receivables r WHERE r.person_id = l.person_id AND r.open > 0 AND r.due_on >= hoje),
     'nextAmount', (SELECT r.open FROM adm_private.contaazul_receivables r WHERE r.person_id = l.person_id AND r.open > 0 AND r.due_on >= hoje ORDER BY r.due_on LIMIT 1),
     'lastPaid', (SELECT max(r.due_on) FROM adm_private.contaazul_receivables r WHERE r.person_id = l.person_id AND r.paid > 0 AND r.open = 0)
    ) ORDER BY c.number), '[]'::jsonb)
    FROM adm_private.contaazul_links l JOIN adm_private.contracts c ON c.id = l.contract_id)
 );
END $$;

GRANT EXECUTE ON FUNCTION adm_api.ca_connect(text), adm_api.ca_disconnect(), adm_api.ca_settings_save(jsonb), adm_api.ca_contract(uuid),
 adm_api.ca_link_save(uuid, text, text, numeric), adm_api.ca_overview() TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.ca_token(), adm_api.ca_token_put(integer, text), adm_api.ca_sync_save(jsonb, text) TO adm_authenticated, adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('049_conta_azul');
NOTIFY pgrst, 'reload schema';
COMMIT;
