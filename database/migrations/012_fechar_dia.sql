-- Fase 9b — Fechar o dia: tudo o que a pessoa fez num dia (registros de tempo, compromissos da
-- Agenda com empresa e tarefas que ela concluiu) para a tela sugerir o que falta lançar, e o
-- lançamento de vários períodos de uma vez (cada um pode ficar ligado a uma tarefa).
-- Sem tabelas novas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Dia da própria pessoa (data de Brasília). Horários em texto local "AAAA-MM-DDTHH:MI".
CREATE FUNCTION adm_api.time_day(p_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas'); hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
 a timestamptz; b timestamptz;
BEGIN
 IF p_date IS NULL OR p_date > hoje OR p_date < hoje - 62 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha um dia entre hoje e os últimos 62 dias.';
 END IF;
 PERFORM adm_private.close_stale_sessions();
 a := p_date::timestamp AT TIME ZONE 'America/Sao_Paulo';
 b := (p_date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
 RETURN jsonb_build_object('date', p_date, 'today', hoje, 'now', adm_private.agenda_local(now()),
  'canEdit', adm_private.has_module('tarefas', true), 'dailyHours', adm_private.daily_hours(who),
  'entries', coalesce((SELECT jsonb_agg(adm_private.session_json(s) || jsonb_build_object(
     'start', adm_private.agenda_local(s.started_at), 'end', adm_private.agenda_local(coalesce(s.ended_at, now()))) ORDER BY s.started_at)
    FROM adm_private.time_sessions s
    WHERE s.user_id = who AND s.deleted_at IS NULL AND s.started_at < b AND coalesce(s.ended_at, now()) > a), '[]'::jsonb),
  'events', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'companyId', e.company_id,
     'company', adm_private.company_name(e.company_id),
     'start', adm_private.agenda_local(greatest(e.starts_at, a)), 'end', adm_private.agenda_local(least(e.ends_at, b))) ORDER BY e.starts_at)
    FROM adm_private.events e
    WHERE e.deleted_at IS NULL AND NOT e.all_day AND e.company_id IS NOT NULL AND e.starts_at < b AND e.ends_at > a
     AND (e.owner_id = who OR who = ANY (e.participants)) AND adm_private.tasks_sees(e.company_id)
     AND EXISTS (SELECT 1 FROM adm_private.companies c WHERE c.id = e.company_id AND c.deleted_at IS NULL)), '[]'::jsonb),
  'tasks', coalesce((SELECT jsonb_agg(jsonb_build_object('companyId', r.company_id, 'company', adm_private.company_name(r.company_id),
     'routineId', r.routine_id, 'key', r.due_key, 'doneAt', adm_private.agenda_local(r.done_at),
     'name', (SELECT x->>'nome' FROM adm_private.company_routines cr, jsonb_array_elements(cr.doc->'rotinas') x
       WHERE cr.company_id = r.company_id AND x->>'id' = r.routine_id),
     'hasTime', EXISTS (SELECT 1 FROM adm_private.time_sessions s WHERE s.company_id = r.company_id AND s.routine_id = r.routine_id
       AND s.due_key = r.due_key AND s.deleted_at IS NULL)) ORDER BY r.done_at)
    FROM adm_private.task_records r
    WHERE r.done_by = who AND r.done_at >= a AND r.done_at < b AND adm_private.tasks_sees(r.company_id)
     AND adm_private.task_routine_exists(r.company_id, r.routine_id)
     AND EXISTS (SELECT 1 FROM adm_private.companies c WHERE c.id = r.company_id AND c.deleted_at IS NULL)), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL AND c.status IN ('ativa', 'implantacao') AND adm_private.tasks_sees(c.id)), '[]'::jsonb));
END $$;

-- Lança vários períodos da própria pessoa de uma vez (tudo ou nada).
-- p_items: [{company, start, end, routine?, key?, note?}], start/end em horário de Brasília.
CREATE FUNCTION adm_api.time_fill(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('tarefas', true); it jsonb; n integer := 0; rot text;
 v_company uuid; v_routine text; v_key date; a timestamptz; b timestamptz; s adm_private.time_sessions; ids jsonb := '[]'::jsonb;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Envie de 1 a 30 períodos.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time:' || who::text));
 PERFORM adm_private.close_stale_sessions();
 FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  n := n + 1;
  rot := 'Período ' || n || ': ';
  BEGIN
   v_company := (it->>'company')::uuid;
   a := (it->>'start')::timestamp AT TIME ZONE 'America/Sao_Paulo';
   b := (it->>'end')::timestamp AT TIME ZONE 'America/Sao_Paulo';
   v_routine := nullif(it->>'routine', '');
   v_key := nullif(it->>'key', '')::date;
  EXCEPTION WHEN others THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'dados inválidos.';
  END;
  IF v_company IS NULL OR a IS NULL OR b IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'informe empresa, início e fim.'; END IF;
  IF b <= a OR b - a > interval '12 hours' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'o fim deve ser depois do início (até 12 horas).'; END IF;
  IF b > now() + interval '5 minutes' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'não é possível lançar tempo no futuro.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = v_company AND deleted_at IS NULL) OR NOT adm_private.tasks_sees(v_company) THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = rot || 'empresa não encontrada.';
  END IF;
  IF (v_routine IS NULL) <> (v_key IS NULL) OR (v_routine IS NOT NULL AND v_routine !~ '^[a-z0-9-]{1,40}$') THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = rot || 'tarefa inválida.';
  END IF;
  IF v_routine IS NOT NULL AND NOT adm_private.task_routine_exists(v_company, v_routine) THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = rot || 'tarefa não encontrada. Recarregue a página.';
  END IF;
  IF EXISTS (SELECT 1 FROM adm_private.time_sessions x WHERE x.user_id = who AND x.deleted_at IS NULL
    AND x.started_at < b AND coalesce(x.ended_at, now()) > a) THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = rot || 'já existe tempo registrado nesse horário (' ||
    to_char(a AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') || '–' || to_char(b AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') || ').';
  END IF;
  INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, last_seen_at, source, note, updated_by)
  VALUES (who, v_company, v_routine, v_key, a, b, b, 'manual', left(coalesce(nullif(btrim(it->>'note'), ''), 'Fechar o dia'), 500), who)
  RETURNING * INTO s;
  ids := ids || to_jsonb(s.id::text);
 END LOOP;
 PERFORM adm_private.audit_log(who, 'time.fill', 'time_session', NULL, jsonb_build_object('count', n, 'ids', ids));
 RETURN jsonb_build_object('count', n);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.time_day(date), adm_api.time_fill(jsonb) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('012_fechar_dia');
NOTIFY pgrst, 'reload schema';
COMMIT;
