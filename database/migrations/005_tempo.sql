-- Fase 3 — Tempo e painel: cronômetro por empresa (uma sessão aberta por pessoa, horários
-- do servidor), pausas, lançamento manual e ajustes com auditoria, encerramento automático
-- de sessões esquecidas (sinalizadas para revisão) e números do painel de empresas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Configuração do cronômetro (um documento).
CREATE TABLE adm_private.time_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 max_hours integer NOT NULL DEFAULT 10 CHECK (max_hours BETWEEN 1 AND 24),
 start_on_enter boolean NOT NULL DEFAULT true,
 per_task boolean NOT NULL DEFAULT false,
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO adm_private.time_settings DEFAULT VALUES;

-- Sessões de trabalho. Tempo trabalhado = fim − início − pausas.
-- ended_at nulo = sessão aberta (em andamento ou pausada).
CREATE TABLE adm_private.time_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 company_id uuid NOT NULL REFERENCES adm_private.companies ON DELETE CASCADE,
 routine_id text CHECK (routine_id IS NULL OR routine_id ~ '^[a-z0-9-]{1,40}$'),
 due_key date,
 started_at timestamptz NOT NULL,
 ended_at timestamptz,
 paused_seconds integer NOT NULL DEFAULT 0 CHECK (paused_seconds >= 0),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 source text NOT NULL DEFAULT 'timer' CHECK (source IN ('timer', 'manual')),
 edited boolean NOT NULL DEFAULT false,
 review text CHECK (review IS NULL OR length(review) <= 200),
 note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 deleted_at timestamptz,
 deleted_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 CHECK ((routine_id IS NULL) = (due_key IS NULL)),
 CHECK (ended_at IS NULL OR (ended_at >= started_at AND ended_at - started_at <= interval '24 hours'
  AND paused_seconds <= extract(epoch FROM ended_at - started_at)))
);
CREATE UNIQUE INDEX time_sessions_one_open ON adm_private.time_sessions (user_id) WHERE ended_at IS NULL AND deleted_at IS NULL;
CREATE INDEX time_sessions_started ON adm_private.time_sessions (started_at);
CREATE INDEX time_sessions_company ON adm_private.time_sessions (company_id, started_at);

-- Pausas do cronômetro (base do relatório de pausas). ended_at nulo = pausada agora.
CREATE TABLE adm_private.time_pauses (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 session_id uuid NOT NULL REFERENCES adm_private.time_sessions ON DELETE CASCADE,
 started_at timestamptz NOT NULL,
 ended_at timestamptz,
 CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX time_pauses_one_open ON adm_private.time_pauses (session_id) WHERE ended_at IS NULL;
CREATE INDEX time_pauses_session ON adm_private.time_pauses (session_id);

ALTER TABLE adm_private.time_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.time_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.time_pauses ENABLE ROW LEVEL SECURITY;

-- Segundos trabalhados (sessão aberta: até agora, descontando a pausa em curso).
CREATE FUNCTION adm_private.session_seconds(s adm_private.time_sessions) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT greatest(0, floor(extract(epoch FROM coalesce(s.ended_at,
   coalesce((SELECT p.started_at FROM adm_private.time_pauses p WHERE p.session_id = s.id AND p.ended_at IS NULL), now()))
   - s.started_at)) - s.paused_seconds)::integer
$$;

CREATE FUNCTION adm_private.session_json(s adm_private.time_sessions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', s.id, 'userId', s.user_id, 'userName', u.name, 'companyId', s.company_id,
  'companyName', coalesce(nullif(c.trade_name, ''), c.legal_name), 'routineId', s.routine_id, 'dueKey', s.due_key,
  'taskName', (SELECT r->>'nome' FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') r
    WHERE cr.company_id = s.company_id AND r->>'id' = s.routine_id),
  'startedAt', s.started_at, 'endedAt', s.ended_at, 'pausedSeconds', s.paused_seconds,
  'seconds', adm_private.session_seconds(s),
  'pausedSince', (SELECT p.started_at FROM adm_private.time_pauses p WHERE p.session_id = s.id AND p.ended_at IS NULL),
  'pauses', (SELECT count(*) FROM adm_private.time_pauses p WHERE p.session_id = s.id),
  'source', s.source, 'edited', s.edited, 'review', s.review, 'note', s.note)
 FROM adm_private.users u, adm_private.companies c WHERE u.id = s.user_id AND c.id = s.company_id
$$;

-- Vê e ajusta o tempo de todos: admin ou gestor com edição em Tarefas.
CREATE FUNCTION adm_private.time_manager() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.can_manage_tasks()
$$;

-- Fecha sessões esquecidas: abertas desde um dia anterior (horário de Brasília) ou há mais
-- horas que o limite. O fim estimado é a última atividade registrada (ou o início da pausa).
CREATE FUNCTION adm_private.close_stale_sessions() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE lim integer := (SELECT max_hours FROM adm_private.time_settings); s adm_private.time_sessions; v_end timestamptz; p adm_private.time_pauses; n integer := 0;
BEGIN
 FOR s IN SELECT * FROM adm_private.time_sessions WHERE ended_at IS NULL AND deleted_at IS NULL
   AND ((started_at AT TIME ZONE 'America/Sao_Paulo')::date < (now() AT TIME ZONE 'America/Sao_Paulo')::date
     OR now() - started_at > make_interval(hours => lim))
   FOR UPDATE SKIP LOCKED LOOP
  SELECT * INTO p FROM adm_private.time_pauses WHERE session_id = s.id AND ended_at IS NULL;
  v_end := CASE WHEN p.id IS NOT NULL THEN p.started_at ELSE s.last_seen_at END;
  v_end := least(greatest(v_end, s.started_at), s.started_at + make_interval(hours => lim));
  IF p.id IS NOT NULL THEN UPDATE adm_private.time_pauses SET ended_at = p.started_at WHERE id = p.id; END IF;
  UPDATE adm_private.time_sessions SET ended_at = v_end,
   paused_seconds = least(paused_seconds, floor(extract(epoch FROM v_end - started_at))::integer),
   review = 'Encerrada automaticamente (cronômetro esquecido aberto). Confira o horário de término.', updated_at = now()
  WHERE id = s.id;
  PERFORM adm_private.audit_log(NULL, 'time.autoclose', 'time_session', s.id::text, jsonb_build_object('user', s.user_id, 'company', s.company_id, 'end', v_end));
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

CREATE FUNCTION adm_private.open_session(p_user uuid) RETURNS adm_private.time_sessions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT * FROM adm_private.time_sessions WHERE user_id = p_user AND ended_at IS NULL AND deleted_at IS NULL
$$;

CREATE FUNCTION adm_private.time_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('maxHours', t.max_hours, 'startOnEnter', t.start_on_enter, 'perTask', t.per_task,
  'updatedAt', t.updated_at, 'updatedBy', (SELECT name FROM adm_private.users WHERE id = t.updated_by))
 FROM adm_private.time_settings t
$$;

-- Fecha a sessão aberta da pessoa (encerrando a pausa em curso).
CREATE FUNCTION adm_private.finish_session(p_user uuid) RETURNS adm_private.time_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE s adm_private.time_sessions; p adm_private.time_pauses;
BEGIN
 SELECT * INTO s FROM adm_private.time_sessions WHERE user_id = p_user AND ended_at IS NULL AND deleted_at IS NULL FOR UPDATE;
 IF s.id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO p FROM adm_private.time_pauses WHERE session_id = s.id AND ended_at IS NULL FOR UPDATE;
 IF p.id IS NOT NULL THEN
  UPDATE adm_private.time_pauses SET ended_at = now() WHERE id = p.id;
  s.paused_seconds := s.paused_seconds + floor(extract(epoch FROM now() - p.started_at))::integer;
 END IF;
 UPDATE adm_private.time_sessions SET ended_at = now(), last_seen_at = now(), updated_at = now(),
  paused_seconds = least(s.paused_seconds, floor(extract(epoch FROM now() - started_at))::integer)
 WHERE id = s.id RETURNING * INTO s;
 RETURN s;
END $$;

-- API: cronômetro --------------------------------------------------------------------------
-- Situação atual (e sinal de atividade: a tela aberta chama a cada minuto).
CREATE FUNCTION adm_api.time_current(p_ping boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); s adm_private.time_sessions;
BEGIN
 PERFORM adm_private.close_stale_sessions();
 s := adm_private.open_session(who);
 IF s.id IS NOT NULL AND p_ping THEN
  UPDATE adm_private.time_sessions SET last_seen_at = now() WHERE id = s.id RETURNING * INTO s;
 END IF;
 RETURN jsonb_build_object('session', CASE WHEN s.id IS NULL THEN NULL ELSE adm_private.session_json(s) END,
  'settings', adm_private.time_settings_json(), 'canEdit', adm_private.has_module('tarefas', true),
  'canManage', adm_private.time_manager(), 'now', now(),
  'toReview', (SELECT count(*) FROM adm_private.time_sessions WHERE user_id = who AND review IS NOT NULL AND deleted_at IS NULL));
END $$;

-- p_action: start | switch | pause | resume | stop.
-- start: abre na empresa (erro se já houver sessão aberta); switch: fecha a atual e abre outra.
CREATE FUNCTION adm_api.time_timer(p_action text, p_company uuid DEFAULT NULL, p_routine text DEFAULT NULL, p_key date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); s adm_private.time_sessions; p adm_private.time_pauses;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('time:' || who::text));
 PERFORM adm_private.close_stale_sessions();
 s := adm_private.open_session(who);
 IF p_action IN ('start', 'switch') THEN
  PERFORM adm_private.require_task_company(p_company, true);
  IF (p_routine IS NULL) <> (p_key IS NULL) THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tarefa inválida.'; END IF;
  IF p_routine IS NOT NULL AND NOT adm_private.task_routine_exists(p_company, p_routine) THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tarefa não encontrada. Recarregue a página.';
  END IF;
  IF s.id IS NOT NULL THEN
   IF p_action = 'start' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Você já tem um cronômetro aberto. Finalize ou troque de empresa.'; END IF;
   PERFORM adm_private.finish_session(who);
  END IF;
  INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, updated_by)
  VALUES (who, p_company, p_routine, p_key, now(), who) RETURNING * INTO s;
 ELSIF s.id IS NULL THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Nenhum cronômetro aberto.';
 ELSIF p_action = 'pause' THEN
  IF EXISTS (SELECT 1 FROM adm_private.time_pauses WHERE session_id = s.id AND ended_at IS NULL) THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'O cronômetro já está pausado.';
  END IF;
  INSERT INTO adm_private.time_pauses (session_id, started_at) VALUES (s.id, now());
  UPDATE adm_private.time_sessions SET last_seen_at = now() WHERE id = s.id RETURNING * INTO s;
 ELSIF p_action = 'resume' THEN
  SELECT * INTO p FROM adm_private.time_pauses WHERE session_id = s.id AND ended_at IS NULL FOR UPDATE;
  IF p.id IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O cronômetro não está pausado.'; END IF;
  UPDATE adm_private.time_pauses SET ended_at = now() WHERE id = p.id;
  UPDATE adm_private.time_sessions SET paused_seconds = paused_seconds + floor(extract(epoch FROM now() - p.started_at))::integer,
   last_seen_at = now(), updated_at = now() WHERE id = s.id RETURNING * INTO s;
 ELSIF p_action = 'stop' THEN
  s := adm_private.finish_session(who);
  RETURN jsonb_build_object('session', NULL, 'finished', adm_private.session_json(s));
 ELSE
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Ação inválida.';
 END IF;
 RETURN jsonb_build_object('session', adm_private.session_json(s));
END $$;

-- API: registros, ajustes e lançamento manual ---------------------------------------------
-- Sessões que começaram entre p_from e p_to (datas de Brasília). Quem não é gestor vê só as suas.
CREATE FUNCTION adm_api.time_entries(p_from date, p_to date, p_user uuid DEFAULT NULL, p_company uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); mgr boolean := adm_private.time_manager();
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 370 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido (até um ano).';
 END IF;
 PERFORM adm_private.close_stale_sessions();
 RETURN jsonb_build_object('canManage', mgr, 'me', who,
  'people', CASE WHEN mgr THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name))
     FROM adm_private.users u WHERE u.active AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.team_profiles t WHERE t.user_id = u.id)
      OR EXISTS (SELECT 1 FROM adm_private.time_sessions x WHERE x.user_id = u.id))), '[]'::jsonb)
    ELSE jsonb_build_array(jsonb_build_object('id', who, 'name', (SELECT name FROM adm_private.users WHERE id = who))) END,
  'pauses', coalesce((SELECT jsonb_agg(jsonb_build_object('s', p.session_id, 'a', p.started_at, 'b', p.ended_at) ORDER BY p.started_at)
    FROM adm_private.time_pauses p JOIN adm_private.time_sessions s ON s.id = p.session_id
    WHERE s.deleted_at IS NULL AND (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_from AND p_to
     AND (mgr OR s.user_id = who) AND (p_user IS NULL OR s.user_id = p_user) AND (p_company IS NULL OR s.company_id = p_company)), '[]'::jsonb),
  'entries', coalesce((SELECT jsonb_agg(adm_private.session_json(s) ORDER BY s.started_at DESC)
    FROM adm_private.time_sessions s
    WHERE s.deleted_at IS NULL AND (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_from AND p_to
     AND (mgr OR s.user_id = who) AND (p_user IS NULL OR s.user_id = p_user) AND (p_company IS NULL OR s.company_id = p_company)), '[]'::jsonb));
END $$;

-- Lança (p_id nulo) ou ajusta uma sessão encerrada. p_start/p_end: horário de Brasília.
CREATE FUNCTION adm_api.time_save(p_id uuid, p_user uuid, p_company uuid, p_start timestamp, p_end timestamp, p_paused_minutes integer, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); mgr boolean := adm_private.time_manager();
 s adm_private.time_sessions; old jsonb; v_user uuid; a timestamptz; b timestamptz;
BEGIN
 IF p_start IS NULL OR p_end IS NULL OR p_paused_minutes IS NULL OR p_paused_minutes < 0 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe início, fim e pausas.';
 END IF;
 a := p_start AT TIME ZONE 'America/Sao_Paulo';
 b := p_end AT TIME ZONE 'America/Sao_Paulo';
 IF b <= a OR b - a > interval '24 hours' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'O fim deve ser depois do início (até 24 horas).'; END IF;
 IF b > now() + interval '5 minutes' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Não é possível lançar tempo no futuro.'; END IF;
 IF p_paused_minutes * 60 >= extract(epoch FROM b - a) THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'As pausas não podem ocupar todo o período.'; END IF;
 IF p_id IS NOT NULL THEN
  SELECT * INTO s FROM adm_private.time_sessions WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF s.id IS NULL OR NOT (mgr OR s.user_id = who) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Registro não encontrado.'; END IF;
  IF s.ended_at IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Finalize o cronômetro antes de ajustar este registro.'; END IF;
  v_user := s.user_id;
 ELSE
  v_user := coalesce(p_user, who);
  IF v_user <> who AND NOT mgr THEN RAISE SQLSTATE 'PT403' USING MESSAGE = 'Só administradores e gestores lançam tempo de outra pessoa.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = v_user AND active) THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Pessoa inválida.'; END IF;
 END IF;
 PERFORM adm_private.require_task_company(p_company, true);
 PERFORM pg_advisory_xact_lock(hashtext('time:' || v_user::text));
 IF EXISTS (SELECT 1 FROM adm_private.time_sessions x WHERE x.user_id = v_user AND x.deleted_at IS NULL AND x.id IS DISTINCT FROM p_id
   AND x.started_at < b AND coalesce(x.ended_at, now()) > a) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe tempo registrado nesse horário para esta pessoa.';
 END IF;
 IF p_id IS NULL THEN
  INSERT INTO adm_private.time_sessions (user_id, company_id, started_at, ended_at, paused_seconds, last_seen_at, source, note, updated_by)
  VALUES (v_user, p_company, a, b, p_paused_minutes * 60, b, 'manual', left(coalesce(p_note, ''), 500), who) RETURNING * INTO s;
  PERFORM adm_private.audit_log(who, 'time.create', 'time_session', s.id::text, jsonb_build_object('user', v_user, 'company', p_company, 'start', a, 'end', b, 'paused', p_paused_minutes));
 ELSE
  old := jsonb_build_object('company', s.company_id, 'start', s.started_at, 'end', s.ended_at, 'paused', s.paused_seconds / 60, 'note', s.note);
  UPDATE adm_private.time_sessions SET company_id = p_company, started_at = a, ended_at = b, paused_seconds = p_paused_minutes * 60,
   routine_id = CASE WHEN company_id = p_company THEN routine_id END, due_key = CASE WHEN company_id = p_company THEN due_key END,
   note = left(coalesce(p_note, ''), 500), edited = true, review = NULL, updated_at = now(), updated_by = who
  WHERE id = p_id RETURNING * INTO s;
  PERFORM adm_private.audit_log(who, 'time.update', 'time_session', s.id::text, jsonb_build_object('user', v_user, 'before', old,
   'after', jsonb_build_object('company', s.company_id, 'start', s.started_at, 'end', s.ended_at, 'paused', s.paused_seconds / 60, 'note', s.note)));
 END IF;
 RETURN adm_private.session_json(s);
END $$;

-- Confirma uma sessão sinalizada para revisão sem alterar os horários.
CREATE FUNCTION adm_api.time_review_ok(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); s adm_private.time_sessions;
BEGIN
 UPDATE adm_private.time_sessions SET review = NULL, updated_at = now(), updated_by = who
 WHERE id = p_id AND deleted_at IS NULL AND (user_id = who OR adm_private.time_manager()) RETURNING * INTO s;
 IF s.id IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Registro não encontrado.'; END IF;
 PERFORM adm_private.audit_log(who, 'time.review', 'time_session', s.id::text, jsonb_build_object('user', s.user_id));
 RETURN adm_private.session_json(s);
END $$;

CREATE FUNCTION adm_api.time_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); s adm_private.time_sessions;
BEGIN
 SELECT * INTO s FROM adm_private.time_sessions WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
 IF s.id IS NULL OR NOT (adm_private.time_manager() OR s.user_id = who) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Registro não encontrado.'; END IF;
 IF s.ended_at IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Finalize o cronômetro antes de excluir este registro.'; END IF;
 UPDATE adm_private.time_sessions SET deleted_at = now(), deleted_by = who WHERE id = p_id;
 PERFORM adm_private.audit_log(who, 'time.delete', 'time_session', s.id::text, jsonb_build_object('user', s.user_id, 'company', s.company_id,
  'start', s.started_at, 'end', s.ended_at, 'paused', s.paused_seconds / 60, 'source', s.source));
END $$;

CREATE FUNCTION adm_api.time_settings_save(p_max_hours integer, p_start_on_enter boolean, p_per_task boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true);
BEGIN
 IF NOT adm_private.can_manage_tasks() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Só administradores e gestores alteram as configurações do cronômetro.';
 END IF;
 IF p_max_hours IS NULL OR p_max_hours NOT BETWEEN 1 AND 24 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Limite de horas: de 1 a 24.'; END IF;
 UPDATE adm_private.time_settings SET max_hours = p_max_hours, start_on_enter = coalesce(p_start_on_enter, true),
  per_task = coalesce(p_per_task, false), updated_by = who, updated_at = now();
 PERFORM adm_private.audit_log(who, 'time.settings', 'time_settings', NULL, jsonb_build_object('maxHours', p_max_hours, 'startOnEnter', p_start_on_enter, 'perTask', p_per_task));
 RETURN adm_private.time_settings_json();
END $$;

-- Painel: tempo por empresa visível (90 dias, mês e hoje) e quem está trabalhando agora.
CREATE FUNCTION adm_api.time_company_stats() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
 PERFORM adm_private.close_stale_sessions();
 RETURN coalesce((SELECT jsonb_object_agg(x.company_id, jsonb_build_object('s90', x.s90, 'month', x.mes, 'today', x.hoje, 'active', x.ativos))
  FROM (SELECT s.company_id,
     sum(adm_private.session_seconds(s)) FILTER (WHERE d > hoje - 90) AS s90,
     sum(adm_private.session_seconds(s)) FILTER (WHERE d >= date_trunc('month', hoje)::date) AS mes,
     sum(adm_private.session_seconds(s)) FILTER (WHERE d = hoje) AS hoje,
     coalesce(jsonb_agg(DISTINCT u.name) FILTER (WHERE s.ended_at IS NULL), '[]'::jsonb) AS ativos
    FROM adm_private.time_sessions s
    CROSS JOIN LATERAL (SELECT (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS d) dd
    JOIN adm_private.users u ON u.id = s.user_id
    WHERE s.deleted_at IS NULL AND (s.started_at > now() - interval '95 days' OR s.ended_at IS NULL)
     AND adm_private.tasks_sees(s.company_id)
    GROUP BY s.company_id) x), '{}'::jsonb);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.time_current(boolean), adm_api.time_timer(text, uuid, text, date),
 adm_api.time_entries(date, date, uuid, uuid), adm_api.time_save(uuid, uuid, uuid, timestamp, timestamp, integer, text),
 adm_api.time_review_ok(uuid), adm_api.time_delete(uuid), adm_api.time_settings_save(integer, boolean, boolean),
 adm_api.time_company_stats()
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('005_tempo');
NOTIFY pgrst, 'reload schema';
COMMIT;
