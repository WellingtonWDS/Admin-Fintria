-- Fase 11a — Verificação em duas etapas (código TOTP de aplicativo autenticador).
--  • user_mfa: segredo TOTP cifrado no servidor (server/vault.js, com VAULT_KEY), último passo
--    de 30 s aceito (o mesmo código não vale duas vezes) e códigos de recuperação (só o SHA-256).
--  • sessions.mfa_at: a sessão passou pela segunda etapa.
--  • security_settings.mfa_enforced: com a exigência ligada, administradores e quem tem o módulo
--    Apoio (cofre de senhas) só usam o sistema depois de ativar a verificação; até lá, só a
--    própria conta funciona (has_module, require_module e require_admin recusam).
--  • open_session (login só com senha) passa a recusar quem tem a verificação ativa: a sessão
--    dessas pessoas só abre por mfa_open_session, depois do código.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.sessions ADD COLUMN mfa_at timestamptz;

CREATE TABLE adm_private.user_mfa (
 user_id uuid PRIMARY KEY REFERENCES adm_private.users ON DELETE CASCADE,
 secret text CHECK (secret IS NULL OR (length(secret) <= 300 AND secret ~ '^[A-Za-z0-9_-]{1,40}:[A-Za-z0-9_.-]+$')),
 enabled_at timestamptz,
 last_step bigint NOT NULL DEFAULT 0,
 recovery text[] NOT NULL DEFAULT '{}' CHECK (cardinality(recovery) <= 20),
 pending_secret text CHECK (pending_secret IS NULL OR (length(pending_secret) <= 300 AND pending_secret ~ '^[A-Za-z0-9_-]{1,40}:[A-Za-z0-9_.-]+$')),
 pending_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((enabled_at IS NULL) = (secret IS NULL))
);
ALTER TABLE adm_private.user_mfa ENABLE ROW LEVEL SECURITY;

CREATE TABLE adm_private.security_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 mfa_enforced boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
INSERT INTO adm_private.security_settings (id) VALUES (true);
ALTER TABLE adm_private.security_settings ENABLE ROW LEVEL SECURITY;

-- Quem precisa da verificação: administradores e quem tem o módulo Apoio (cofre de senhas).
CREATE FUNCTION adm_private.mfa_required(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.users u WHERE u.id = p_user AND (u.is_admin OR EXISTS (
  SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = 'apoio')))
$$;

CREATE FUNCTION adm_private.mfa_enforced() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((SELECT mfa_enforced FROM adm_private.security_settings WHERE id), false)
$$;

-- A sessão atual passou pela segunda etapa?
CREATE FUNCTION adm_private.session_mfa() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE sid uuid;
BEGIN
 BEGIN sid := (adm_private.claims()->>'sid')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 RETURN EXISTS (SELECT 1 FROM adm_private.sessions WHERE id = sid AND mfa_at IS NOT NULL);
END $$;

-- Bloqueio: exigência ligada, a pessoa precisa da verificação e a sessão não passou por ela.
CREATE FUNCTION adm_private.mfa_blocked() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.actor() IS NOT NULL AND adm_private.mfa_enforced()
  AND adm_private.mfa_required(adm_private.actor()) AND NOT adm_private.session_mfa()
$$;

CREATE OR REPLACE FUNCTION adm_private.has_module(p_key text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.users u WHERE u.id = adm_private.actor() AND (u.is_admin OR EXISTS (
  SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = p_key
  AND (NOT p_write OR m.access = 'write')))) AND NOT adm_private.mfa_blocked()
$$;

CREATE OR REPLACE FUNCTION adm_private.require_module(p_key text, p_write boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF adm_private.mfa_blocked() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Ative a verificação em duas etapas em Minha conta para continuar.';
 END IF;
 IF NOT adm_private.has_module(p_key, p_write) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = CASE WHEN p_write THEN 'Você não tem permissão para alterar este módulo.' ELSE 'Módulo não liberado para você.' END;
 END IF;
 RETURN who;
END $$;

CREATE OR REPLACE FUNCTION adm_private.require_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND is_admin) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Somente administradores podem fazer isso.';
 END IF;
 IF adm_private.mfa_blocked() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Ative a verificação em duas etapas em Minha conta para continuar.';
 END IF;
 RETURN who;
END $$;

-- Login só com senha: recusado para quem tem a verificação ativa.
CREATE OR REPLACE FUNCTION adm_api.open_session(p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.sessions;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 IF who IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND active) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Usuário sem acesso ao sistema.';
 END IF;
 IF EXISTS (SELECT 1 FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Informe o código de verificação.';
 END IF;
 IF p_expires_at IS NULL OR p_expires_at <= now() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Validade inválida.'; END IF;
 DELETE FROM adm_private.sessions WHERE id IN (SELECT id FROM adm_private.sessions WHERE expires_at < now() - interval '30 days' LIMIT 100);
 INSERT INTO adm_private.sessions (user_id, expires_at) VALUES (who, least(p_expires_at, now() + interval '12 hours')) RETURNING * INTO s;
 PERFORM adm_private.audit_log(who, 'login', 'session', s.id::text);
 RETURN jsonb_build_object('userId', who, 'sessionId', s.id, 'expiresAt', floor(extract(epoch FROM s.expires_at) * 1000)::bigint);
END $$;

-- Login, depois da senha: diz se a pessoa tem a verificação e entrega o segredo cifrado ao backend.
CREATE FUNCTION adm_api.mfa_login_lookup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; m adm_private.user_mfa;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('enabled', false); END IF;
 RETURN jsonb_build_object('enabled', true, 'secret', m.secret, 'lastStep', m.last_step);
END $$;

-- Consome o código (passo TOTP conferido no backend, maior que o último aceito) ou um código de
-- recuperação (SHA-256) e abre a sessão já verificada. Tudo na mesma transação.
CREATE FUNCTION adm_api.mfa_open_session(p_expires_at timestamptz, p_step bigint, p_recovery text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; m adm_private.user_mfa; s adm_private.sessions; via text;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 IF who IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND active) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Usuário sem acesso ao sistema.';
 END IF;
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Verificação em duas etapas não ativada.'; END IF;
 IF p_step IS NOT NULL THEN
  IF p_step <= m.last_step THEN RAISE SQLSTATE 'PT401' USING MESSAGE = 'Código já usado. Espere o próximo código do aplicativo.'; END IF;
  UPDATE adm_private.user_mfa SET last_step = p_step, updated_at = now() WHERE user_id = who;
  via := 'aplicativo';
 ELSIF p_recovery ~ '^[a-f0-9]{64}$' AND p_recovery = ANY (m.recovery) THEN
  UPDATE adm_private.user_mfa SET recovery = array_remove(recovery, p_recovery), updated_at = now() WHERE user_id = who;
  via := 'recuperação';
 ELSE
  RAISE SQLSTATE 'PT401' USING MESSAGE = 'Código inválido.';
 END IF;
 IF p_expires_at IS NULL OR p_expires_at <= now() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Validade inválida.'; END IF;
 DELETE FROM adm_private.sessions WHERE id IN (SELECT id FROM adm_private.sessions WHERE expires_at < now() - interval '30 days' LIMIT 100);
 INSERT INTO adm_private.sessions (user_id, expires_at, mfa_at) VALUES (who, least(p_expires_at, now() + interval '12 hours'), now()) RETURNING * INTO s;
 PERFORM adm_private.audit_log(who, 'login', 'session', s.id::text, jsonb_build_object('mfa', via));
 RETURN jsonb_build_object('userId', who, 'sessionId', s.id, 'expiresAt', floor(extract(epoch FROM s.expires_at) * 1000)::bigint,
  'recoveryLeft', (SELECT cardinality(recovery) FROM adm_private.user_mfa WHERE user_id = who));
END $$;

-- Situação da própria conta.
CREATE FUNCTION adm_private.mfa_status_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object(
  'enabled', m.enabled_at IS NOT NULL, 'enabledAt', m.enabled_at,
  'recoveryLeft', coalesce(cardinality(m.recovery), 0) * (CASE WHEN m.enabled_at IS NULL THEN 0 ELSE 1 END),
  'required', adm_private.mfa_required(p_user), 'enforced', adm_private.mfa_enforced(),
  'sessionVerified', adm_private.session_mfa(),
  'setupRequired', adm_private.mfa_enforced() AND adm_private.mfa_required(p_user) AND NOT adm_private.session_mfa())
 FROM (SELECT 1) x LEFT JOIN adm_private.user_mfa m ON m.user_id = p_user
$$;

CREATE FUNCTION adm_api.mfa_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.mfa_status_json(adm_private.require_actor())
$$;

-- Início da ativação: o backend gera o segredo, cifra e guarda aqui por 15 minutos.
CREATE FUNCTION adm_api.mfa_setup_start(p_secret text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF EXISTS (SELECT 1 FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'A verificação em duas etapas já está ativa.';
 END IF;
 INSERT INTO adm_private.user_mfa (user_id, pending_secret, pending_at) VALUES (who, p_secret, now())
 ON CONFLICT (user_id) DO UPDATE SET pending_secret = p_secret, pending_at = now(), updated_at = now();
END $$;

CREATE FUNCTION adm_api.mfa_pending() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); m adm_private.user_mfa;
BEGIN
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NULL AND pending_secret IS NOT NULL
  AND pending_at > now() - interval '15 minutes';
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ativação expirou. Comece de novo.'; END IF;
 RETURN jsonb_build_object('secret', m.pending_secret);
END $$;

-- Conclui a ativação (o backend conferiu o código com o segredo pendente). A sessão atual passa a
-- contar como verificada.
CREATE FUNCTION adm_api.mfa_enable(p_step bigint, p_recovery text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); m adm_private.user_mfa;
BEGIN
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who FOR UPDATE;
 IF NOT FOUND OR m.enabled_at IS NOT NULL OR m.pending_secret IS NULL OR m.pending_at <= now() - interval '15 minutes' THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ativação expirou. Comece de novo.';
 END IF;
 IF p_step IS NULL OR p_step <= 0 OR cardinality(p_recovery) <> 10
  OR EXISTS (SELECT 1 FROM unnest(p_recovery) r WHERE r !~ '^[a-f0-9]{64}$') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados de ativação inválidos.';
 END IF;
 UPDATE adm_private.user_mfa SET secret = m.pending_secret, enabled_at = now(), last_step = p_step, recovery = p_recovery,
  pending_secret = NULL, pending_at = NULL, updated_at = now() WHERE user_id = who;
 UPDATE adm_private.sessions SET mfa_at = now() WHERE id = (adm_private.claims()->>'sid')::uuid AND user_id = who;
 PERFORM adm_private.audit_log(who, 'mfa.enable', 'user', who::text);
 RETURN adm_private.mfa_status_json(who);
END $$;

-- Para conferir um código da própria conta (novos códigos de recuperação, desativar).
CREATE FUNCTION adm_api.mfa_secret() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); m adm_private.user_mfa;
BEGIN
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A verificação em duas etapas não está ativa.'; END IF;
 RETURN jsonb_build_object('secret', m.secret, 'lastStep', m.last_step);
END $$;

CREATE FUNCTION adm_api.mfa_new_recovery(p_step bigint, p_recovery text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); m adm_private.user_mfa;
BEGIN
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A verificação em duas etapas não está ativa.'; END IF;
 IF p_step IS NULL OR p_step <= m.last_step THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Código já usado. Espere o próximo código do aplicativo.'; END IF;
 IF cardinality(p_recovery) <> 10 OR EXISTS (SELECT 1 FROM unnest(p_recovery) r WHERE r !~ '^[a-f0-9]{64}$') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Códigos inválidos.';
 END IF;
 UPDATE adm_private.user_mfa SET recovery = p_recovery, last_step = p_step, updated_at = now() WHERE user_id = who;
 PERFORM adm_private.audit_log(who, 'mfa.recovery', 'user', who::text);
 RETURN adm_private.mfa_status_json(who);
END $$;

CREATE FUNCTION adm_api.mfa_disable(p_step bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); m adm_private.user_mfa;
BEGIN
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A verificação em duas etapas não está ativa.'; END IF;
 IF adm_private.mfa_enforced() AND adm_private.mfa_required(who) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'A verificação em duas etapas é obrigatória para o seu acesso e não pode ser desativada.';
 END IF;
 IF p_step IS NULL OR p_step <= m.last_step THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Código já usado. Espere o próximo código do aplicativo.'; END IF;
 DELETE FROM adm_private.user_mfa WHERE user_id = who;
 PERFORM adm_private.audit_log(who, 'mfa.disable', 'user', who::text);
 RETURN adm_private.mfa_status_json(who);
END $$;

-- Administração: situação de cada pessoa, exigência e redefinição (celular perdido).
CREATE FUNCTION adm_api.security_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 RETURN jsonb_build_object(
  'enforced', adm_private.mfa_enforced(),
  'updatedAt', (SELECT updated_at FROM adm_private.security_settings WHERE id),
  'updatedBy', (SELECT u.name FROM adm_private.security_settings s JOIN adm_private.users u ON u.id = s.updated_by WHERE s.id),
  'mineEnabled', EXISTS (SELECT 1 FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL),
  'users', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'active', u.active,
     'required', adm_private.mfa_required(u.id), 'enabled', m.enabled_at IS NOT NULL, 'enabledAt', m.enabled_at,
     'recoveryLeft', CASE WHEN m.enabled_at IS NULL THEN 0 ELSE cardinality(m.recovery) END) ORDER BY lower(u.name))
   FROM adm_private.users u LEFT JOIN adm_private.user_mfa m ON m.user_id = u.id), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.security_save(p_enforced boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 IF p_enforced IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe se a verificação é obrigatória.'; END IF;
 IF p_enforced AND NOT EXISTS (SELECT 1 FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Ative a sua verificação em duas etapas (Minha conta) antes de exigir da equipe.';
 END IF;
 UPDATE adm_private.security_settings SET mfa_enforced = p_enforced, updated_at = now(), updated_by = who WHERE id;
 PERFORM adm_private.audit_log(who, 'security.mfa_enforced', 'security', 'mfa', jsonb_build_object('enforced', p_enforced));
 RETURN adm_api.security_get();
END $$;

-- Remove a verificação de outra pessoa (ela ativa de novo no próximo acesso) e encerra as sessões dela.
CREATE FUNCTION adm_api.mfa_reset(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin();
BEGIN
 IF p_user IS NULL OR p_user = who THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Para a sua própria conta, use Minha conta.'; END IF;
 IF NOT EXISTS (SELECT 1 FROM adm_private.user_mfa WHERE user_id = p_user AND enabled_at IS NOT NULL) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Esta pessoa não tem a verificação em duas etapas ativa.';
 END IF;
 DELETE FROM adm_private.user_mfa WHERE user_id = p_user;
 UPDATE adm_private.sessions SET revoked_at = now() WHERE user_id = p_user AND revoked_at IS NULL;
 PERFORM adm_private.audit_log(who, 'mfa.reset', 'user', p_user::text);
 RETURN adm_api.security_get();
END $$;

-- Identidade com a situação da verificação (a interface leva quem precisa ativar para Minha conta).
CREATE OR REPLACE FUNCTION adm_api.get_identity() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); u adm_private.users;
BEGIN
 SELECT * INTO u FROM adm_private.users WHERE id = who;
 RETURN jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'isAdmin', u.is_admin,
  'mustChangePassword', u.must_change_password,
  'mfa', adm_private.mfa_status_json(who),
  'modules', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'name', m.name, 'description', m.description,
    'available', m.available, 'access', CASE WHEN u.is_admin THEN 'write' ELSE um.access END) ORDER BY m.position, m.key), '[]'::jsonb)
   FROM adm_private.modules m LEFT JOIN adm_private.user_modules um ON um.module_key = m.key AND um.user_id = u.id
   WHERE u.is_admin OR um.user_id IS NOT NULL));
END $$;

REVOKE ALL ON FUNCTION adm_private.mfa_required(uuid), adm_private.mfa_enforced(), adm_private.session_mfa(),
 adm_private.mfa_blocked(), adm_private.mfa_status_json(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION adm_api.mfa_login_lookup(), adm_api.mfa_open_session(timestamptz, bigint, text), adm_api.mfa_status(),
 adm_api.mfa_setup_start(text), adm_api.mfa_pending(), adm_api.mfa_enable(bigint, text[]), adm_api.mfa_secret(),
 adm_api.mfa_new_recovery(bigint, text[]), adm_api.mfa_disable(bigint), adm_api.security_get(), adm_api.security_save(boolean),
 adm_api.mfa_reset(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.mfa_login_lookup(), adm_api.mfa_open_session(timestamptz, bigint, text) TO adm_identity_gateway;
GRANT EXECUTE ON FUNCTION adm_api.mfa_status(), adm_api.mfa_setup_start(text), adm_api.mfa_pending(), adm_api.mfa_enable(bigint, text[]),
 adm_api.mfa_secret(), adm_api.mfa_new_recovery(bigint, text[]), adm_api.mfa_disable(bigint), adm_api.security_get(),
 adm_api.security_save(boolean), adm_api.mfa_reset(uuid) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('020_duas_etapas');
NOTIFY pgrst, 'reload schema';
COMMIT;
