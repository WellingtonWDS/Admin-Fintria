-- Fase 5 — Apoio e relatórios: senhas salvas (criptografadas no servidor com AES-256-GCM;
-- o banco só guarda o texto cifrado), anotações, atas de reunião e links de cada empresa
-- (ou gerais da Fintria), e as reaberturas de tarefas para os relatórios.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.modules (key, name, description, position, available) VALUES
 ('apoio', 'Apoio', 'Senhas salvas, anotações, atas de reunião e links de cada empresa.', 50, true);

-- Anotações, atas e links. company_id nulo = item geral (da Fintria, não de uma empresa).
CREATE TABLE adm_private.support_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid REFERENCES adm_private.companies ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('nota', 'ata', 'link')),
 title text NOT NULL CHECK (title = btrim(title) AND length(title) BETWEEN 1 AND 160),
 body text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
 url text NOT NULL DEFAULT '' CHECK (url = '' OR (url ~ '^https?://' AND length(url) <= 1000)),
 meeting_date date,
 participants text[] NOT NULL DEFAULT '{}' CHECK (cardinality(participants) <= 30),
 pinned boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 deleted_at timestamptz,
 deleted_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 CHECK (kind <> 'ata' OR meeting_date IS NOT NULL),
 CHECK (kind <> 'link' OR url <> '')
);
CREATE INDEX support_items_company ON adm_private.support_items (company_id, kind) WHERE deleted_at IS NULL;

-- Senhas. secret_cipher = "chave:iv.tag.texto" em base64url, gerado pelo servidor (server/vault.js)
-- com o id do registro como dado associado: o texto não pode ser trocado de registro.
-- restricted = só administradores veem.
CREATE TABLE adm_private.support_secrets (
 id uuid PRIMARY KEY,
 company_id uuid REFERENCES adm_private.companies ON DELETE CASCADE,
 title text NOT NULL CHECK (title = btrim(title) AND length(title) BETWEEN 1 AND 160),
 url text NOT NULL DEFAULT '' CHECK (url = '' OR (url ~ '^https?://' AND length(url) <= 1000)),
 login text NOT NULL DEFAULT '' CHECK (length(login) <= 200),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
 restricted boolean NOT NULL DEFAULT false,
 secret_cipher text NOT NULL CHECK (length(secret_cipher) <= 4000 AND secret_cipher ~ '^[A-Za-z0-9_-]{1,40}:[A-Za-z0-9_.-]+$'),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 secret_changed_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 deleted_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE INDEX support_secrets_company ON adm_private.support_secrets (company_id) WHERE deleted_at IS NULL;
CREATE INDEX audit_target ON adm_private.audit (target_type, target_id, created_at DESC);

ALTER TABLE adm_private.support_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.support_secrets ENABLE ROW LEVEL SECURITY;

-- Regras de acesso ------------------------------------------------------------------------
-- Itens gerais: quem tem o módulo. Itens de empresa: mesmo escopo de empresas da equipe
-- (todas ou só as vinculadas).
CREATE FUNCTION adm_private.support_sees(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('apoio') AND (p_company IS NULL OR (
  EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL)
  AND (adm_private.sees_all_companies(adm_private.actor())
   OR EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = p_company AND user_id = adm_private.actor()))))
$$;

CREATE FUNCTION adm_private.require_support(p_company uuid, p_write boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('apoio', p_write);
BEGIN
 IF NOT adm_private.support_sees(p_company) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.'; END IF;
 RETURN who;
END $$;

CREATE FUNCTION adm_private.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.users WHERE id = adm_private.actor() AND is_admin)
$$;

-- JSON -------------------------------------------------------------------------------------
CREATE FUNCTION adm_private.support_item_json(i adm_private.support_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', i.id, 'companyId', i.company_id, 'kind', i.kind, 'title', i.title, 'body', i.body, 'url', i.url,
  'date', i.meeting_date, 'participants', to_jsonb(i.participants), 'pinned', i.pinned, 'revision', i.revision,
  'createdAt', i.created_at, 'createdBy', (SELECT name FROM adm_private.users WHERE id = i.created_by),
  'updatedAt', i.updated_at, 'updatedBy', (SELECT name FROM adm_private.users WHERE id = i.updated_by))
$$;

-- Nunca devolve o texto cifrado: ele só sai por support_secret_reveal, que registra o acesso.
CREATE FUNCTION adm_private.support_secret_json(s adm_private.support_secrets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', s.id, 'companyId', s.company_id, 'title', s.title, 'url', s.url, 'login', s.login, 'notes', s.notes,
  'restricted', s.restricted, 'revision', s.revision, 'updatedAt', s.updated_at,
  'updatedBy', (SELECT name FROM adm_private.users WHERE id = s.updated_by), 'secretChangedAt', s.secret_changed_at,
  'lastAccess', (SELECT jsonb_build_object('at', a.created_at, 'by', u.name) FROM adm_private.audit a LEFT JOIN adm_private.users u ON u.id = a.actor_id
    WHERE a.target_type = 'support_secret' AND a.target_id = s.id::text AND a.action = 'support.secret.reveal' ORDER BY a.created_at DESC LIMIT 1))
$$;

-- API: leitura -------------------------------------------------------------------------------
-- Página inicial do módulo: empresas visíveis com a quantidade de itens de cada tipo.
CREATE FUNCTION adm_api.support_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('apoio');
BEGIN
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('apoio', true),
  'isAdmin', adm_private.is_admin(),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'status', c.status,
     'notes', (SELECT count(*) FROM adm_private.support_items i WHERE i.company_id = c.id AND i.kind = 'nota' AND i.deleted_at IS NULL),
     'minutes', (SELECT count(*) FROM adm_private.support_items i WHERE i.company_id = c.id AND i.kind = 'ata' AND i.deleted_at IS NULL),
     'links', (SELECT count(*) FROM adm_private.support_items i WHERE i.company_id = c.id AND i.kind = 'link' AND i.deleted_at IS NULL)
       + jsonb_array_length(coalesce(c.details->'links', '[]'::jsonb)),
     'secrets', (SELECT count(*) FROM adm_private.support_secrets s WHERE s.company_id = c.id AND s.deleted_at IS NULL AND (NOT s.restricted OR adm_private.is_admin())),
     'lastMinute', (SELECT max(meeting_date) FROM adm_private.support_items i WHERE i.company_id = c.id AND i.kind = 'ata' AND i.deleted_at IS NULL))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL AND adm_private.support_sees(c.id)), '[]'::jsonb),
  'general', jsonb_build_object(
     'notes', (SELECT count(*) FROM adm_private.support_items WHERE company_id IS NULL AND kind = 'nota' AND deleted_at IS NULL),
     'minutes', (SELECT count(*) FROM adm_private.support_items WHERE company_id IS NULL AND kind = 'ata' AND deleted_at IS NULL),
     'links', (SELECT count(*) FROM adm_private.support_items WHERE company_id IS NULL AND kind = 'link' AND deleted_at IS NULL),
     'secrets', (SELECT count(*) FROM adm_private.support_secrets WHERE company_id IS NULL AND deleted_at IS NULL AND (NOT restricted OR adm_private.is_admin()))));
END $$;

-- Tudo de uma empresa (ou os itens gerais, com p_company nulo).
CREATE FUNCTION adm_api.support_list(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_support(p_company, false); adm boolean := adm_private.is_admin();
BEGIN
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('apoio', true),
  'isAdmin', adm,
  'company', (SELECT jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'status', c.status,
     'driveUrl', c.drive_url, 'links', coalesce(c.details->'links', '[]'::jsonb))
    FROM adm_private.companies c WHERE c.id = p_company),
  'items', coalesce((SELECT jsonb_agg(adm_private.support_item_json(i) ORDER BY i.pinned DESC, coalesce(i.meeting_date, i.updated_at::date) DESC, i.updated_at DESC)
    FROM adm_private.support_items i WHERE i.company_id IS NOT DISTINCT FROM p_company AND i.deleted_at IS NULL), '[]'::jsonb),
  'secrets', coalesce((SELECT jsonb_agg(adm_private.support_secret_json(s) ORDER BY lower(s.title))
    FROM adm_private.support_secrets s WHERE s.company_id IS NOT DISTINCT FROM p_company AND s.deleted_at IS NULL AND (NOT s.restricted OR adm)), '[]'::jsonb));
END $$;

-- API: anotações, atas e links ------------------------------------------------------------------
-- p_id nulo cria. Na edição, empresa e tipo não mudam.
CREATE FUNCTION adm_api.support_item_save(p_id uuid, p_revision integer, p_company uuid, p_kind text, p_title text, p_body text,
 p_url text, p_date date, p_participants text[], p_pinned boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; i adm_private.support_items;
BEGIN
 IF EXISTS (SELECT 1 FROM unnest(coalesce(p_participants, '{}')) x WHERE length(x) NOT BETWEEN 1 AND 120) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Participantes: nomes de até 120 caracteres.';
 END IF;
 IF p_id IS NULL THEN
  who := adm_private.require_support(p_company, true);
  INSERT INTO adm_private.support_items (company_id, kind, title, body, url, meeting_date, participants, pinned, created_by, updated_by)
  VALUES (p_company, p_kind, p_title, coalesce(p_body, ''), coalesce(p_url, ''), CASE WHEN p_kind = 'ata' THEN p_date END,
   CASE WHEN p_kind = 'ata' THEN coalesce(p_participants, '{}') ELSE '{}' END, coalesce(p_pinned, false), who, who)
  RETURNING * INTO i;
  PERFORM adm_private.audit_log(who, 'support.item.create', 'support_item', i.id::text, jsonb_build_object('company', p_company, 'kind', p_kind, 'title', p_title));
 ELSE
  SELECT * INTO i FROM adm_private.support_items WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT adm_private.support_sees(i.company_id) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.'; END IF;
  who := adm_private.require_support(i.company_id, true);
  IF i.revision <> p_revision THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este item foi alterado por outra pessoa. Recarregue e tente de novo.';
  END IF;
  UPDATE adm_private.support_items SET title = p_title, body = coalesce(p_body, ''), url = coalesce(p_url, ''),
   meeting_date = CASE WHEN kind = 'ata' THEN p_date END, participants = CASE WHEN kind = 'ata' THEN coalesce(p_participants, '{}') ELSE '{}' END,
   pinned = coalesce(p_pinned, false), revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = p_id RETURNING * INTO i;
  PERFORM adm_private.audit_log(who, 'support.item.update', 'support_item', i.id::text, jsonb_build_object('company', i.company_id, 'kind', i.kind, 'title', i.title));
 END IF;
 RETURN adm_private.support_item_json(i);
END $$;

CREATE FUNCTION adm_api.support_item_delete(p_id uuid, p_revision integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; i adm_private.support_items;
BEGIN
 SELECT * INTO i FROM adm_private.support_items WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT adm_private.support_sees(i.company_id) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Item não encontrado.'; END IF;
 who := adm_private.require_support(i.company_id, true);
 IF i.revision <> p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este item foi alterado por outra pessoa. Recarregue e tente de novo.';
 END IF;
 UPDATE adm_private.support_items SET deleted_at = now(), deleted_by = who WHERE id = p_id;
 PERFORM adm_private.audit_log(who, 'support.item.delete', 'support_item', i.id::text, jsonb_build_object('company', i.company_id, 'kind', i.kind, 'title', i.title));
END $$;

-- API: senhas ----------------------------------------------------------------------------------
-- p_create: o servidor gera o id (usado na criptografia). Na edição, p_cipher nulo mantém a senha.
-- Senha restrita: só administradores criam, editam, veem ou mudam a restrição.
CREATE FUNCTION adm_api.support_secret_save(p_id uuid, p_create boolean, p_revision integer, p_company uuid, p_title text, p_url text,
 p_login text, p_notes text, p_restricted boolean, p_cipher text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.support_secrets; adm boolean := adm_private.is_admin();
BEGIN
 IF coalesce(p_restricted, false) AND NOT adm THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente administradores podem restringir uma senha.';
 END IF;
 IF p_create THEN
  who := adm_private.require_support(p_company, true);
  IF p_cipher IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe a senha.'; END IF;
  INSERT INTO adm_private.support_secrets (id, company_id, title, url, login, notes, restricted, secret_cipher, created_by, updated_by)
  VALUES (p_id, p_company, p_title, coalesce(p_url, ''), coalesce(p_login, ''), coalesce(p_notes, ''), coalesce(p_restricted, false), p_cipher, who, who)
  RETURNING * INTO s;
  PERFORM adm_private.audit_log(who, 'support.secret.create', 'support_secret', s.id::text, jsonb_build_object('company', p_company, 'title', p_title));
 ELSE
  SELECT * INTO s FROM adm_private.support_secrets WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT adm_private.support_sees(s.company_id) OR (s.restricted AND NOT adm) THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = 'Senha não encontrada.';
  END IF;
  who := adm_private.require_support(s.company_id, true);
  IF s.revision <> p_revision THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta senha foi alterada por outra pessoa. Recarregue e tente de novo.';
  END IF;
  UPDATE adm_private.support_secrets SET title = p_title, url = coalesce(p_url, ''), login = coalesce(p_login, ''), notes = coalesce(p_notes, ''),
   restricted = coalesce(p_restricted, false), secret_cipher = coalesce(p_cipher, secret_cipher),
   secret_changed_at = CASE WHEN p_cipher IS NULL THEN secret_changed_at ELSE now() END,
   revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = p_id RETURNING * INTO s;
  PERFORM adm_private.audit_log(who, 'support.secret.update', 'support_secret', s.id::text,
   jsonb_build_object('company', s.company_id, 'title', s.title, 'secretChanged', p_cipher IS NOT NULL));
 END IF;
 RETURN adm_private.support_secret_json(s);
END $$;

-- Entrega o texto cifrado ao servidor (que decifra) e registra quem acessou e para quê.
CREATE FUNCTION adm_api.support_secret_reveal(p_id uuid, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.support_secrets;
BEGIN
 IF p_purpose NOT IN ('copiar', 'exibir') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Ação inválida.'; END IF;
 SELECT * INTO s FROM adm_private.support_secrets WHERE id = p_id AND deleted_at IS NULL;
 IF NOT FOUND OR NOT adm_private.support_sees(s.company_id) OR (s.restricted AND NOT adm_private.is_admin()) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Senha não encontrada.';
 END IF;
 who := adm_private.require_support(s.company_id, false);
 PERFORM adm_private.audit_log(who, 'support.secret.reveal', 'support_secret', s.id::text,
  jsonb_build_object('company', s.company_id, 'title', s.title, 'purpose', p_purpose));
 RETURN jsonb_build_object('id', s.id, 'cipher', s.secret_cipher);
END $$;

CREATE FUNCTION adm_api.support_secret_delete(p_id uuid, p_revision integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.support_secrets;
BEGIN
 SELECT * INTO s FROM adm_private.support_secrets WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT adm_private.support_sees(s.company_id) OR (s.restricted AND NOT adm_private.is_admin()) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Senha não encontrada.';
 END IF;
 who := adm_private.require_support(s.company_id, true);
 IF s.revision <> p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta senha foi alterada por outra pessoa. Recarregue e tente de novo.';
 END IF;
 -- O texto cifrado é apagado de vez; o registro fica para o histórico de acessos.
 UPDATE adm_private.support_secrets SET deleted_at = now(), deleted_by = who, secret_cipher = 'apagada:x' WHERE id = p_id;
 PERFORM adm_private.audit_log(who, 'support.secret.delete', 'support_secret', s.id::text, jsonb_build_object('company', s.company_id, 'title', s.title));
END $$;

-- Histórico de uma senha (criação, alterações e cada acesso): só administradores.
CREATE FUNCTION adm_api.support_secret_history(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 PERFORM adm_private.require_module('apoio');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', a.created_at, 'by', u.name, 'action', a.action, 'purpose', a.details->>'purpose',
   'secretChanged', (a.details->>'secretChanged')::boolean) ORDER BY a.created_at DESC)
  FROM (SELECT * FROM adm_private.audit WHERE target_type = 'support_secret' AND target_id = p_id::text ORDER BY created_at DESC LIMIT 200) a
  LEFT JOIN adm_private.users u ON u.id = a.actor_id), '[]'::jsonb);
END $$;

-- Relatórios: reaberturas no período, nas empresas que a pessoa vê em Tarefas ----------------
CREATE FUNCTION adm_api.tasks_reopens(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas');
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 800 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('c', r.company_id, 'r', r.routine_id, 'k', r.due_key, 'reason', r.reason,
   'by', u.name, 'at', r.reopened_at) ORDER BY r.reopened_at DESC)
  FROM adm_private.task_reopens r LEFT JOIN adm_private.users u ON u.id = r.reopened_by
  JOIN adm_private.companies c ON c.id = r.company_id AND c.deleted_at IS NULL
  WHERE (r.reopened_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_from AND p_to AND adm_private.tasks_sees(r.company_id)), '[]'::jsonb);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.support_overview(), adm_api.support_list(uuid),
 adm_api.support_item_save(uuid, integer, uuid, text, text, text, text, date, text[], boolean), adm_api.support_item_delete(uuid, integer),
 adm_api.support_secret_save(uuid, boolean, integer, uuid, text, text, text, text, boolean, text),
 adm_api.support_secret_reveal(uuid, text), adm_api.support_secret_delete(uuid, integer), adm_api.support_secret_history(uuid),
 adm_api.tasks_reopens(date, date)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('007_apoio');
NOTIFY pgrst, 'reload schema';
COMMIT;
