-- Fase 9c — Lembretes de tempo: avisos no navegador (Web Push) e lembrete de fim do dia por
-- e-mail (n8n). O n8n chama o sistema a cada 15 minutos; o banco decide quem recebe o quê e
-- registra o envio para não repetir:
--  • sem cronômetro: no horário de trabalho, ligado ao sistema hoje, sem cronômetro há X min
--    (no máximo 2 por dia, com 90 min de intervalo);
--  • cronômetro longo: ligado há mais de N horas sem pausa (1 por sessão);
--  • fechar o dia: até 2 h depois do fim do expediente, com menos de 90% da jornada (1 por dia).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Aparelhos (navegadores) inscritos para receber avisos.
CREATE TABLE adm_private.push_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 endpoint text NOT NULL UNIQUE CHECK (endpoint ~ '^https://' AND length(endpoint) <= 1000),
 p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
 auth text NOT NULL CHECK (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
 user_agent text NOT NULL DEFAULT '' CHECK (length(user_agent) <= 300),
 created_at timestamptz NOT NULL DEFAULT now(),
 last_ok_at timestamptz,
 failures integer NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_user ON adm_private.push_subscriptions (user_id);

-- Preferências de lembrete (sem linha = padrão).
CREATE TABLE adm_private.reminder_prefs (
 user_id uuid PRIMARY KEY REFERENCES adm_private.users ON DELETE CASCADE,
 idle boolean NOT NULL DEFAULT true,
 long_running boolean NOT NULL DEFAULT true,
 day_end boolean NOT NULL DEFAULT true,
 day_end_email boolean NOT NULL DEFAULT false,
 work_start time NOT NULL DEFAULT '08:00' CHECK (work_start BETWEEN '05:00' AND '12:00'),
 work_end time NOT NULL DEFAULT '18:00' CHECK (work_end BETWEEN '12:00' AND '22:00'),
 idle_minutes integer NOT NULL DEFAULT 30 CHECK (idle_minutes BETWEEN 15 AND 240),
 long_hours integer NOT NULL DEFAULT 3 CHECK (long_hours BETWEEN 1 AND 10),
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lembretes já enviados (um por pessoa, tipo e referência).
CREATE TABLE adm_private.reminder_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('sem_cronometro', 'cronometro_longo', 'fechar_dia')),
 ref text NOT NULL CHECK (length(ref) <= 80),
 sent_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (user_id, kind, ref)
);
CREATE INDEX reminder_log_sent ON adm_private.reminder_log (sent_at);

ALTER TABLE adm_private.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.reminder_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.reminder_log ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION adm_private.reminder_prefs_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('idle', coalesce(p.idle, true), 'longRunning', coalesce(p.long_running, true),
  'dayEnd', coalesce(p.day_end, true), 'dayEndEmail', coalesce(p.day_end_email, false),
  'workStart', to_char(coalesce(p.work_start, '08:00'), 'HH24:MI'), 'workEnd', to_char(coalesce(p.work_end, '18:00'), 'HH24:MI'),
  'idleMinutes', coalesce(p.idle_minutes, 30), 'longHours', coalesce(p.long_hours, 3))
 FROM (SELECT p_user AS u) x LEFT JOIN adm_private.reminder_prefs p ON p.user_id = x.u
$$;

-- Resultado dos envios: apaga inscrições que não valem mais e as que falham demais.
-- p_results: [{id, ok, gone}]
CREATE FUNCTION adm_private.push_apply_results(p_results jsonb, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb;
BEGIN
 FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) LOOP
  CONTINUE WHEN NOT (r->>'id') ~ '^[0-9a-f-]{36}$';
  IF (r->>'gone')::boolean THEN
   DELETE FROM adm_private.push_subscriptions WHERE id = (r->>'id')::uuid AND (p_user IS NULL OR user_id = p_user);
  ELSIF (r->>'ok')::boolean THEN
   UPDATE adm_private.push_subscriptions SET last_ok_at = now(), failures = 0 WHERE id = (r->>'id')::uuid AND (p_user IS NULL OR user_id = p_user);
  ELSE
   UPDATE adm_private.push_subscriptions SET failures = failures + 1 WHERE id = (r->>'id')::uuid AND (p_user IS NULL OR user_id = p_user);
  END IF;
 END LOOP;
 DELETE FROM adm_private.push_subscriptions WHERE failures >= 10;
END $$;

-- API da própria pessoa --------------------------------------------------------------------------
CREATE FUNCTION adm_api.reminders_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 RETURN jsonb_build_object('prefs', adm_private.reminder_prefs_json(who), 'hasTasks', adm_private.has_module('tarefas'),
  'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'endpointHash', md5(s.endpoint), 'userAgent', s.user_agent,
     'createdAt', s.created_at, 'lastOkAt', s.last_ok_at) ORDER BY s.created_at DESC)
    FROM adm_private.push_subscriptions s WHERE s.user_id = who), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.reminders_save(p_prefs jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); v_start time; v_end time;
BEGIN
 BEGIN
  v_start := (p_prefs->>'workStart')::time;
  v_end := (p_prefs->>'workEnd')::time;
 EXCEPTION WHEN others THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Horário inválido (use hh:mm).';
 END;
 IF v_start IS NULL OR v_end IS NULL OR v_start NOT BETWEEN '05:00' AND '12:00' OR v_end NOT BETWEEN '12:00' AND '22:00' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Expediente: início entre 05:00 e 12:00 e fim entre 12:00 e 22:00.';
 END IF;
 IF (p_prefs->>'idleMinutes')::integer NOT BETWEEN 15 AND 240 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Sem cronômetro: de 15 a 240 minutos.'; END IF;
 IF (p_prefs->>'longHours')::integer NOT BETWEEN 1 AND 10 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Cronômetro longo: de 1 a 10 horas.'; END IF;
 INSERT INTO adm_private.reminder_prefs AS r (user_id, idle, long_running, day_end, day_end_email, work_start, work_end, idle_minutes, long_hours)
 VALUES (who, (p_prefs->>'idle')::boolean, (p_prefs->>'longRunning')::boolean, (p_prefs->>'dayEnd')::boolean, (p_prefs->>'dayEndEmail')::boolean,
  v_start, v_end, (p_prefs->>'idleMinutes')::integer, (p_prefs->>'longHours')::integer)
 ON CONFLICT (user_id) DO UPDATE SET idle = excluded.idle, long_running = excluded.long_running, day_end = excluded.day_end,
  day_end_email = excluded.day_end_email, work_start = excluded.work_start, work_end = excluded.work_end,
  idle_minutes = excluded.idle_minutes, long_hours = excluded.long_hours, updated_at = now();
 RETURN adm_private.reminder_prefs_json(who);
END $$;

-- Inscreve este navegador (se o endereço era de outra pessoa no mesmo aparelho, passa a ser seu).
CREATE FUNCTION adm_api.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 BEGIN
  INSERT INTO adm_private.push_subscriptions AS s (user_id, endpoint, p256dh, auth, user_agent)
  VALUES (who, p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 300))
  ON CONFLICT (endpoint) DO UPDATE SET user_id = who, p256dh = excluded.p256dh, auth = excluded.auth,
   user_agent = excluded.user_agent, failures = 0, created_at = now();
 EXCEPTION WHEN check_violation THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Inscrição de aviso inválida.';
 END;
 -- No máximo 10 aparelhos por pessoa: sai o mais antigo.
 DELETE FROM adm_private.push_subscriptions WHERE id IN (
  SELECT id FROM adm_private.push_subscriptions WHERE user_id = who ORDER BY created_at DESC OFFSET 10);
 PERFORM adm_private.audit_log(who, 'push.subscribe', 'push_subscription', NULL, jsonb_build_object('userAgent', left(coalesce(p_user_agent, ''), 120)));
END $$;

CREATE FUNCTION adm_api.push_unsubscribe(p_endpoint text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 DELETE FROM adm_private.push_subscriptions WHERE user_id = who AND (endpoint = p_endpoint OR p_endpoint IS NULL);
END $$;

-- Aparelhos da própria pessoa (para o aviso de teste) e resultado do envio.
CREATE FUNCTION adm_api.push_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth))
  FROM adm_private.push_subscriptions WHERE user_id = who), '[]'::jsonb);
END $$;

CREATE FUNCTION adm_api.push_results(p_results jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 PERFORM adm_private.push_apply_results(p_results, who);
END $$;

-- Integração (n8n) -------------------------------------------------------------------------------
CREATE FUNCTION adm_api.int_reminders_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 RETURN jsonb_build_object('config', (SELECT doc FROM adm_private.tasks_config), 'today', (now() AT TIME ZONE 'America/Sao_Paulo')::date);
END $$;

-- Lembretes devidos agora. Registra cada um (não repete) e devolve o que enviar.
-- p_business_day: o servidor confere feriados e fins de semana pela configuração de Tarefas.
-- p_now: "agora" (só muda nos testes).
CREATE FUNCTION adm_api.int_reminders_take(p_business_day boolean, p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE agora timestamptz := coalesce(p_now, now()); hoje date := (agora AT TIME ZONE 'America/Sao_Paulo')::date;
 hora time := (agora AT TIME ZONE 'America/Sao_Paulo')::time; ini timestamptz; c record; out jsonb := '[]'::jsonb; v_ref text; n integer;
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
  SELECT g.*, (g.aberta).id AS sessao, (g.aberta).started_at AS desde,
   EXISTS (SELECT 1 FROM adm_private.time_pauses pz WHERE pz.session_id = (g.aberta).id AND pz.ended_at IS NULL) AS pausada,
   adm_private.company_name((g.aberta).company_id) AS empresa
  FROM gente g
 LOOP
  -- Cronômetro ligado há muito tempo sem pausa.
  IF c.longo AND jsonb_array_length(c.subs) > 0 AND c.sessao IS NOT NULL AND NOT c.pausada
    AND agora - c.desde >= make_interval(hours => c.horas) THEN
   INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'cronometro_longo', c.sessao::text) ON CONFLICT DO NOTHING;
   IF FOUND THEN
    out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'cronometro_longo', 'push', c.subs, 'email', false,
     'data', jsonb_build_object('company', c.empresa, 'since', c.desde, 'hours', c.horas));
   END IF;
  END IF;
  -- Sem cronômetro no horário de trabalho.
  IF p_business_day AND c.idle AND jsonb_array_length(c.subs) > 0 AND c.ativo AND c.sessao IS NULL
    AND hora >= c.ws + make_interval(mins => c.ociosos) AND hora < c.we
    AND coalesce(c.ultimo_fim, ini + (c.ws - time '00:00')) <= agora - make_interval(mins => c.ociosos) THEN
   SELECT count(*) INTO n FROM adm_private.reminder_log WHERE user_id = c.id AND kind = 'sem_cronometro' AND sent_at >= ini;
   IF n < 2 AND NOT EXISTS (SELECT 1 FROM adm_private.reminder_log WHERE user_id = c.id AND kind = 'sem_cronometro' AND sent_at > agora - interval '90 minutes') THEN
    v_ref := hoje::text || '#' || (n + 1);
    INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'sem_cronometro', v_ref) ON CONFLICT DO NOTHING;
    IF FOUND THEN
     out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'sem_cronometro', 'push', c.subs, 'email', false,
      'data', jsonb_build_object('minutes', c.ociosos, 'registered', c.registrado));
    END IF;
   END IF;
  END IF;
  -- Fim do expediente com tempo faltando.
  IF p_business_day AND c.ativo AND c.jornada IS NOT NULL AND ((c.fim AND jsonb_array_length(c.subs) > 0) OR c.fim_email)
    AND hora >= c.we AND hora - c.we < interval '2 hours' AND c.registrado < c.jornada * 3600 * 0.9 THEN
   INSERT INTO adm_private.reminder_log (user_id, kind, ref) VALUES (c.id, 'fechar_dia', hoje::text) ON CONFLICT DO NOTHING;
   IF FOUND THEN
    out := out || jsonb_build_object('userId', c.id, 'name', c.name, 'kind', 'fechar_dia',
     'push', CASE WHEN c.fim THEN c.subs ELSE '[]'::jsonb END, 'email', c.fim_email, 'emailTo', CASE WHEN c.fim_email THEN c.email END,
     'data', jsonb_build_object('registered', c.registrado, 'daily', round(c.jornada * 3600), 'date', hoje, 'running', c.empresa));
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('today', hoje, 'items', out);
END $$;

CREATE FUNCTION adm_api.int_push_results(p_results jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_integration();
 PERFORM adm_private.push_apply_results(p_results, NULL);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.reminders_get(), adm_api.reminders_save(jsonb), adm_api.push_subscribe(text, text, text, text),
 adm_api.push_unsubscribe(text), adm_api.push_mine(), adm_api.push_results(jsonb) TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.int_reminders_config(), adm_api.int_reminders_take(boolean, timestamptz), adm_api.int_push_results(jsonb) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('013_lembretes');
NOTIFY pgrst, 'reload schema';
COMMIT;
