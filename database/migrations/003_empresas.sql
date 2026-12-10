-- Fase 1 — Empresas e equipe: cadastro das empresas atendidas, mensalidade com vigência,
-- vínculo empresa ↔ pessoas da equipe e dados de colaborador (papel, carga horária, salário).
-- Executar depois da 002. Os dados chegam validados pelo backend (assets/js/shared/empresas.js);
-- o banco confere permissão, escopo de visão, revisão e unicidade, e grava a auditoria.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Equipe ---------------------------------------------------------------------------------
-- Quem tem perfil aqui faz parte da equipe operacional (pode ser vinculado às empresas).
-- scope: 'all' vê todas as empresas; 'linked' só as que estiver vinculado. Admin vê todas.
CREATE TABLE adm_private.team_profiles (
 user_id uuid PRIMARY KEY REFERENCES adm_private.users ON DELETE CASCADE,
 role text NOT NULL CHECK (role IN ('operador', 'gestor')),
 scope text NOT NULL CHECK (scope IN ('all', 'linked')),
 phone text NOT NULL DEFAULT '' CHECK (phone ~ '^[0-9]{0,13}$'),
 salary numeric(12, 2) CHECK (salary IS NULL OR salary BETWEEN 0 AND 10000000),
 monthly_hours numeric(6, 2) NOT NULL DEFAULT 220 CHECK (monthly_hours > 0 AND monthly_hours <= 400),
 counts_hours boolean NOT NULL DEFAULT true,
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Empresas -------------------------------------------------------------------------------
CREATE TABLE adm_private.companies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('pj', 'pf', 'estrangeira')),
 document text,
 legal_name text NOT NULL CHECK (legal_name = btrim(legal_name) AND length(legal_name) BETWEEN 1 AND 200),
 trade_name text NOT NULL DEFAULT '' CHECK (length(trade_name) <= 200),
 status text NOT NULL CHECK (status IN ('implantacao', 'ativa', 'suspensa', 'encerrada')),
 priority text NOT NULL DEFAULT 'media' CHECK (priority IN ('alta', 'media', 'baixa')),
 client_since date,
 contract_end date,
 tax_regime text CHECK (tax_regime IS NULL OR tax_regime IN ('simples', 'mei', 'presumido', 'real', 'imunes', 'pf', 'outro')),
 segment text NOT NULL DEFAULT '' CHECK (length(segment) <= 120),
 -- address, contacts, accountant e links (estrutura validada pelo backend).
 details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 65536),
 billing_rules text NOT NULL DEFAULT '' CHECK (length(billing_rules) <= 4000),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
 drive_url text NOT NULL DEFAULT '' CHECK (drive_url = '' OR (drive_url ~ '^https?://' AND length(drive_url) <= 1000)),
 pricing_table_id uuid REFERENCES adm_private.pricing_tables ON DELETE SET NULL,
 pricing_plan_id text CHECK (pricing_plan_id IS NULL OR length(pricing_plan_id) <= 40),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 deleted_at timestamptz,
 deleted_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 CHECK (contract_end IS NULL OR client_since IS NULL OR contract_end >= client_since),
 CHECK ((kind = 'pj' AND document IS NOT NULL AND document ~ '^[0-9A-Z]{12}[0-9]{2}$')
  OR (kind = 'pf' AND document IS NOT NULL AND document ~ '^[0-9]{11}$')
  OR (kind = 'estrangeira' AND (document IS NULL OR length(document) BETWEEN 1 AND 40)))
);
CREATE UNIQUE INDEX companies_document ON adm_private.companies (document)
 WHERE deleted_at IS NULL AND kind <> 'estrangeira';
CREATE INDEX companies_name ON adm_private.companies (lower(coalesce(nullif(trade_name, ''), legal_name)));

-- Mensalidade com vigência: vale a partir do mês (dia 1) até a próxima começar.
CREATE TABLE adm_private.company_fees (
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 starts_on date NOT NULL CHECK (extract(day FROM starts_on) = 1),
 amount numeric(12, 2) NOT NULL CHECK (amount BETWEEN 0 AND 10000000),
 note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
 PRIMARY KEY (company_id, starts_on)
);

-- Pessoas da equipe vinculadas à empresa; "lead" é o responsável principal (no máximo um).
CREATE TABLE adm_private.company_members (
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 lead boolean NOT NULL DEFAULT false,
 PRIMARY KEY (company_id, user_id)
);
CREATE UNIQUE INDEX company_members_lead ON adm_private.company_members (company_id) WHERE lead;
CREATE INDEX company_members_user ON adm_private.company_members (user_id);

ALTER TABLE adm_private.team_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.company_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.company_members ENABLE ROW LEVEL SECURITY;

INSERT INTO adm_private.modules (key, name, description, position, available) VALUES
 ('empresas', 'Empresas', 'Empresas atendidas: dados, contatos, mensalidade, equipe responsável e implantação.', 5, true);

-- Regras de acesso ----------------------------------------------------------------------
-- Vê todas as empresas: admin, ou perfil de equipe com visão "todas", ou quem não é da equipe.
CREATE FUNCTION adm_private.sees_all_companies(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.users u LEFT JOIN adm_private.team_profiles t ON t.user_id = u.id
  WHERE u.id = p_user AND (u.is_admin OR coalesce(t.scope, 'all') = 'all'))
$$;

CREATE FUNCTION adm_private.can_see_company(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('empresas') AND (adm_private.sees_all_companies(adm_private.actor())
  OR EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = p_company AND user_id = adm_private.actor()))
$$;

-- Empresa fora do alcance do usuário responde como inexistente (não revela que existe).
CREATE FUNCTION adm_private.require_company(p_company uuid, p_write boolean) RETURNS adm_private.companies
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.companies;
BEGIN
 PERFORM adm_private.require_module('empresas', p_write);
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 IF NOT FOUND OR NOT adm_private.can_see_company(p_company) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 RETURN c;
END $$;

-- JSON ----------------------------------------------------------------------------------
CREATE FUNCTION adm_private.company_json(c adm_private.companies, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object(
  'id', c.id, 'kind', c.kind, 'document', c.document, 'legalName', c.legal_name, 'tradeName', c.trade_name,
  'status', c.status, 'priority', c.priority, 'clientSince', c.client_since, 'contractEnd', c.contract_end,
  'taxRegime', c.tax_regime, 'segment', c.segment,
  'city', coalesce(c.details->'address'->>'city', ''), 'state', coalesce(c.details->'address'->>'state', ''),
  'pricingTableId', c.pricing_table_id, 'pricingPlanId', c.pricing_plan_id,
  'revision', c.revision, 'updatedAt', c.updated_at, 'deletedAt', c.deleted_at,
  'members', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', u.name, 'lead', m.lead) ORDER BY m.lead DESC, lower(u.name))
    FROM adm_private.company_members m JOIN adm_private.users u ON u.id = m.user_id WHERE m.company_id = c.id), '[]'::jsonb),
  'hasFee', EXISTS (SELECT 1 FROM adm_private.company_fees WHERE company_id = c.id),
  'hasBillingRules', btrim(c.billing_rules) <> '',
  'hasMembers', EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = c.id),
  'hasContacts', jsonb_array_length(coalesce(c.details->'contacts', '[]'::jsonb)) > 0,
  'hasDrive', c.drive_url <> '')
 || CASE WHEN adm_private.has_module('empresas', true) THEN jsonb_build_object(
   'fee', (SELECT jsonb_build_object('startsOn', to_char(f.starts_on, 'YYYY-MM'), 'amount', f.amount) FROM adm_private.company_fees f
     WHERE f.company_id = c.id AND f.starts_on <= date_trunc('month', current_date) ORDER BY f.starts_on DESC LIMIT 1))
  ELSE '{}'::jsonb END
 || CASE WHEN p_full THEN jsonb_build_object(
   'address', coalesce(c.details->'address', '{}'::jsonb), 'contacts', coalesce(c.details->'contacts', '[]'::jsonb),
   'accountant', coalesce(c.details->'accountant', '{}'::jsonb), 'links', coalesce(c.details->'links', '[]'::jsonb),
   'billingRules', c.billing_rules, 'notes', c.notes, 'driveUrl', c.drive_url,
   'createdAt', c.created_at, 'createdBy', (SELECT name FROM adm_private.users WHERE id = c.created_by),
   'updatedBy', (SELECT name FROM adm_private.users WHERE id = c.updated_by),
   'fees', CASE WHEN adm_private.has_module('empresas', true) THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
     'startsOn', to_char(f.starts_on, 'YYYY-MM'), 'amount', f.amount, 'note', f.note) ORDER BY f.starts_on)
     FROM adm_private.company_fees f WHERE f.company_id = c.id), '[]'::jsonb) ELSE NULL END)
  ELSE '{}'::jsonb END
$$;

-- Grava (insere ou atualiza) a empresa com mensalidades e equipe. Chamada pelas funções da API,
-- que já conferiram permissão e revisão.
CREATE FUNCTION adm_private.company_write(p_id uuid, p_doc jsonb, p_actor uuid) RETURNS adm_private.companies
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.companies; v_details jsonb;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados da empresa inválidos.'; END IF;
 v_details := jsonb_build_object('address', coalesce(p_doc->'address', '{}'::jsonb), 'contacts', coalesce(p_doc->'contacts', '[]'::jsonb),
  'accountant', coalesce(p_doc->'accountant', '{}'::jsonb), 'links', coalesce(p_doc->'links', '[]'::jsonb));
 IF jsonb_typeof(v_details->'contacts') <> 'array' OR jsonb_typeof(v_details->'links') <> 'array'
  OR jsonb_typeof(coalesce(p_doc->'fees', '[]'::jsonb)) <> 'array' OR jsonb_typeof(coalesce(p_doc->'members', '[]'::jsonb)) <> 'array' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados da empresa inválidos.';
 END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.companies (kind, document, legal_name, trade_name, status, priority, client_since, contract_end,
    tax_regime, segment, details, billing_rules, notes, drive_url, pricing_table_id, pricing_plan_id, created_by, updated_by)
   VALUES (p_doc->>'kind', nullif(p_doc->>'document', ''), btrim(p_doc->>'legalName'), coalesce(btrim(p_doc->>'tradeName'), ''),
    p_doc->>'status', coalesce(p_doc->>'priority', 'media'), (p_doc->>'clientSince')::date, (p_doc->>'contractEnd')::date,
    nullif(p_doc->>'taxRegime', ''), coalesce(p_doc->>'segment', ''), v_details, coalesce(p_doc->>'billingRules', ''),
    coalesce(p_doc->>'notes', ''), coalesce(p_doc->>'driveUrl', ''), (p_doc->>'pricingTableId')::uuid,
    CASE WHEN p_doc->>'pricingTableId' IS NOT NULL THEN nullif(p_doc->>'pricingPlanId', '') END, p_actor, p_actor)
   RETURNING * INTO c;
  ELSE
   UPDATE adm_private.companies SET kind = p_doc->>'kind', document = nullif(p_doc->>'document', ''),
    legal_name = btrim(p_doc->>'legalName'), trade_name = coalesce(btrim(p_doc->>'tradeName'), ''), status = p_doc->>'status',
    priority = coalesce(p_doc->>'priority', 'media'), client_since = (p_doc->>'clientSince')::date,
    contract_end = (p_doc->>'contractEnd')::date, tax_regime = nullif(p_doc->>'taxRegime', ''), segment = coalesce(p_doc->>'segment', ''),
    details = v_details, billing_rules = coalesce(p_doc->>'billingRules', ''), notes = coalesce(p_doc->>'notes', ''),
    drive_url = coalesce(p_doc->>'driveUrl', ''), pricing_table_id = (p_doc->>'pricingTableId')::uuid,
    pricing_plan_id = CASE WHEN p_doc->>'pricingTableId' IS NOT NULL THEN nullif(p_doc->>'pricingPlanId', '') END,
    revision = revision + 1, updated_at = now(), updated_by = p_actor
   WHERE id = p_id RETURNING * INTO c;
   DELETE FROM adm_private.company_fees WHERE company_id = c.id;
   DELETE FROM adm_private.company_members WHERE company_id = c.id;
  END IF;
  INSERT INTO adm_private.company_fees (company_id, starts_on, amount, note)
  SELECT c.id, ((f->>'startsOn') || '-01')::date, (f->>'amount')::numeric, coalesce(f->>'note', '')
  FROM jsonb_array_elements(coalesce(p_doc->'fees', '[]'::jsonb)) f;
  INSERT INTO adm_private.company_members (company_id, user_id, lead)
  SELECT c.id, (m->>'userId')::uuid, coalesce((m->>'lead')::boolean, false)
  FROM jsonb_array_elements(coalesce(p_doc->'members', '[]'::jsonb)) m;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe uma empresa com este CNPJ/CPF (ou há dado repetido).';
  WHEN foreign_key_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Pessoa da equipe ou tabela de preço inexistente.';
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR invalid_datetime_format
   OR datetime_field_overflow OR numeric_value_out_of_range OR invalid_parameter_value THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados da empresa.';
 END;
 -- Quem só vê as empresas vinculadas continua vendo a que acabou de cadastrar.
 IF p_id IS NULL AND NOT adm_private.sees_all_companies(p_actor) THEN
  INSERT INTO adm_private.company_members (company_id, user_id) VALUES (c.id, p_actor) ON CONFLICT DO NOTHING;
 END IF;
 RETURN c;
END $$;

-- Campos alterados entre duas versões (para o histórico).
CREATE FUNCTION adm_private.json_changes(p_old jsonb, p_new jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM (
  SELECT key AS k FROM jsonb_each(coalesce(p_new, '{}'::jsonb)) n WHERE n.value IS DISTINCT FROM p_old->n.key
  UNION SELECT key FROM jsonb_each(coalesce(p_old, '{}'::jsonb)) o WHERE NOT (coalesce(p_new, '{}'::jsonb) ? o.key)) x
 WHERE k NOT IN ('revision', 'updatedAt', 'updatedBy', 'hasFee', 'hasBillingRules', 'hasMembers', 'hasContacts', 'hasDrive', 'fee', 'city', 'state')
$$;

-- API: empresas ---------------------------------------------------------------------------
CREATE FUNCTION adm_api.companies_overview(p_include_deleted boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('empresas'); can_edit boolean := adm_private.has_module('empresas', true);
BEGIN
 RETURN jsonb_build_object(
  'canEdit', can_edit,
  'canSeeFees', can_edit,
  'seesAll', adm_private.sees_all_companies(who),
  'companies', coalesce((SELECT jsonb_agg(adm_private.company_json(c, false) ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)), c.id)
    FROM adm_private.companies c
    WHERE (c.deleted_at IS NULL OR (p_include_deleted AND can_edit)) AND adm_private.can_see_company(c.id)), '[]'::jsonb),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', t.role) ORDER BY lower(u.name))
    FROM adm_private.team_profiles t JOIN adm_private.users u ON u.id = t.user_id WHERE u.active), '[]'::jsonb),
  'pricing', CASE WHEN can_edit THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
     'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pl->>'id', 'name', pl->>'nome')) FROM jsonb_array_elements(p.doc->'planos') pl), '[]'::jsonb))
     ORDER BY lower(p.name)) FROM adm_private.pricing_tables p WHERE p.active), '[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION adm_api.company_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.companies := adm_private.require_company(p_id, false);
BEGIN
 RETURN adm_private.company_json(c, true);
END $$;

CREATE FUNCTION adm_api.company_save(p_id uuid, p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('empresas', true); old adm_private.companies; c adm_private.companies; antes jsonb;
BEGIN
 IF p_id IS NULL THEN
  c := adm_private.company_write(NULL, p_doc, who);
  PERFORM adm_private.audit_log(who, 'company.create', 'company', c.id::text,
   jsonb_build_object('name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'document', c.document));
  RETURN adm_private.company_json(c, true);
 END IF;
 old := adm_private.require_company(p_id, true);
 PERFORM 1 FROM adm_private.companies WHERE id = p_id FOR UPDATE;
 SELECT * INTO old FROM adm_private.companies WHERE id = p_id;
 IF old.deleted_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta empresa foi excluída. Restaure-a antes de editar.'; END IF;
 IF p_revision IS DISTINCT FROM old.revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta empresa foi alterada por outra pessoa. Recarregue a página para ver a versão atual.';
 END IF;
 antes := adm_private.company_json(old, true);
 c := adm_private.company_write(p_id, p_doc, who);
 PERFORM adm_private.audit_log(who, 'company.update', 'company', c.id::text,
  jsonb_build_object('name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'changes', adm_private.json_changes(antes, adm_private.company_json(c, true))));
 RETURN adm_private.company_json(c, true);
END $$;

-- Exclusão lógica: some das listas, mas o histórico e os vínculos continuam guardados.
CREATE FUNCTION adm_api.company_delete(p_id uuid, p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('empresas', true); c adm_private.companies;
BEGIN
 c := adm_private.require_company(p_id, true);
 PERFORM 1 FROM adm_private.companies WHERE id = p_id FOR UPDATE;
 SELECT * INTO c FROM adm_private.companies WHERE id = p_id;
 IF c.deleted_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A empresa já está excluída.'; END IF;
 IF p_revision IS DISTINCT FROM c.revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta empresa foi alterada por outra pessoa. Recarregue a página.';
 END IF;
 UPDATE adm_private.companies SET deleted_at = now(), deleted_by = who, revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'company.delete', 'company', c.id::text, jsonb_build_object('name', coalesce(nullif(c.trade_name, ''), c.legal_name)));
 RETURN adm_private.company_json(c, true);
END $$;

CREATE FUNCTION adm_api.company_restore(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('empresas', true); c adm_private.companies;
BEGIN
 c := adm_private.require_company(p_id, true);
 IF c.deleted_at IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A empresa não está excluída.'; END IF;
 BEGIN
  UPDATE adm_private.companies SET deleted_at = NULL, deleted_by = NULL, revision = revision + 1, updated_at = now(), updated_by = who
   WHERE id = p_id RETURNING * INTO c;
 EXCEPTION WHEN unique_violation THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe outra empresa ativa com este CNPJ/CPF.';
 END;
 PERFORM adm_private.audit_log(who, 'company.restore', 'company', c.id::text, jsonb_build_object('name', coalesce(nullif(c.trade_name, ''), c.legal_name)));
 RETURN adm_private.company_json(c, true);
END $$;

-- Importação de planilha: tudo ou nada. p_items = [{"line": 2, "doc": {...}}, ...].
CREATE FUNCTION adm_api.companies_import(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('empresas', true); item jsonb; c adm_private.companies; n integer := 0; msg text;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 500 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Envie de 1 a 500 empresas por importação.';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  BEGIN
   c := adm_private.company_write(NULL, item->'doc', who);
  EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE 'PT400' THEN
   GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
   RAISE SQLSTATE 'PT400' USING MESSAGE = format('Linha %s: %s', coalesce(item->>'line', '?'), msg);
  END;
  PERFORM adm_private.audit_log(who, 'company.create', 'company', c.id::text,
   jsonb_build_object('name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'document', c.document, 'imported', true));
  n := n + 1;
 END LOOP;
 PERFORM adm_private.audit_log(who, 'company.import', 'company', NULL, jsonb_build_object('count', n));
 RETURN jsonb_build_object('imported', n);
END $$;

CREATE FUNCTION adm_api.company_history(p_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_company(p_id, false);
 RETURN QUERY SELECT jsonb_build_object('action', a.action, 'at', a.created_at, 'by', u.name, 'changes', coalesce(a.details->'changes', '[]'::jsonb),
  'imported', coalesce((a.details->>'imported')::boolean, false))
  FROM adm_private.audit a LEFT JOIN adm_private.users u ON u.id = a.actor_id
  WHERE a.target_type = 'company' AND a.target_id = p_id::text ORDER BY a.created_at DESC, a.id DESC LIMIT 100;
END $$;

-- Usada antes das consultas externas (CNPJ/CEP): só quem pode editar empresas.
CREATE FUNCTION adm_api.companies_check_edit() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('empresas', true);
END $$;

-- API: equipe (dados de colaborador, somente Admin) ---------------------------------------
CREATE OR REPLACE FUNCTION adm_private.user_json(u adm_private.users) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'isAdmin', u.is_admin, 'active', u.active,
  'mustChangePassword', u.must_change_password, 'revision', u.revision, 'createdAt', u.created_at,
  'updatedAt', u.updated_at, 'modules', adm_private.user_modules_json(u.id),
  'lastLoginAt', (SELECT max(created_at) FROM adm_private.sessions WHERE user_id = u.id),
  'team', (SELECT jsonb_build_object('role', t.role, 'scope', t.scope, 'phone', t.phone, 'salary', t.salary,
    'monthlyHours', t.monthly_hours, 'countsHours', t.counts_hours,
    'companies', (SELECT count(*) FROM adm_private.company_members m JOIN adm_private.companies c ON c.id = m.company_id
      WHERE m.user_id = u.id AND c.deleted_at IS NULL))
   FROM adm_private.team_profiles t WHERE t.user_id = u.id))
$$;

-- p_profile nulo tira a pessoa da equipe (os vínculos com empresas continuam).
CREATE FUNCTION adm_api.save_team_profile(p_user_id uuid, p_profile jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); old adm_private.team_profiles; u adm_private.users;
BEGIN
 SELECT * INTO u FROM adm_private.users WHERE id = p_user_id;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Usuário não encontrado.'; END IF;
 SELECT * INTO old FROM adm_private.team_profiles WHERE user_id = p_user_id;
 IF p_profile IS NULL OR p_profile = 'null'::jsonb THEN
  DELETE FROM adm_private.team_profiles WHERE user_id = p_user_id;
 ELSE
  BEGIN
   INSERT INTO adm_private.team_profiles AS t (user_id, role, scope, phone, salary, monthly_hours, counts_hours, updated_by)
   VALUES (p_user_id, p_profile->>'role', p_profile->>'scope', coalesce(p_profile->>'phone', ''), (p_profile->>'salary')::numeric,
    coalesce((p_profile->>'monthlyHours')::numeric, 220), coalesce((p_profile->>'countsHours')::boolean, true), who)
   ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, scope = EXCLUDED.scope, phone = EXCLUDED.phone, salary = EXCLUDED.salary,
    monthly_hours = EXCLUDED.monthly_hours, counts_hours = EXCLUDED.counts_hours, updated_by = who, updated_at = now();
  EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados da equipe.';
  END;
 END IF;
 -- O salário não vai para a auditoria; só se mudou.
 PERFORM adm_private.audit_log(who, 'user.team', 'user', p_user_id::text, jsonb_build_object(
  'before', CASE WHEN old.user_id IS NULL THEN NULL ELSE jsonb_build_object('role', old.role, 'scope', old.scope, 'monthlyHours', old.monthly_hours, 'countsHours', old.counts_hours) END,
  'after', p_profile - 'salary' - 'phone',
  'salaryChanged', old.salary IS DISTINCT FROM (p_profile->>'salary')::numeric));
 RETURN adm_private.user_json(u);
END $$;

-- Permissões ------------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION adm_api.companies_overview(boolean), adm_api.company_get(uuid), adm_api.company_save(uuid, integer, jsonb),
 adm_api.company_delete(uuid, integer), adm_api.company_restore(uuid), adm_api.companies_import(jsonb), adm_api.company_history(uuid),
 adm_api.companies_check_edit(), adm_api.save_team_profile(uuid, jsonb)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('003_empresas');
NOTIFY pgrst, 'reload schema';
COMMIT;
