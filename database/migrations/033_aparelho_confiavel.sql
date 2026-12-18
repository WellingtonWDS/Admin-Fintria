-- Verificação em duas etapas: o código é pedido uma vez a cada 7 dias em cada aparelho.
-- Depois do código certo, o navegador recebe um cookie (só o hash fica aqui). Com ele, o login
-- só pede a senha até 7 dias depois do código. Aparelho novo, cookie apagado, verificação
-- desativada, refeita ou redefinida pelo administrador: pede o código de novo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.mfa_trusted (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 -- Ativação da verificação em vigor quando o código foi informado (ativar de novo invalida).
 mfa_enabled_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL
);
CREATE INDEX mfa_trusted_user ON adm_private.mfa_trusted (user_id, expires_at);

-- Guarda o aparelho logo depois de um login com código (sessão verificada no último minuto).
CREATE FUNCTION adm_api.mfa_trust_device(p_token_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; m adm_private.user_mfa;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 SELECT * INTO m FROM adm_private.user_mfa WHERE user_id = who AND enabled_at IS NOT NULL;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM adm_private.sessions WHERE user_id = who AND revoked_at IS NULL
   AND mfa_at > now() - interval '1 minute') THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Informe o código de verificação.';
 END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Aparelho inválido.'; END IF;
 DELETE FROM adm_private.mfa_trusted WHERE user_id = who AND (expires_at < now() OR mfa_enabled_at <> m.enabled_at);
 INSERT INTO adm_private.mfa_trusted (token_hash, user_id, mfa_enabled_at, expires_at)
 VALUES (p_token_hash, who, m.enabled_at, now() + interval '7 days');
END $$;

-- Login pela senha num aparelho guardado: abre a sessão já verificada, ou devolve NULL (pedir o código).
CREATE FUNCTION adm_api.mfa_trusted_session(p_expires_at timestamptz, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid; s adm_private.sessions;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 BEGIN who := (adm_private.claims()->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN who := NULL; END;
 IF who IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = who AND active) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Usuário sem acesso ao sistema.';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM adm_private.mfa_trusted t JOIN adm_private.user_mfa m ON m.user_id = t.user_id
   WHERE t.token_hash = p_token_hash AND t.user_id = who AND t.expires_at > now() AND m.enabled_at = t.mfa_enabled_at) THEN
  RETURN NULL;
 END IF;
 IF p_expires_at IS NULL OR p_expires_at <= now() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Validade inválida.'; END IF;
 INSERT INTO adm_private.sessions (user_id, expires_at, mfa_at) VALUES (who, least(p_expires_at, now() + interval '12 hours'), now()) RETURNING * INTO s;
 PERFORM adm_private.audit_log(who, 'login', 'session', s.id::text, jsonb_build_object('mfa', 'aparelho guardado'));
 RETURN jsonb_build_object('userId', who, 'sessionId', s.id, 'expiresAt', floor(extract(epoch FROM s.expires_at) * 1000)::bigint);
END $$;

REVOKE ALL ON FUNCTION adm_api.mfa_trust_device(text), adm_api.mfa_trusted_session(timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.mfa_trust_device(text), adm_api.mfa_trusted_session(timestamptz, text) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('033_aparelho_confiavel');
NOTIFY pgrst, 'reload schema';
COMMIT;
