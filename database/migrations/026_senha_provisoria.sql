-- Senha provisória: enquanto a pessoa não troca a senha recebida, o banco só aceita ler a
-- própria identidade, trocar a senha e sair. Antes, só a tela bloqueava; chamando a API
-- direto, dava para usar o sistema com a senha provisória.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Sessão válida, com ou sem senha provisória (só para as três funções abaixo).
CREATE FUNCTION adm_private.require_actor_any() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.actor();
BEGIN
 IF who IS NULL THEN RAISE SQLSTATE 'PT401' USING MESSAGE = 'Sessão inválida, expirada ou revogada.'; END IF;
 RETURN who;
END $$;

CREATE OR REPLACE FUNCTION adm_private.require_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor_any();
BEGIN
 IF (SELECT must_change_password FROM adm_private.users WHERE id = who) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Troque a senha provisória em Minha conta antes de continuar.';
 END IF;
 RETURN who;
END $$;

CREATE OR REPLACE FUNCTION adm_api.get_identity() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor_any(); u adm_private.users;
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

CREATE OR REPLACE FUNCTION adm_api.revoke_session() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor_any(); sid uuid := (adm_private.claims()->>'sid')::uuid;
BEGIN
 UPDATE adm_private.sessions SET revoked_at = now() WHERE id = sid AND user_id = who AND revoked_at IS NULL;
 PERFORM adm_private.audit_log(who, 'logout', 'session', sid::text);
END $$;

CREATE OR REPLACE FUNCTION adm_api.change_own_password(p_password_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor_any(); sid uuid := (adm_private.claims()->>'sid')::uuid; u adm_private.users;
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

INSERT INTO adm_private.schema_migrations (version) VALUES ('026_senha_provisoria');
NOTIFY pgrst, 'reload schema';
COMMIT;
