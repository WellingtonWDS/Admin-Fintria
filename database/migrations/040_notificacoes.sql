-- 040: notificações dentro do sistema (sino na barra lateral).
-- Todo aviso que o sistema gera para alguém (adm_private.notify: tarefa atribuída ou reaberta, e-mail
-- recebido, proposta, contrato, implantação, CRM, documentos, relatórios, ficha de handoff) também fica
-- guardado para a pessoa ver no sistema e marcar como lida. Não há exclusão.
-- A preferência "avisos por e-mail" continua valendo só para o e-mail (fila do n8n).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.user_notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind ~ '^[a-z_]+\.[a-z_]+$'),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz
);
CREATE INDEX user_notifications_user ON adm_private.user_notifications (user_id, id DESC);
CREATE INDEX user_notifications_unread ON adm_private.user_notifications (user_id) WHERE read_at IS NULL;
ALTER TABLE adm_private.user_notifications ENABLE ROW LEVEL SECURITY;

-- Igual à versão da migração 009, mais a notificação no sistema (antes da preferência de e-mail).
CREATE OR REPLACE FUNCTION adm_private.notify(p_user uuid, p_kind text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF p_user IS NULL OR p_user = adm_private.actor() THEN RETURN; END IF;
 IF NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = p_user AND active) THEN RETURN; END IF;
 -- A ficha inteira só serve ao e-mail.
 INSERT INTO adm_private.user_notifications (user_id, kind, payload) VALUES (p_user, p_kind, p_payload - 'doc');
 IF EXISTS (SELECT 1 FROM adm_private.notification_prefs WHERE user_id = p_user AND NOT events) THEN RETURN; END IF;
 INSERT INTO adm_private.outbox (kind, user_id, payload) VALUES (p_kind, p_user, p_payload);
END $$;

-- Quantas não lidas (o contador do sino).
CREATE FUNCTION adm_api.notifications_unread() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT count(*)::integer FROM adm_private.user_notifications WHERE user_id = adm_private.require_actor() AND read_at IS NULL
$$;

-- Lista da pessoa, das mais novas para as mais antigas, em páginas (p_before = id da última já mostrada).
CREATE FUNCTION adm_api.notifications_list(p_before bigint, p_limit integer, p_unread boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); lim integer := least(greatest(coalesce(p_limit, 30), 1), 100);
BEGIN
 RETURN jsonb_build_object(
  'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'type', n.kind, 'data', n.payload, 'createdAt', n.created_at, 'readAt', n.read_at) ORDER BY n.id DESC)
   FROM (SELECT * FROM adm_private.user_notifications WHERE user_id = who AND (p_before IS NULL OR id < p_before)
    AND (NOT coalesce(p_unread, false) OR read_at IS NULL) ORDER BY id DESC LIMIT lim + 1) n), '[]'::jsonb),
  'unread', (SELECT count(*) FROM adm_private.user_notifications WHERE user_id = who AND read_at IS NULL));
END $$;

-- Marca como lidas as indicadas (nulo = todas). Só as da própria pessoa. Devolve as não lidas que sobram.
CREATE FUNCTION adm_api.notifications_read(p_ids bigint[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF p_ids IS NOT NULL AND cardinality(p_ids) > 200 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Muitas notificações de uma vez.'; END IF;
 UPDATE adm_private.user_notifications SET read_at = now()
 WHERE user_id = who AND read_at IS NULL AND (p_ids IS NULL OR id = ANY (p_ids));
 RETURN (SELECT count(*) FROM adm_private.user_notifications WHERE user_id = who AND read_at IS NULL);
END $$;

REVOKE ALL ON FUNCTION adm_api.notifications_unread(), adm_api.notifications_list(bigint, integer, boolean), adm_api.notifications_read(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.notifications_unread(), adm_api.notifications_list(bigint, integer, boolean), adm_api.notifications_read(bigint[])
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('040_notificacoes');
NOTIFY pgrst, 'reload schema';
COMMIT;
