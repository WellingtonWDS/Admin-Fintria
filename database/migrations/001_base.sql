-- Admin Fintria — estrutura base: usuários, sessões, módulos liberados por usuário e auditoria.
-- Executar UMA vez no banco dedicado (fintria_admin), como administrador do PostgreSQL:
--   psql -v ON_ERROR_STOP=1 -d fintria_admin < database/migrations/001_base.sql
-- Os papéis (roles) são globais no servidor PostgreSQL: o prefixo adm_ evita colisão com
-- os papéis do CJS-Escala (cjs_*) e de outros projetos. Não altera outros bancos.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Papéis -------------------------------------------------------------------------------
-- adm_owner: dono dos objetos; nunca faz login.
-- adm_authenticator: única conta usada pelo PostgREST; troca para o papel do JWT.
-- adm_authenticated: usuário com sessão válida.
-- adm_identity_gateway: backend da aplicação no momento do login (antes de existir sessão).
-- adm_anonymous: sem JWT; não acessa nada (check_session recusa).
CREATE ROLE adm_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE adm_authenticated NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE adm_identity_gateway NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE adm_anonymous NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE adm_authenticator LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
GRANT adm_authenticated, adm_identity_gateway, adm_anonymous TO adm_authenticator;

CREATE SCHEMA adm_private AUTHORIZATION adm_owner;
CREATE SCHEMA adm_api AUTHORIZATION adm_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SET LOCAL ROLE adm_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA adm_api REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA adm_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Tabelas ------------------------------------------------------------------------------
-- Nenhuma tabela é concedida aos papéis da API: todo acesso passa pelas funções de adm_api.
CREATE TABLE adm_private.users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
 name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 160),
 password_hash text CHECK (password_hash IS NULL OR password_hash ~ '^\$2[aby]\$[0-9]{2}\$.{53}$'),
 is_admin boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true,
 must_change_password boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email ON adm_private.users (email);

-- Catálogo de módulos do sistema. "available = false" aparece como "em breve" na interface:
-- o Admin já pode liberar o módulo para o usuário antes de ele ficar pronto.
CREATE TABLE adm_private.modules (
 key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
 position integer NOT NULL DEFAULT 0,
 available boolean NOT NULL DEFAULT false
);

-- Módulos liberados para cada usuário. Admin tem acesso total e não depende desta tabela.
CREATE TABLE adm_private.user_modules (
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 module_key text NOT NULL REFERENCES adm_private.modules ON UPDATE CASCADE,
 access text NOT NULL CHECK (access IN ('read', 'write')),
 granted_by uuid REFERENCES adm_private.users,
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id, module_key)
);

CREATE TABLE adm_private.sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK (expires_at > created_at AND expires_at <= created_at + interval '12 hours')
);
CREATE INDEX sessions_user ON adm_private.sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE adm_private.login_attempts (
 bucket text PRIMARY KEY,
 started_at timestamptz NOT NULL,
 attempts integer NOT NULL
);
CREATE INDEX login_attempts_time ON adm_private.login_attempts (started_at);

CREATE TABLE adm_private.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid REFERENCES adm_private.users ON DELETE SET NULL,
 action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
 target_type text,
 target_id text,
 details jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_time ON adm_private.audit (created_at DESC);

ALTER TABLE adm_private.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.user_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.audit ENABLE ROW LEVEL SECURITY;

INSERT INTO adm_private.modules (key, name, description, position) VALUES
 ('precificacao', 'Precificação', 'Custo da hora, catálogo de serviços, planos e critérios de complexidade.', 10),
 ('propostas', 'Propostas', 'Diagnóstico do cliente e propostas comerciais com os planos calculados.', 20),
 ('contratos', 'Contratos', 'Contratos a partir das propostas e assinatura eletrônica.', 30),
 ('tarefas', 'Tarefas', 'Gestão de tarefas e rotinas da equipe.', 40);

-- Identidade ---------------------------------------------------------------------------
-- Funções SECURITY DEFINER pequenas, com search_path fixo; nunca recebem o usuário como
-- argumento: ele vem do JWT assinado pelo backend e da sessão ativa no banco.
CREATE FUNCTION adm_private.claims() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

CREATE FUNCTION adm_private.actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c jsonb := adm_private.claims(); who uuid; sid uuid;
BEGIN
 IF c->>'role' IS DISTINCT FROM 'adm_authenticated' OR c->>'iss' IS DISTINCT FROM 'fintria-admin-api'
  OR c->>'aud' IS DISTINCT FROM 'fintria-admin-postgrest' THEN RETURN NULL; END IF;
 BEGIN who := (c->>'sub')::uuid; sid := (c->>'sid')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END;
 IF EXISTS (SELECT 1 FROM adm_private.users u JOIN adm_private.sessions s ON s.user_id = u.id
  WHERE u.id = who AND u.active AND s.id = sid AND s.revoked_at IS NULL AND s.expires_at > now())
 THEN RETURN who; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION adm_private.gateway_valid() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.claims() @> '{"role":"adm_identity_gateway","iss":"fintria-admin-api","aud":"fintria-admin-postgrest","purpose":"identity"}'::jsonb
$$;

-- Ator obrigatório: sem sessão válida, interrompe com 401.
CREATE FUNCTION adm_private.require_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.actor();
BEGIN
 IF who IS NULL THEN RAISE SQLSTATE 'PT401' USING MESSAGE = 'Sessão inválida, expirada ou revogada.'; END IF;
 RETURN who;
END $$;

CREATE FUNCTION adm_private.require_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND is_admin) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente administradores podem fazer isso.';
 END IF;
 RETURN who;
END $$;

-- Permissão por módulo: base para os módulos futuros (precificação, propostas, tarefas...).
CREATE FUNCTION adm_private.has_module(p_key text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.users u WHERE u.id = adm_private.actor() AND (u.is_admin OR EXISTS (
  SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = p_key
  AND (NOT p_write OR m.access = 'write'))))
$$;

CREATE FUNCTION adm_private.require_module(p_key text, p_write boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF NOT adm_private.has_module(p_key, p_write) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = CASE WHEN p_write THEN 'Você não tem permissão para alterar este módulo.' ELSE 'Módulo não liberado para você.' END;
 END IF;
 RETURN who;
END $$;

CREATE FUNCTION adm_private.audit_log(p_actor uuid, p_action text, p_type text, p_id text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 INSERT INTO adm_private.audit (actor_id, action, target_type, target_id, details) VALUES (p_actor, p_action, p_type, p_id, coalesce(p_details, '{}'::jsonb))
$$;

CREATE FUNCTION adm_private.user_modules_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'access', um.access) ORDER BY m.position, m.key), '[]'::jsonb)
 FROM adm_private.user_modules um JOIN adm_private.modules m ON m.key = um.module_key WHERE um.user_id = p_user
$$;

CREATE FUNCTION adm_private.user_json(u adm_private.users) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'isAdmin', u.is_admin, 'active', u.active,
  'mustChangePassword', u.must_change_password, 'revision', u.revision, 'createdAt', u.created_at,
  'updatedAt', u.updated_at, 'modules', adm_private.user_modules_json(u.id),
  'lastLoginAt', (SELECT max(created_at) FROM adm_private.sessions WHERE user_id = u.id))
$$;

-- Substitui os módulos do usuário pela lista recebida: [{"key":"precificacao","access":"write"}].
CREATE FUNCTION adm_private.replace_modules(p_user uuid, p_modules jsonb, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE item jsonb;
BEGIN
 IF p_modules IS NULL OR jsonb_typeof(p_modules) <> 'array' OR jsonb_array_length(p_modules) > 100 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Lista de módulos inválida.';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_modules) LOOP
  IF jsonb_typeof(item) <> 'object' OR NOT EXISTS (SELECT 1 FROM adm_private.modules WHERE key = item->>'key')
   OR item->>'access' IS NULL OR item->>'access' NOT IN ('read', 'write') THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Módulo ou nível de acesso inválido.';
  END IF;
 END LOOP;
 IF (SELECT count(DISTINCT e->>'key') FROM jsonb_array_elements(p_modules) e) <> jsonb_array_length(p_modules) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Módulo repetido na lista.';
 END IF;
 DELETE FROM adm_private.user_modules WHERE user_id = p_user
  AND module_key NOT IN (SELECT e->>'key' FROM jsonb_array_elements(p_modules) e);
 INSERT INTO adm_private.user_modules (user_id, module_key, access, granted_by)
 SELECT p_user, e->>'key', e->>'access', p_actor FROM jsonb_array_elements(p_modules) e
 ON CONFLICT (user_id, module_key) DO UPDATE SET access = EXCLUDED.access, granted_by = EXCLUDED.granted_by, granted_at = now()
 WHERE adm_private.user_modules.access IS DISTINCT FROM EXCLUDED.access;
END $$;

-- API: sessão ----------------------------------------------------------------------------
-- Executada pelo PostgREST antes de cada requisição (db-pre-request).
CREATE FUNCTION adm_api.check_session() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NOT adm_private.gateway_valid() AND adm_private.actor() IS NULL THEN
  RAISE SQLSTATE 'PT401' USING MESSAGE = 'Sessão inválida, expirada ou revogada.';
 END IF;
END $$;

-- Limite de tentativas: 15/s e 600/min no total; 10 a cada 15 min por e-mail (hash SHA-256).
CREATE FUNCTION adm_api.login_attempt(p_bucket text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE n integer;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 IF p_bucket IS NULL OR p_bucket !~ '^[a-f0-9]{64}$' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Identificador inválido.'; END IF;
 DELETE FROM adm_private.login_attempts WHERE bucket IN (SELECT bucket FROM adm_private.login_attempts
  WHERE started_at < now() - interval '15 minutes' AND bucket NOT IN ('global', 'global-s') LIMIT 100);
 INSERT INTO adm_private.login_attempts AS a VALUES ('global-s', now(), 1) ON CONFLICT (bucket) DO UPDATE SET
  started_at = CASE WHEN a.started_at < now() - interval '1 second' THEN now() ELSE a.started_at END,
  attempts = CASE WHEN a.started_at < now() - interval '1 second' THEN 1 ELSE a.attempts + 1 END RETURNING attempts INTO n;
 IF n > 15 THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Limite temporário de login. Aguarde.'; END IF;
 INSERT INTO adm_private.login_attempts AS a VALUES ('global', now(), 1) ON CONFLICT (bucket) DO UPDATE SET
  started_at = CASE WHEN a.started_at < now() - interval '1 minute' THEN now() ELSE a.started_at END,
  attempts = CASE WHEN a.started_at < now() - interval '1 minute' THEN 1 ELSE a.attempts + 1 END RETURNING attempts INTO n;
 IF n > 600 THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Limite temporário de login. Aguarde.'; END IF;
 INSERT INTO adm_private.login_attempts AS a VALUES (p_bucket, now(), 1) ON CONFLICT (bucket) DO UPDATE SET
  started_at = CASE WHEN a.started_at < now() - interval '15 minutes' THEN now() ELSE a.started_at END,
  attempts = CASE WHEN a.started_at < now() - interval '15 minutes' THEN 1 ELSE a.attempts + 1 END RETURNING attempts INTO n;
 IF n > 10 THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Muitas tentativas. Aguarde 15 minutos e tente novamente.'; END IF;
END $$;

-- Somente o backend (gateway) recebe o hash; a senha é conferida com bcrypt na Vercel.
CREATE FUNCTION adm_api.login_lookup(p_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r record; e text := lower(btrim(coalesce(p_email, '')));
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 SELECT id, password_hash INTO r FROM adm_private.users WHERE email = e AND active AND password_hash IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;
 RETURN jsonb_build_object('found', true, 'userId', r.id, 'hash', r.password_hash);
END $$;

-- Abre a sessão do usuário cujo id está no "sub" do JWT do gateway (após conferir a senha).
CREATE FUNCTION adm_api.open_session(p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.sessions;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 IF who IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND active) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Usuário sem acesso ao sistema.';
 END IF;
 IF p_expires_at IS NULL OR p_expires_at <= now() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Validade inválida.'; END IF;
 DELETE FROM adm_private.sessions WHERE id IN (SELECT id FROM adm_private.sessions WHERE expires_at < now() - interval '30 days' LIMIT 100);
 INSERT INTO adm_private.sessions (user_id, expires_at) VALUES (who, least(p_expires_at, now() + interval '12 hours')) RETURNING * INTO s;
 PERFORM adm_private.audit_log(who, 'login', 'session', s.id::text);
 RETURN jsonb_build_object('userId', who, 'sessionId', s.id, 'expiresAt', floor(extract(epoch FROM s.expires_at) * 1000)::bigint);
END $$;

-- Dados do usuário logado e os módulos que ele pode abrir (Admin: todos, com escrita).
CREATE FUNCTION adm_api.get_identity() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); u adm_private.users;
BEGIN
 SELECT * INTO u FROM adm_private.users WHERE id = who;
 RETURN jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'isAdmin', u.is_admin,
  'mustChangePassword', u.must_change_password,
  'modules', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'name', m.name, 'description', m.description,
    'available', m.available, 'access', CASE WHEN u.is_admin THEN 'write' ELSE um.access END) ORDER BY m.position, m.key), '[]'::jsonb)
   FROM adm_private.modules m LEFT JOIN adm_private.user_modules um ON um.module_key = m.key AND um.user_id = u.id
   WHERE u.is_admin OR um.user_id IS NOT NULL));
END $$;

CREATE FUNCTION adm_api.revoke_session() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); sid uuid := (adm_private.claims()->>'sid')::uuid;
BEGIN
 UPDATE adm_private.sessions SET revoked_at = now() WHERE id = sid AND user_id = who AND revoked_at IS NULL;
 PERFORM adm_private.audit_log(who, 'logout', 'session', sid::text);
END $$;

-- O backend confere a senha atual (login_lookup + bcrypt) antes de chamar esta função.
-- Encerra as outras sessões do usuário; a atual continua.
CREATE FUNCTION adm_api.change_own_password(p_password_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); sid uuid := (adm_private.claims()->>'sid')::uuid; u adm_private.users;
BEGIN
 IF p_password_hash IS NULL OR p_password_hash !~ '^\$2[aby]\$[0-9]{2}\$.{53}$' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Senha inválida.';
 END IF;
 UPDATE adm_private.users SET password_hash = p_password_hash, must_change_password = false,
  revision = revision + 1, updated_at = now() WHERE id = who RETURNING * INTO u;
 UPDATE adm_private.sessions SET revoked_at = now() WHERE user_id = who AND id <> sid AND revoked_at IS NULL;
 PERFORM adm_private.audit_log(who, 'account.password_change', 'user', who::text);
 RETURN jsonb_build_object('revision', u.revision);
END $$;

-- API: administração de usuários (somente Admin) ----------------------------------------
CREATE FUNCTION adm_api.list_modules() RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 RETURN QUERY SELECT jsonb_build_object('key', key, 'name', name, 'description', description, 'available', available)
  FROM adm_private.modules ORDER BY position, key;
END $$;

CREATE FUNCTION adm_api.list_users() RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 RETURN QUERY SELECT adm_private.user_json(u) FROM adm_private.users u ORDER BY u.active DESC, lower(u.name), u.id LIMIT 500;
END $$;

CREATE FUNCTION adm_api.create_user(p_email text, p_name text, p_password_hash text, p_is_admin boolean, p_modules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); u adm_private.users;
BEGIN
 IF p_password_hash IS NULL OR p_password_hash !~ '^\$2[aby]\$[0-9]{2}\$.{53}$' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Senha inválida.';
 END IF;
 BEGIN
  INSERT INTO adm_private.users (email, name, password_hash, is_admin)
  VALUES (lower(btrim(p_email)), btrim(p_name), p_password_hash, coalesce(p_is_admin, false)) RETURNING * INTO u;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe um usuário com este e-mail.';
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o nome e o e-mail.';
 END;
 PERFORM adm_private.replace_modules(u.id, coalesce(p_modules, '[]'::jsonb), who);
 PERFORM adm_private.audit_log(who, 'user.create', 'user', u.id::text,
  jsonb_build_object('email', u.email, 'isAdmin', u.is_admin, 'modules', adm_private.user_modules_json(u.id)));
 RETURN adm_private.user_json(u);
END $$;

-- Edição com conferência de revisão: se outra pessoa salvou antes, devolve 409.
CREATE FUNCTION adm_api.save_user(p_user_id uuid, p_revision integer, p_email text, p_name text, p_is_admin boolean, p_active boolean, p_modules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); old adm_private.users; u adm_private.users;
BEGIN
 SELECT * INTO old FROM adm_private.users WHERE id = p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Usuário não encontrado.'; END IF;
 IF p_revision IS DISTINCT FROM old.revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este usuário foi alterado por outra pessoa. Recarregue a lista e tente de novo.';
 END IF;
 IF p_user_id = who AND (p_is_admin IS DISTINCT FROM true OR p_active IS DISTINCT FROM true) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Você não pode tirar o seu próprio acesso de administrador nem se desativar.';
 END IF;
 BEGIN
  UPDATE adm_private.users SET email = lower(btrim(p_email)), name = btrim(p_name), is_admin = coalesce(p_is_admin, false),
   active = coalesce(p_active, false), revision = revision + 1, updated_at = now() WHERE id = p_user_id RETURNING * INTO u;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe um usuário com este e-mail.';
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o nome e o e-mail.';
 END;
 PERFORM adm_private.replace_modules(u.id, coalesce(p_modules, '[]'::jsonb), who);
 IF NOT u.active THEN
  UPDATE adm_private.sessions SET revoked_at = now() WHERE user_id = u.id AND revoked_at IS NULL;
 END IF;
 PERFORM adm_private.audit_log(who, 'user.update', 'user', u.id::text, jsonb_build_object(
  'before', jsonb_build_object('email', old.email, 'name', old.name, 'isAdmin', old.is_admin, 'active', old.active),
  'after', jsonb_build_object('email', u.email, 'name', u.name, 'isAdmin', u.is_admin, 'active', u.active),
  'modules', adm_private.user_modules_json(u.id)));
 RETURN adm_private.user_json(u);
END $$;

-- Senha provisória definida pelo Admin: o usuário troca no próximo acesso.
CREATE FUNCTION adm_api.reset_user_password(p_user_id uuid, p_password_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); u adm_private.users;
BEGIN
 IF p_user_id = who THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Para trocar a sua senha, use Minha conta.'; END IF;
 IF p_password_hash IS NULL OR p_password_hash !~ '^\$2[aby]\$[0-9]{2}\$.{53}$' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Senha inválida.';
 END IF;
 UPDATE adm_private.users SET password_hash = p_password_hash, must_change_password = true,
  revision = revision + 1, updated_at = now() WHERE id = p_user_id RETURNING * INTO u;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Usuário não encontrado.'; END IF;
 UPDATE adm_private.sessions SET revoked_at = now() WHERE user_id = u.id AND revoked_at IS NULL;
 PERFORM adm_private.audit_log(who, 'user.password_reset', 'user', u.id::text);
 RETURN adm_private.user_json(u);
END $$;

-- Permissões ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA adm_api TO adm_authenticated, adm_identity_gateway, adm_anonymous;
GRANT EXECUTE ON FUNCTION adm_api.check_session() TO adm_authenticated, adm_identity_gateway, adm_anonymous;
GRANT EXECUTE ON FUNCTION adm_api.login_attempt(text), adm_api.login_lookup(text), adm_api.open_session(timestamptz)
 TO adm_identity_gateway;
GRANT EXECUTE ON FUNCTION adm_api.get_identity(), adm_api.revoke_session(), adm_api.change_own_password(text),
 adm_api.list_modules(), adm_api.list_users(), adm_api.create_user(text, text, text, boolean, jsonb),
 adm_api.save_user(uuid, integer, text, text, boolean, boolean, jsonb), adm_api.reset_user_password(uuid, text)
 TO adm_authenticated;

-- Controle das migrações aplicadas.
CREATE TABLE adm_private.schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO adm_private.schema_migrations (version) VALUES ('001_base');

NOTIFY pgrst, 'reload schema';
COMMIT;
