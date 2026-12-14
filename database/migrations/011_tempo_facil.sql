-- Tempo mais fácil de registrar: lançamento rápido ao concluir uma tarefa ("Quanto levou?")
-- e resumo de horas do dia e da semana (da pessoa e, para gestores, da equipe), com a
-- jornada de referência tirada da carga mensal do perfil de equipe. Sem tabelas novas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Jornada diária de referência: carga mensal ÷ 25 (5 semanas de segunda a sexta).
-- Ex.: 220 h/mês → 8,8 h/dia. Nulo quando a pessoa não tem perfil ou não conta horas.
CREATE FUNCTION adm_private.daily_hours(p_user uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT round(t.monthly_hours / 25, 2) FROM adm_private.team_profiles t WHERE t.user_id = p_user AND t.counts_hours
$$;

-- Lança p_minutes de trabalho que terminam agora (ou logo antes do último registro que
-- estiver no caminho), na empresa e, se informada, na tarefa. Só para a própria pessoa, sem
-- cronômetro aberto e dentro do dia de hoje (horário de Brasília).
CREATE FUNCTION adm_api.time_quick(p_company uuid, p_minutes integer, p_routine text DEFAULT NULL, p_key date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); s adm_private.time_sessions;
 hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; a timestamptz; b timestamptz := now(); obstaculo timestamptz; i integer := 0;
BEGIN
 IF p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 480 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe de 1 a 480 minutos.';
 END IF;
 PERFORM adm_private.require_task_company(p_company, true);
 IF (p_routine IS NULL) <> (p_key IS NULL) THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tarefa inválida.'; END IF;
 IF p_routine IS NOT NULL AND NOT adm_private.task_routine_exists(p_company, p_routine) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tarefa não encontrada. Recarregue a página.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time:' || who::text));
 PERFORM adm_private.close_stale_sessions();
 IF (adm_private.open_session(who)).id IS NOT NULL THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Seu cronômetro está ligado: esse tempo já está sendo contado.';
 END IF;
 -- Procura um intervalo livre terminando o mais perto possível de agora.
 LOOP
  a := b - make_interval(mins => p_minutes);
  SELECT min(x.started_at) INTO obstaculo FROM adm_private.time_sessions x
  WHERE x.user_id = who AND x.deleted_at IS NULL AND x.started_at < b AND coalesce(x.ended_at, now()) > a;
  EXIT WHEN obstaculo IS NULL;
  b := obstaculo;
  i := i + 1;
  IF i > 50 OR (b AT TIME ZONE 'America/Sao_Paulo')::date < hoje THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'Não há um intervalo livre hoje para esse tempo. Lance pelo relatório de Tempo.';
  END IF;
 END LOOP;
 IF (a AT TIME ZONE 'America/Sao_Paulo')::date < hoje THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Não há um intervalo livre hoje para esse tempo. Lance pelo relatório de Tempo.';
 END IF;
 INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, last_seen_at, source, note, updated_by)
 VALUES (who, p_company, p_routine, p_key, a, b, b, 'manual', 'Lançamento rápido ao concluir a tarefa', who) RETURNING * INTO s;
 PERFORM adm_private.audit_log(who, 'time.quick', 'time_session', s.id::text,
  jsonb_build_object('company', p_company, 'routine', p_routine, 'key', p_key, 'start', a, 'end', b));
 RETURN adm_private.session_json(s);
END $$;

-- Resumo de horas: hoje e semana (segunda a domingo) com a jornada de referência e o
-- cronômetro de cada um. Quem não é gestor recebe só a própria linha.
CREATE FUNCTION adm_api.time_overview() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); mgr boolean := adm_private.time_manager();
 hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; seg date;
BEGIN
 seg := hoje - (extract(isodow FROM hoje)::integer - 1);
 PERFORM adm_private.close_stale_sessions();
 RETURN jsonb_build_object('me', who, 'canManage', mgr, 'today', hoje, 'weekStart', seg,
  'workdaysSoFar', least(5, extract(isodow FROM hoje)::integer),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'me', u.id = who,
     'today', coalesce(t.hoje, 0), 'week', coalesce(t.semana, 0), 'dailyHours', adm_private.daily_hours(u.id),
     'running', (SELECT jsonb_build_object('companyName', coalesce(nullif(c.trade_name, ''), c.legal_name),
        'paused', EXISTS (SELECT 1 FROM adm_private.time_pauses p WHERE p.session_id = o.id AND p.ended_at IS NULL))
       FROM adm_private.time_sessions o JOIN adm_private.companies c ON c.id = o.company_id
       WHERE o.user_id = u.id AND o.ended_at IS NULL AND o.deleted_at IS NULL))
     ORDER BY u.id <> who, lower(u.name))
   FROM adm_private.users u
   LEFT JOIN LATERAL (SELECT sum(adm_private.session_seconds(s)) FILTER (WHERE d = hoje) AS hoje, sum(adm_private.session_seconds(s)) AS semana
     FROM adm_private.time_sessions s CROSS JOIN LATERAL (SELECT (s.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS d) dd
     WHERE s.user_id = u.id AND s.deleted_at IS NULL AND s.started_at >= (seg::timestamp AT TIME ZONE 'America/Sao_Paulo') - interval '1 day'
      AND d BETWEEN seg AND seg + 6) t ON true
   WHERE u.id = who OR (mgr AND u.active AND (EXISTS (SELECT 1 FROM adm_private.team_profiles x WHERE x.user_id = u.id AND x.counts_hours)
     OR t.semana IS NOT NULL))), '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION adm_api.time_quick(uuid, integer, text, date), adm_api.time_overview() TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('011_tempo_facil');
NOTIFY pgrst, 'reload schema';
COMMIT;
