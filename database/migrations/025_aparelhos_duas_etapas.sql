-- Correção da Fase 14a: redefinir (Admin) ou desligar (a própria pessoa) a verificação em duas
-- etapas também desconecta os computadores com o aplicativo de tempo. Antes, o aparelho
-- continuava abrindo sessões marcadas como verificadas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE FUNCTION adm_private.user_mfa_devices_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF OLD.enabled_at IS NOT NULL THEN
  PERFORM adm_private.devices_revoke(OLD.user_id, 'verificação desligada');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER user_mfa_devices_revoke AFTER DELETE ON adm_private.user_mfa
 FOR EACH ROW EXECUTE FUNCTION adm_private.user_mfa_devices_revoke();

INSERT INTO adm_private.schema_migrations (version) VALUES ('025_aparelhos_duas_etapas');
NOTIFY pgrst, 'reload schema';
COMMIT;
