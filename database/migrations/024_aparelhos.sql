-- Fase 14a — Aplicativo de tempo na área de trabalho: acesso por aparelho.
--  • devices: cada computador com o aplicativo instalado. O aparelho guarda uma chave longa
--    (o banco só tem o SHA-256) e com ela abre sessões curtas (12 h), como o login no navegador.
--    A chave é revogada em Minha conta, ao sair do aplicativo, ao trocar a senha e quando a
--    pessoa é desativada.
--  • sessions.device_id: sessão aberta por um aparelho.
--  • time_sessions.client_id: períodos registrados no aplicativo sem internet, enviados depois
--    (time_sync). O mesmo período nunca entra duas vezes e a parte que coincide com tempo já
--    registrado é descartada.
--  • device_notices: lembretes de tempo (Fase 9c) entregues ao aplicativo como aviso do sistema.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
 platform text NOT NULL DEFAULT '' CHECK (length(platform) <= 40),
 app_version text NOT NULL DEFAULT '' CHECK (length(app_version) <= 40),
 token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 mfa_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 revoked_reason text CHECK (revoked_reason IS NULL OR length(revoked_reason) <= 60)
);
CREATE INDEX devices_user ON adm_private.devices (user_id) WHERE revoked_at IS NULL;
ALTER TABLE adm_private.devices ENABLE ROW LEVEL SECURITY;

ALTER TABLE adm_private.sessions ADD COLUMN device_id uuid REFERENCES adm_private.devices ON DELETE CASCADE;
CREATE INDEX sessions_device ON adm_private.sessions (device_id) WHERE device_id IS NOT NULL AND revoked_at IS NULL;

ALTER TABLE adm_private.time_sessions ADD COLUMN client_id uuid;
CREATE UNIQUE INDEX time_sessions_client ON adm_private.time_sessions (user_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE adm_private.device_notices (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 device_id uuid NOT NULL REFERENCES adm_private.devices ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('sem_cronometro', 'cronometro_longo', 'fechar_dia')),
 name text NOT NULL DEFAULT '',
 data jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_notices_device ON adm_private.device_notices (device_id, id);
ALTER TABLE adm_private.device_notices ENABLE ROW LEVEL SECURITY;

-- Revoga os aparelhos (e as sessões abertas por eles).
CREATE FUNCTION adm_private.devices_revoke(p_user uuid, p_reason text, p_device uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE n integer;
BEGIN
 UPDATE adm_private.devices SET revoked_at = now(), revoked_reason = p_reason
 WHERE user_id = p_user AND revoked_at IS NULL AND (p_device IS NULL OR id = p_device);
 GET DIAGNOSTICS n = ROW_COUNT;
 UPDATE adm_private.sessions s SET revoked_at = now() FROM adm_private.devices d
 WHERE s.device_id = d.id AND d.user_id = p_user AND (p_device IS NULL OR d.id = p_device) AND s.revoked_at IS NULL;
 DELETE FROM adm_private.device_notices n USING adm_private.devices d
 WHERE n.device_id = d.id AND d.user_id = p_user AND (p_device IS NULL OR d.id = p_device);
 RETURN n;
END $$;

-- Senha trocada (pela pessoa ou pelo Admin) ou pessoa desativada: os aparelhos precisam entrar de novo.
CREATE FUNCTION adm_private.users_devices_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
  PERFORM adm_private.devices_revoke(NEW.id, 'senha trocada');
 ELSIF OLD.active AND NOT NEW.active THEN
  PERFORM adm_private.devices_revoke(NEW.id, 'pessoa desativada');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER users_devices_revoke AFTER UPDATE OF password_hash, active ON adm_private.users
 FOR EACH ROW EXECUTE FUNCTION adm_private.users_devices_revoke();

CREATE FUNCTION adm_private.device_json(d adm_private.devices, p_current uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', d.id, 'name', d.name, 'platform', d.platform, 'version', d.app_version,
  'createdAt', d.created_at, 'lastUsedAt', d.last_used_at, 'current', d.id IS NOT DISTINCT FROM p_current)
$$;

-- Aparelho da sessão atual (NULL no navegador).
CREATE FUNCTION adm_private.current_device() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE sid uuid;
BEGIN
 BEGIN sid := (adm_private.claims()->>'sid')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END;
 RETURN (SELECT device_id FROM adm_private.sessions WHERE id = sid);
END $$;

-- API: aparelhos ---------------------------------------------------------------------------
-- Depois do login no aplicativo (senha e, se houver, código): registra o aparelho e liga a ele a
-- sessão recém-aberta. O backend gera a chave e manda só o SHA-256.
CREATE FUNCTION adm_api.device_register(p_name text, p_platform text, p_version text, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); sid uuid := (adm_private.claims()->>'sid')::uuid;
 s adm_private.sessions; d adm_private.devices;
BEGIN
 IF (SELECT must_change_password FROM adm_private.users WHERE id = who) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Troque a senha provisória no navegador antes de usar o aplicativo.';
 END IF;
 SELECT * INTO s FROM adm_private.sessions WHERE id = sid FOR UPDATE;
 IF s.device_id IS NOT NULL OR s.created_at < now() - interval '5 minutes' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Entre de novo no aplicativo.';
 END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Chave inválida.'; END IF;
 IF (SELECT count(*) FROM adm_private.devices WHERE user_id = who AND revoked_at IS NULL) >= 10 THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Você já tem 10 aparelhos conectados. Desconecte algum em Minha conta.';
 END IF;
 DELETE FROM adm_private.devices WHERE user_id = who AND revoked_at < now() - interval '90 days';
 INSERT INTO adm_private.devices (user_id, name, platform, app_version, token_hash, mfa_at)
 VALUES (who, left(coalesce(nullif(btrim(p_name), ''), 'Computador'), 80), left(coalesce(p_platform, ''), 40),
  left(coalesce(p_version, ''), 40), p_token_hash, s.mfa_at)
 RETURNING * INTO d;
 UPDATE adm_private.sessions SET device_id = d.id WHERE id = sid;
 PERFORM adm_private.audit_log(who, 'device.register', 'device', d.id::text, jsonb_build_object('name', d.name, 'platform', d.platform));
 RETURN adm_private.device_json(d, d.id);
END $$;

-- Aplicativo aberto (ou sessão vencida): com a chave do aparelho, abre uma sessão nova.
CREATE FUNCTION adm_api.device_open_session(p_token_hash text, p_expires_at timestamptz, p_version text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE d adm_private.devices; s adm_private.sessions;
BEGIN
 IF NOT adm_private.gateway_valid() THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Serviço não autorizado.'; END IF;
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE SQLSTATE 'PT401' USING MESSAGE = 'Aparelho desconectado. Entre de novo.'; END IF;
 SELECT * INTO d FROM adm_private.devices WHERE token_hash = p_token_hash FOR UPDATE;
 IF NOT FOUND OR d.revoked_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = d.user_id AND active) THEN
  RAISE SQLSTATE 'PT401' USING MESSAGE = 'Aparelho desconectado. Entre de novo.';
 END IF;
 IF p_expires_at IS NULL OR p_expires_at <= now() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Validade inválida.'; END IF;
 -- Uma sessão por aparelho: a anterior é encerrada.
 UPDATE adm_private.sessions SET revoked_at = now() WHERE device_id = d.id AND revoked_at IS NULL;
 DELETE FROM adm_private.sessions WHERE id IN (SELECT id FROM adm_private.sessions WHERE expires_at < now() - interval '30 days' LIMIT 100);
 INSERT INTO adm_private.sessions (user_id, expires_at, mfa_at, device_id)
 VALUES (d.user_id, least(p_expires_at, now() + interval '12 hours'), CASE WHEN d.mfa_at IS NOT NULL THEN now() END, d.id)
 RETURNING * INTO s;
 UPDATE adm_private.devices SET last_used_at = now(), app_version = coalesce(left(p_version, 40), app_version) WHERE id = d.id;
 RETURN jsonb_build_object('userId', d.user_id, 'sessionId', s.id, 'expiresAt', floor(extract(epoch FROM s.expires_at) * 1000)::bigint);
END $$;

CREATE FUNCTION adm_api.device_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); atual uuid := adm_private.current_device();
BEGIN
 RETURN coalesce((SELECT jsonb_agg(adm_private.device_json(d, atual) ORDER BY d.last_used_at DESC)
  FROM adm_private.devices d WHERE d.user_id = who AND d.revoked_at IS NULL), '[]'::jsonb);
END $$;

-- p_id nulo: o aparelho da sessão atual (botão "Sair" do aplicativo).
CREATE FUNCTION adm_api.device_revoke(p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); alvo uuid := coalesce(p_id, adm_private.current_device());
BEGIN
 IF alvo IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.devices WHERE id = alvo AND user_id = who AND revoked_at IS NULL) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Aparelho não encontrado.';
 END IF;
 PERFORM adm_private.devices_revoke(who, CASE WHEN p_id IS NULL THEN 'saiu do aplicativo' ELSE 'desconectado em Minha conta' END, alvo);
 PERFORM adm_private.audit_log(who, 'device.revoke', 'device', alvo::text);
 -- (Não chama device_list: ao sair do aplicativo, a própria sessão acabou de ser encerrada.)
 RETURN coalesce((SELECT jsonb_agg(adm_private.device_json(d, adm_private.current_device()) ORDER BY d.last_used_at DESC)
  FROM adm_private.devices d WHERE d.user_id = who AND d.revoked_at IS NULL), '[]'::jsonb);
END $$;

-- Lembretes pendentes deste aparelho (entregues uma vez; os de mais de 1 hora são descartados).
CREATE FUNCTION adm_api.device_notices_take() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); atual uuid := adm_private.current_device(); out jsonb;
BEGIN
 IF atual IS NULL THEN RETURN '[]'::jsonb; END IF;
 UPDATE adm_private.devices SET last_used_at = now() WHERE id = atual AND last_used_at < now() - interval '5 minutes';
 WITH tirados AS (DELETE FROM adm_private.device_notices WHERE device_id = atual RETURNING *)
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'name', name, 'data', data) ORDER BY id), '[]'::jsonb) INTO out
 FROM tirados WHERE created_at > now() - interval '1 hour';
 RETURN out;
END $$;

-- API: períodos registrados sem internet ---------------------------------------------------
-- p_items: [{id (uuid do aplicativo), company, routine?, key?, start, end (com fuso), note?}], até 100.
-- p_close: {id, at} — o aplicativo parou, sem internet, o cronômetro que estava aberto no servidor:
-- encerra a sessão aberta (se ainda for a mesma) no horário informado.
-- Cada período entra só na parte livre: o que coincide com tempo já registrado é descartado.
CREATE FUNCTION adm_api.time_sync(p_items jsonb, p_close jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); it jsonb; n integer := 0; rot text;
 v_id uuid; v_company uuid; v_routine text; v_key date; a timestamptz; b timestamptz; cur timestamptz;
 x record; s adm_private.time_sessions; p adm_private.time_pauses; fim timestamptz;
 resultados jsonb := '[]'::jsonb; inseridos integer; segundos integer; estado text;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 100 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Envie até 100 períodos.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time:' || who::text));
 PERFORM adm_private.close_stale_sessions();

 IF p_close IS NOT NULL AND jsonb_typeof(p_close) = 'object' THEN
  BEGIN
   v_id := (p_close->>'id')::uuid;
   fim := (p_close->>'at')::timestamptz;
  EXCEPTION WHEN others THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Encerramento inválido.';
  END;
  SELECT * INTO s FROM adm_private.time_sessions WHERE id = v_id AND user_id = who AND ended_at IS NULL AND deleted_at IS NULL FOR UPDATE;
  IF s.id IS NOT NULL AND fim IS NOT NULL THEN
   fim := least(greatest(fim, s.started_at), now());
   SELECT * INTO p FROM adm_private.time_pauses WHERE session_id = s.id AND ended_at IS NULL FOR UPDATE;
   IF p.id IS NOT NULL THEN
    UPDATE adm_private.time_pauses SET ended_at = greatest(p.started_at, fim) WHERE id = p.id;
    s.paused_seconds := s.paused_seconds + greatest(0, floor(extract(epoch FROM fim - p.started_at)))::integer;
   END IF;
   UPDATE adm_private.time_sessions SET ended_at = fim, last_seen_at = fim, updated_at = now(),
    paused_seconds = least(s.paused_seconds, floor(extract(epoch FROM fim - started_at))::integer)
   WHERE id = s.id;
   PERFORM adm_private.audit_log(who, 'time.sync_close', 'time_session', s.id::text, jsonb_build_object('end', fim));
  END IF;
 END IF;

 FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  n := n + 1;
  rot := 'Período ' || n || ': ';
  BEGIN
   v_id := (it->>'id')::uuid;
   v_company := (it->>'company')::uuid;
   a := date_trunc('second', (it->>'start')::timestamptz);
   b := date_trunc('second', (it->>'end')::timestamptz);
   v_routine := nullif(it->>'routine', '');
   v_key := nullif(it->>'key', '')::date;
  EXCEPTION WHEN others THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'dados inválidos.';
  END;
  IF v_id IS NULL OR v_company IS NULL OR a IS NULL OR b IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'dados incompletos.'; END IF;
  IF EXISTS (SELECT 1 FROM adm_private.time_sessions WHERE user_id = who AND client_id = v_id) THEN
   resultados := resultados || jsonb_build_object('id', v_id, 'status', 'ja_enviado', 'seconds', 0);
   CONTINUE;
  END IF;
  estado := NULL;
  IF b <= a OR b - a > interval '12 hours' OR a < now() - interval '30 days' OR b > now() + interval '5 minutes' THEN
   estado := 'invalido';
  ELSIF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = v_company AND deleted_at IS NULL) OR NOT adm_private.tasks_sees(v_company) THEN
   estado := 'sem_empresa';
  END IF;
  IF estado IS NOT NULL THEN
   resultados := resultados || jsonb_build_object('id', v_id, 'status', estado, 'seconds', 0);
   CONTINUE;
  END IF;
  -- Tarefa que não existe mais: o tempo fica só na empresa.
  IF (v_routine IS NULL) <> (v_key IS NULL) OR (v_routine IS NOT NULL AND (v_routine !~ '^[a-z0-9-]{1,40}$'
    OR NOT adm_private.task_routine_exists(v_company, v_routine))) THEN
   v_routine := NULL; v_key := NULL;
  END IF;
  b := least(b, now());
  -- Partes livres de [a, b): percorre o tempo já registrado em ordem.
  cur := a; inseridos := 0; segundos := 0;
  FOR x IN SELECT greatest(t.started_at, a) AS ini, least(coalesce(t.ended_at, now()), b) AS fim
    FROM adm_private.time_sessions t WHERE t.user_id = who AND t.deleted_at IS NULL
     AND t.started_at < b AND coalesce(t.ended_at, now()) > a ORDER BY t.started_at LOOP
   IF x.ini - cur >= interval '1 minute' THEN
    INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, last_seen_at, note, updated_by, client_id)
    VALUES (who, v_company, v_routine, v_key, cur, x.ini, x.ini, left(coalesce(nullif(btrim(it->>'note'), ''), 'Registrado no aplicativo sem internet'), 500), who,
     CASE WHEN inseridos = 0 THEN v_id ELSE NULL END);
    inseridos := inseridos + 1; segundos := segundos + floor(extract(epoch FROM x.ini - cur))::integer;
   END IF;
   cur := greatest(cur, x.fim);
  END LOOP;
  IF b - cur >= interval '1 minute' THEN
   INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, last_seen_at, note, updated_by, client_id)
   VALUES (who, v_company, v_routine, v_key, cur, b, b, left(coalesce(nullif(btrim(it->>'note'), ''), 'Registrado no aplicativo sem internet'), 500), who,
    CASE WHEN inseridos = 0 THEN v_id ELSE NULL END);
   inseridos := inseridos + 1; segundos := segundos + floor(extract(epoch FROM b - cur))::integer;
  END IF;
  resultados := resultados || jsonb_build_object('id', v_id,
   'status', CASE WHEN inseridos = 0 THEN 'sobreposto' WHEN segundos < floor(extract(epoch FROM b - a)) - 59 THEN 'parcial' ELSE 'ok' END,
   'seconds', segundos);
 END LOOP;
 IF n > 0 THEN
  PERFORM adm_private.audit_log(who, 'time.sync', 'time_session', NULL, jsonb_build_object('count', n, 'results', resultados));
 END IF;
 RETURN jsonb_build_object('results', resultados);
END $$;

-- Lembretes também para o aplicativo ---------------------------------------------------------
CREATE FUNCTION adm_private.device_notify(p_user uuid, p_kind text, p_name text, p_data jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 DELETE FROM adm_private.device_notices WHERE created_at < now() - interval '1 day';
 INSERT INTO adm_private.device_notices (device_id, kind, name, data)
 SELECT d.id, p_kind, coalesce(p_name, ''), coalesce(p_data, '{}'::jsonb) FROM adm_private.devices d
 WHERE d.user_id = p_user AND d.revoked_at IS NULL;
$$;

-- Igual à versão da migração 013; quem tem o aplicativo conectado (usado nos últimos 2 dias)
-- também recebe os lembretes, mesmo sem avisos ativados no navegador.
CREATE OR REPLACE FUNCTION adm_api.int_reminders_take(p_business_day boolean, p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE agora timestamptz := coalesce(p_now, now()); hoje date := (agora AT TIME ZONE 'America/Sao_Paulo')::date;
 hora time := (agora AT TIME ZONE 'America/Sao_Paulo')::time; ini timestamptz; c record; out jsonb := '[]'::jsonb; v_ref text; n integer;
 v_data jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 PERFORM adm_private.close_stale_sessions();
 ini := hoje::timestamp AT TIME ZONE 'America/Sao_Paulo';
 DELETE FROM adm_private.reminder_log WHERE sent_at < agora - interval '120 days';
 FOR c IN
  WITH gente AS (
   SELECT u.id, u.name, u.email,
    coalesce(p.idle, true) AS idle, coalesce(p.long_running, true) AS longo, coalesce(p.day_end, true) AS fim,
    coalesce(p.day_end_email, false) AS fim_email, coalesce(p.work_start, '08:00') AS ws, coalesce(p.work_end, '18:00') AS we,
    coalesce(p.idle_minutes, 30) AS ociosos, coalesce(p.long_hours, 3) AS horas,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
      FROM adm_private.push_subscriptions s WHERE s.user_id = u.id), '[]'::jsonb) AS subs,
    EXISTS (SELECT 1 FROM adm_private.devices d WHERE d.user_id = u.id AND d.revoked_at IS NULL
      AND d.last_used_at > agora - interval '2 days') AS app,
    (EXISTS (SELECT 1 FROM adm_private.sessions x WHERE x.user_id = u.id AND x.created_at >= ini)
      OR EXISTS (SELECT 1 FROM adm_private.time_sessions t WHERE t.user_id = u.id AND t.deleted_at IS NULL AND t.started_at >= ini)) AS ativo,
    (SELECT o FROM adm_private.time_sessions o WHERE o.user_id = u.id AND o.ended_at IS NULL AND o.deleted_at IS NULL) AS aberta,
    (SELECT max(t.ended_at) FROM adm_private.time_sessions t WHERE t.user_id = u.id AND t.deleted_at IS NULL AND t.ended_at >= ini) AS ultimo_fim,
    coalesce((SELECT sum(adm_private.session_seconds(t)) FROM adm_private.time_sessions t
      WHERE t.user_id = u.id AND t.deleted_at IS NULL AND t.started_at >= ini), 0)::integer AS registrado,
    adm_private.daily_hours(u.id) AS jornada
   FROM adm_private.users u LEFT JOIN adm_private.reminder_prefs p ON p.user_id = u.id
   WHERE u.active AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = 'tarefas'))
  )
  SELECT g.*, (jsonb_array_length(g.subs) > 0 OR g.app) AS avisa, (g.aberta).id AS sessao, (g.aberta).started_at AS desde,
   EXISTS (SELECT 1 FROM adm_private.time_pauses pz WHERE pz.session_id = (g.aberta).id AND pz.ended_at IS NULL) AS pausada,
   adm_private.company_name((g.aberta).company_id) AS empresa
  FROM gente g
 LOOP
  -- Cronômetro ligado há muito tempo sem pausa.
  IF c.longo AND c.avisa AND c.sessao IS NOT NULL AND NOT c.pausada
    AND agora - c.desde >= make_interval(hours => c.horas) THEN
   INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'cronometro_longo', c.sessao::text) ON CONFLICT DO NOTHING;
   IF FOUND THEN
    v_data := jsonb_build_object('company', c.empresa, 'since', c.desde, 'hours', c.horas);
    out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'cronometro_longo', 'push', c.subs, 'email', false, 'data', v_data);
    PERFORM adm_private.device_notify(c.id, 'cronometro_longo', c.name, v_data);
   END IF;
  END IF;
  -- Sem cronômetro no horário de trabalho.
  IF p_business_day AND c.idle AND c.avisa AND c.ativo AND c.sessao IS NULL
    AND hora >= c.ws + make_interval(mins => c.ociosos) AND hora < c.we
    AND coalesce(c.ultimo_fim, ini + (c.ws - time '00:00')) <= agora - make_interval(mins => c.ociosos) THEN
   SELECT count(*) INTO n FROM adm_private.reminder_log WHERE user_id = c.id AND kind = 'sem_cronometro' AND sent_at >= ini;
   IF n < 2 AND NOT EXISTS (SELECT 1 FROM adm_private.reminder_log WHERE user_id = c.id AND kind = 'sem_cronometro' AND sent_at > agora - interval '90 minutes') THEN
    v_ref := hoje::text || '#' || (n + 1);
    INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'sem_cronometro', v_ref) ON CONFLICT DO NOTHING;
    IF FOUND THEN
     v_data := jsonb_build_object('minutes', c.ociosos, 'registered', c.registrado);
     out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'sem_cronometro', 'push', c.subs, 'email', false, 'data', v_data);
     PERFORM adm_private.device_notify(c.id, 'sem_cronometro', c.name, v_data);
    END IF;
   END IF;
  END IF;
  -- Fim do expediente com tempo faltando.
  IF p_business_day AND c.ativo AND c.jornada IS NOT NULL AND ((c.fim AND c.avisa) OR c.fim_email)
    AND hora >= c.we AND hora - c.we < interval '2 hours' AND c.registrado < c.jornada * 3600 * 0.9 THEN
   INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'fechar_dia', hoje::text) ON CONFLICT DO NOTHING;
   IF FOUND THEN
    v_data := jsonb_build_object('registered', c.registrado, 'daily', round(c.jornada * 3600), 'date', hoje, 'running', c.empresa);
    out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'fechar_dia',
     'push', CASE WHEN c.fim THEN c.subs ELSE '[]'::jsonb END, 'email', c.fim_email, 'emailTo', CASE WHEN c.fim_email THEN c.email END,
     'data', v_data);
    IF c.fim THEN PERFORM adm_private.device_notify(c.id, 'fechar_dia', c.name, v_data); END IF;
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('today', hoje, 'items', out);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.device_register(text, text, text, text), adm_api.device_list(), adm_api.device_revoke(uuid),
 adm_api.device_notices_take(), adm_api.time_sync(jsonb, jsonb) TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.device_open_session(text, timestamptz, text) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('024_aparelhos');
NOTIFY pgrst, 'reload schema';
COMMIT;
