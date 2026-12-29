-- 050: Conta Azul sem lançamento duplicado (revisão do Auditor da 049).
-- O vínculo é reservado antes de chamar o Conta Azul (a chave primária barra o segundo clique, de
-- outra aba ou de outro administrador); ids vazios = lançamento em andamento ou interrompido, que
-- o administrador confere no Conta Azul e, se não foi criado, libera. E a hora da última tentativa
-- de sincronização, para o n8n esperar 3 horas também quando falha.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.contaazul_links ALTER COLUMN person_id DROP NOT NULL, ALTER COLUMN ca_contract_id DROP NOT NULL;
ALTER TABLE adm_private.contaazul_connection ADD COLUMN last_attempt_at timestamptz;

CREATE FUNCTION adm_api.ca_link_reserve(p_contract uuid, p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); l adm_private.contaazul_links;
BEGIN
 INSERT INTO adm_private.contaazul_links (contract_id, amount, created_by) VALUES (p_contract, p_amount, who);
EXCEPTION WHEN unique_violation THEN
 SELECT * INTO l FROM adm_private.contaazul_links WHERE contract_id = p_contract;
 IF l.ca_contract_id IS NULL THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe um lançamento deste contrato em andamento ou interrompido. Confira no Conta Azul antes de lançar de novo.';
 END IF;
 RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato já foi lançado no Conta Azul.';
END $$;

-- Conclui a reserva com os ids que o Conta Azul devolveu.
CREATE OR REPLACE FUNCTION adm_api.ca_link_save(p_contract uuid, p_person text, p_ca_contract text, p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 UPDATE adm_private.contaazul_links SET person_id = p_person, ca_contract_id = p_ca_contract, amount = p_amount
 WHERE contract_id = p_contract AND ca_contract_id IS NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato já foi lançado no Conta Azul.'; END IF;
END $$;

-- Libera uma reserva que não chegou a criar o contrato no Conta Azul. Lançamento concluído não sai.
CREATE FUNCTION adm_api.ca_link_release(p_contract uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 DELETE FROM adm_private.contaazul_links WHERE contract_id = p_contract AND ca_contract_id IS NULL;
END $$;

CREATE OR REPLACE FUNCTION adm_api.ca_contract(p_contract uuid) RETURNS jsonb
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
   'pending', l.ca_contract_id IS NULL, 'amount', l.amount, 'createdAt', l.created_at, 'createdBy', adm_private.user_name(l.created_by)) END);
END $$;

CREATE OR REPLACE FUNCTION adm_api.ca_token() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin_or_integration();
 RETURN (SELECT jsonb_build_object('cipher', cipher, 'version', version, 'settings', settings, 'lastSyncAt', last_sync_at,
  'lastAttemptAt', last_attempt_at) FROM adm_private.contaazul_connection);
END $$;

CREATE OR REPLACE FUNCTION adm_api.ca_sync_save(p_items jsonb, p_error text) RETURNS void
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
  UPDATE adm_private.contaazul_connection SET last_sync_at = now(), last_attempt_at = now(), last_error = '';
 ELSE
  UPDATE adm_private.contaazul_connection SET last_attempt_at = now(), last_error = left(coalesce(p_error, ''), 500);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION adm_api.ca_overview() RETURNS jsonb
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
     'pending', l.ca_contract_id IS NULL,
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

GRANT EXECUTE ON FUNCTION adm_api.ca_link_reserve(uuid, numeric), adm_api.ca_link_release(uuid) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('050_conta_azul_reserva');
NOTIFY pgrst, 'reload schema';
COMMIT;
