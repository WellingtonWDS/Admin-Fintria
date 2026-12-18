-- Aparelhos lembrados da verificação em duas etapas (033): a pessoa vê quantos são e pode
-- esquecer todos em Minha conta; trocar a senha (a própria ou a provisória dada pelo
-- administrador) também esquece todos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE OR REPLACE FUNCTION adm_private.mfa_status_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object(
  'enabled', m.enabled_at IS NOT NULL, 'enabledAt', m.enabled_at,
  'recoveryLeft', coalesce(cardinality(m.recovery), 0) * (CASE WHEN m.enabled_at IS NULL THEN 0 ELSE 1 END),
  'required', adm_private.mfa_required(p_user), 'enforced', adm_private.mfa_enforced(),
  'sessionVerified', adm_private.session_mfa(),
  'setupRequired', adm_private.mfa_enforced() AND adm_private.mfa_required(p_user) AND NOT adm_private.session_mfa(),
  'trustedDevices', (SELECT count(*) FROM adm_private.mfa_trusted t WHERE t.user_id = p_user AND t.expires_at > now()
   AND t.mfa_enabled_at = m.enabled_at))
 FROM (SELECT 1) x LEFT JOIN adm_private.user_mfa m ON m.user_id = p_user
$$;

CREATE FUNCTION adm_api.mfa_forget_devices() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); n integer;
BEGIN
 DELETE FROM adm_private.mfa_trusted WHERE user_id = who;
 GET DIAGNOSTICS n = ROW_COUNT;
 PERFORM adm_private.audit_log(who, 'mfa.forget_devices', 'user', who::text, jsonb_build_object('count', n));
 RETURN adm_private.mfa_status_json(who);
END $$;

CREATE FUNCTION adm_private.mfa_trusted_forget() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 DELETE FROM adm_private.mfa_trusted WHERE user_id = NEW.id;
 RETURN NULL;
END $$;
CREATE TRIGGER users_password_forget_devices AFTER UPDATE OF password_hash ON adm_private.users
 FOR EACH ROW WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash) EXECUTE FUNCTION adm_private.mfa_trusted_forget();

REVOKE ALL ON FUNCTION adm_api.mfa_forget_devices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.mfa_forget_devices() TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('034_esquecer_aparelhos');
NOTIFY pgrst, 'reload schema';
COMMIT;
