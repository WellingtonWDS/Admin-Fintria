-- 047: tela de saúde do sistema (só administrador).
-- Cada chamada do n8n ao sistema grava a hora da última execução daquela ação; a tela compara com o
-- horário esperado de cada fluxo. system_health devolve também as migrações aplicadas e a fila de avisos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.integration_heartbeats (
 action text PRIMARY KEY CHECK (action IN ('ping', 'lookup', 'communication', 'digest', 'lead', 'flush', 'driveJobs', 'driveDone', 'reminders')),
 last_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE adm_private.integration_heartbeats ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION adm_api.int_heartbeat(p_action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 IF p_action NOT IN ('ping', 'lookup', 'communication', 'digest', 'lead', 'flush', 'driveJobs', 'driveDone', 'reminders') THEN RETURN; END IF;
 INSERT INTO adm_private.integration_heartbeats (action, last_at) VALUES (p_action, now())
 ON CONFLICT (action) DO UPDATE SET last_at = excluded.last_at;
END $$;
GRANT EXECUTE ON FUNCTION adm_api.int_heartbeat(text) TO adm_identity_gateway;

CREATE FUNCTION adm_api.system_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 RETURN jsonb_build_object(
  'now', now(),
  'migrations', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM adm_private.schema_migrations),
  'heartbeats', (SELECT coalesce(jsonb_object_agg(action, last_at), '{}'::jsonb) FROM adm_private.integration_heartbeats),
  'outbox', (SELECT jsonb_build_object(
    'pending', count(*) FILTER (WHERE state = 'pendente'),
    'stuck', count(*) FILTER (WHERE state = 'pendente' AND next_try < now() - interval '30 minutes'),
    'oldestStuck', min(created_at) FILTER (WHERE state = 'pendente' AND next_try < now() - interval '30 minutes'),
    'failed7d', count(*) FILTER (WHERE state IN ('falhou', 'expirado') AND created_at > now() - interval '7 days'),
    'lastError', (SELECT last_error FROM adm_private.outbox WHERE last_error <> '' ORDER BY coalesce(sent_at, next_try) DESC LIMIT 1)
   ) FROM adm_private.outbox)
 );
END $$;
GRANT EXECUTE ON FUNCTION adm_api.system_health() TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('047_saude_do_sistema');
NOTIFY pgrst, 'reload schema';
COMMIT;
