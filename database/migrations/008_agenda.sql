-- Fase 6 — Agenda e Google Agenda: compromissos da equipe (gerais ou de uma empresa), a conexão
-- de cada pessoa com o próprio Google Agenda (token de acesso guardado cifrado pelo servidor,
-- com a mesma chave do cofre, VAULT_KEY) e o controle do que já foi enviado ao Google.
-- As datas e horas são sempre do horário de Brasília (America/Sao_Paulo).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.modules (key, name, description, position, available) VALUES
 ('agenda', 'Agenda', 'Compromissos da equipe e das empresas, tarefas no calendário e conexão com o Google Agenda.', 42, true);

-- Compromissos. company_id nulo = compromisso geral da Fintria. Dia inteiro: starts_at é o
-- primeiro dia e ends_at o último dia (inclusive), ambos à meia-noite de Brasília.
-- private = só o dono e os participantes veem.
CREATE TABLE adm_private.events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid REFERENCES adm_private.companies ON DELETE CASCADE,
 title text NOT NULL CHECK (title = btrim(title) AND length(title) BETWEEN 1 AND 160),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
 location text NOT NULL DEFAULT '' CHECK (length(location) <= 500),
 all_day boolean NOT NULL DEFAULT false,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL,
 owner_id uuid NOT NULL REFERENCES adm_private.users,
 participants uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(participants) <= 30),
 private boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 deleted_at timestamptz,
 deleted_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 CHECK (ends_at >= starts_at AND ends_at - starts_at <= interval '62 days'),
 CHECK (all_day OR ends_at > starts_at)
);
CREATE INDEX events_range ON adm_private.events (starts_at, ends_at) WHERE deleted_at IS NULL;
CREATE INDEX events_company ON adm_private.events (company_id) WHERE deleted_at IS NULL;

-- Conexão de cada pessoa com o Google Agenda. token_cipher = token de renovação (refresh token)
-- cifrado pelo servidor (server/vault.js) com "google:<id da pessoa>" como dado associado.
CREATE TABLE adm_private.google_accounts (
 user_id uuid PRIMARY KEY REFERENCES adm_private.users ON DELETE CASCADE,
 email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
 calendar_id text NOT NULL DEFAULT 'primary' CHECK (length(calendar_id) BETWEEN 1 AND 300),
 token_cipher text NOT NULL CHECK (length(token_cipher) <= 4000 AND token_cipher ~ '^[A-Za-z0-9_-]+:[A-Za-z0-9_.-]+$'),
 status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'erro')),
 last_error text NOT NULL DEFAULT '' CHECK (length(last_error) <= 500),
 connected_at timestamptz NOT NULL DEFAULT now(),
 last_sync_at timestamptz
);

-- Cópia de cada compromisso no Google de cada pessoa envolvida (dono e participantes conectados).
-- state: pendente (enviar), ok, erro (tentar de novo), remover (apagar do Google).
CREATE TABLE adm_private.event_sync (
 event_id uuid NOT NULL REFERENCES adm_private.events ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 google_event_id text CHECK (google_event_id IS NULL OR length(google_event_id) BETWEEN 1 AND 1024),
 state text NOT NULL CHECK (state IN ('pendente', 'ok', 'erro', 'remover')),
 attempts integer NOT NULL DEFAULT 0,
 last_error text NOT NULL DEFAULT '' CHECK (length(last_error) <= 500),
 synced_revision integer,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (event_id, user_id)
);
CREATE INDEX event_sync_user ON adm_private.event_sync (user_id) WHERE state <> 'ok';

ALTER TABLE adm_private.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.google_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.event_sync ENABLE ROW LEVEL SECURITY;

-- Regras de acesso --------------------------------------------------------------------------
-- Empresa ao alcance da pessoa: todas (admin ou visão "todas") ou só as vinculadas.
CREATE FUNCTION adm_private.agenda_sees_company(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL)
  AND (adm_private.sees_all_companies(adm_private.actor())
   OR EXISTS (SELECT 1 FROM adm_private.company_members WHERE company_id = p_company AND user_id = adm_private.actor()))
$$;

-- Vê o compromisso: quem está nele sempre; os demais só se não for particular e for geral
-- ou de uma empresa ao seu alcance.
CREATE FUNCTION adm_private.agenda_sees(e adm_private.events) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('agenda') AND (e.owner_id = adm_private.actor() OR adm_private.actor() = ANY (e.participants)
  OR (NOT e.private AND (e.company_id IS NULL OR adm_private.agenda_sees_company(e.company_id))))
$$;

-- Altera: quem está no compromisso ou um administrador, com escrita no módulo.
CREATE FUNCTION adm_private.agenda_can_edit(e adm_private.events) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.has_module('agenda', true) AND adm_private.agenda_sees(e)
  AND (e.owner_id = adm_private.actor() OR adm_private.actor() = ANY (e.participants) OR adm_private.is_admin())
$$;

CREATE FUNCTION adm_private.agenda_local(t timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT to_char(t AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI')
$$;

CREATE FUNCTION adm_private.event_json(e adm_private.events) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', e.id, 'companyId', e.company_id,
  'company', (SELECT coalesce(nullif(c.trade_name, ''), c.legal_name) FROM adm_private.companies c WHERE c.id = e.company_id),
  'title', e.title, 'description', e.description, 'location', e.location, 'allDay', e.all_day,
  'start', adm_private.agenda_local(e.starts_at), 'end', adm_private.agenda_local(e.ends_at),
  'ownerId', e.owner_id, 'owner', (SELECT name FROM adm_private.users WHERE id = e.owner_id),
  'participants', to_jsonb(e.participants), 'private', e.private, 'revision', e.revision,
  'canEdit', adm_private.agenda_can_edit(e), 'canDelete', adm_private.has_module('agenda', true) AND (e.owner_id = adm_private.actor() OR adm_private.is_admin()),
  'updatedAt', e.updated_at, 'updatedBy', (SELECT name FROM adm_private.users WHERE id = e.updated_by),
  'sync', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', s.user_id, 'state', s.state, 'error', s.last_error) ORDER BY s.user_id)
    FROM adm_private.event_sync s WHERE s.event_id = e.id AND s.state <> 'remover'), '[]'::jsonb))
$$;

-- Atualiza a lista de cópias no Google depois de criar, alterar ou apagar um compromisso.
CREATE FUNCTION adm_private.event_sync_plan(e adm_private.events) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE pessoas uuid[] := CASE WHEN e.deleted_at IS NULL THEN array_append(e.participants, e.owner_id) ELSE '{}' END;
BEGIN
 -- Quem saiu (ou compromisso apagado): apaga do Google o que já foi enviado.
 DELETE FROM adm_private.event_sync WHERE event_id = e.id AND google_event_id IS NULL AND NOT (user_id = ANY (pessoas));
 UPDATE adm_private.event_sync SET state = 'remover', attempts = 0, last_error = '', updated_at = now()
 WHERE event_id = e.id AND NOT (user_id = ANY (pessoas)) AND state <> 'remover';
 -- Quem está no compromisso e tem o Google conectado: envia (de novo).
 INSERT INTO adm_private.event_sync (event_id, user_id, state)
 SELECT e.id, g.user_id, 'pendente' FROM adm_private.google_accounts g WHERE g.user_id = ANY (pessoas)
 ON CONFLICT (event_id, user_id) DO UPDATE SET state = 'pendente', attempts = 0, last_error = '', updated_at = now();
END $$;

-- API: leitura ---------------------------------------------------------------------------------
-- Compromissos que tocam o período (datas de Brasília), equipe, empresas e a conexão com o Google.
CREATE FUNCTION adm_api.agenda_load(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda');
 ini timestamptz := p_from::timestamp AT TIME ZONE 'America/Sao_Paulo';
 fim timestamptz := (p_to + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.';
 END IF;
 RETURN jsonb_build_object(
  'me', who,
  'canEdit', adm_private.has_module('agenda', true),
  'isAdmin', adm_private.is_admin(),
  'hasTasks', adm_private.has_module('tarefas'),
  'tasksWrite', adm_private.has_module('tarefas', true),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'google', EXISTS (SELECT 1 FROM adm_private.google_accounts g WHERE g.user_id = u.id))
     ORDER BY lower(u.name)) FROM adm_private.users u
    WHERE u.active AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.user_modules m WHERE m.user_id = u.id AND m.module_key = 'agenda'))), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'status', c.status)
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL AND adm_private.agenda_sees_company(c.id)), '[]'::jsonb),
  'google', (SELECT jsonb_build_object('email', g.email, 'status', g.status, 'error', g.last_error, 'connectedAt', g.connected_at, 'lastSyncAt', g.last_sync_at)
    FROM adm_private.google_accounts g WHERE g.user_id = who),
  'events', coalesce((SELECT jsonb_agg(adm_private.event_json(e) ORDER BY e.starts_at, lower(e.title))
    FROM adm_private.events e WHERE e.deleted_at IS NULL AND e.starts_at < fim AND
     (CASE WHEN e.all_day THEN e.ends_at + interval '1 day' ELSE e.ends_at END) > ini AND adm_private.agenda_sees(e)), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.agenda_event_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda'); e adm_private.events;
BEGIN
 SELECT * INTO e FROM adm_private.events WHERE id = p_id AND deleted_at IS NULL;
 IF NOT FOUND OR NOT adm_private.agenda_sees(e) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Compromisso não encontrado.'; END IF;
 RETURN adm_private.event_json(e);
END $$;

-- API: compromissos ------------------------------------------------------------------------------
-- p_id nulo cria (o dono é quem cria). p_start/p_end: horário de Brasília. Na edição, o dono não muda.
CREATE FUNCTION adm_api.agenda_event_save(p_id uuid, p_revision integer, p_company uuid, p_title text, p_description text,
 p_location text, p_all_day boolean, p_start timestamp, p_end timestamp, p_participants uuid[], p_private boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda', true); e adm_private.events; antes adm_private.events;
 pessoas uuid[] := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_participants, '{}')) x);
BEGIN
 IF p_start IS NULL OR p_end IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe o início e o fim.'; END IF;
 IF coalesce(p_all_day, false) AND (p_start::time <> '00:00' OR p_end::time <> '00:00') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Compromisso de dia inteiro não tem horário.';
 END IF;
 IF p_company IS NOT NULL AND NOT adm_private.agenda_sees_company(p_company) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 IF EXISTS (SELECT 1 FROM unnest(pessoas) x WHERE NOT EXISTS (SELECT 1 FROM adm_private.users u WHERE u.id = x AND u.active)) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Participante inexistente ou inativo.';
 END IF;
 IF p_id IS NULL THEN
  pessoas := array_remove(pessoas, who);
  BEGIN
   INSERT INTO adm_private.events (company_id, title, description, location, all_day, starts_at, ends_at, owner_id, participants, private, updated_by)
   VALUES (p_company, p_title, coalesce(p_description, ''), coalesce(p_location, ''), coalesce(p_all_day, false),
    p_start AT TIME ZONE 'America/Sao_Paulo', p_end AT TIME ZONE 'America/Sao_Paulo', who, pessoas, coalesce(p_private, false), who)
   RETURNING * INTO e;
  EXCEPTION WHEN check_violation THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o título e as datas (o fim deve ser depois do início, até 62 dias).';
  END;
  PERFORM adm_private.audit_log(who, 'agenda.event.create', 'event', e.id::text, jsonb_build_object('company', p_company, 'title', p_title));
 ELSE
  SELECT * INTO antes FROM adm_private.events WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT adm_private.agenda_sees(antes) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Compromisso não encontrado.'; END IF;
  IF NOT adm_private.agenda_can_edit(antes) THEN
   RAISE SQLSTATE 'PT403' USING MESSAGE = 'Só quem está no compromisso (ou um administrador) pode alterá-lo.';
  END IF;
  IF antes.revision <> p_revision THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este compromisso foi alterado por outra pessoa. Recarregue e tente de novo.';
  END IF;
  pessoas := array_remove(pessoas, antes.owner_id);
  BEGIN
   UPDATE adm_private.events SET company_id = p_company, title = p_title, description = coalesce(p_description, ''), location = coalesce(p_location, ''),
    all_day = coalesce(p_all_day, false), starts_at = p_start AT TIME ZONE 'America/Sao_Paulo', ends_at = p_end AT TIME ZONE 'America/Sao_Paulo',
    participants = pessoas, private = coalesce(p_private, false), revision = revision + 1, updated_at = now(), updated_by = who
   WHERE id = p_id RETURNING * INTO e;
  EXCEPTION WHEN check_violation THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o título e as datas (o fim deve ser depois do início, até 62 dias).';
  END;
  PERFORM adm_private.audit_log(who, 'agenda.event.update', 'event', e.id::text, jsonb_build_object('company', e.company_id, 'title', e.title));
 END IF;
 PERFORM adm_private.event_sync_plan(e);
 RETURN adm_private.event_json(e);
END $$;

-- Apaga: o dono ou um administrador.
CREATE FUNCTION adm_api.agenda_event_delete(p_id uuid, p_revision integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda', true); e adm_private.events;
BEGIN
 SELECT * INTO e FROM adm_private.events WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT adm_private.agenda_sees(e) THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Compromisso não encontrado.'; END IF;
 IF e.owner_id <> who AND NOT adm_private.is_admin() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Só quem criou o compromisso (ou um administrador) pode excluí-lo.';
 END IF;
 IF e.revision <> p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este compromisso foi alterado por outra pessoa. Recarregue e tente de novo.';
 END IF;
 UPDATE adm_private.events SET deleted_at = now(), deleted_by = who WHERE id = p_id RETURNING * INTO e;
 PERFORM adm_private.event_sync_plan(e);
 PERFORM adm_private.audit_log(who, 'agenda.event.delete', 'event', e.id::text, jsonb_build_object('company', e.company_id, 'title', e.title));
END $$;

-- API: Google Agenda -------------------------------------------------------------------------------
-- Conexão da própria pessoa (o servidor já cifrou o token). Marca os compromissos dela
-- (de ontem em diante) para envio ao Google.
CREATE FUNCTION adm_api.google_account_save(p_email text, p_cipher text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda');
BEGIN
 INSERT INTO adm_private.google_accounts (user_id, email, token_cipher) VALUES (who, p_email, p_cipher)
 ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, token_cipher = excluded.token_cipher, status = 'ativa', last_error = '', connected_at = now();
 INSERT INTO adm_private.event_sync (event_id, user_id, state)
 SELECT e.id, who, 'pendente' FROM adm_private.events e
 WHERE e.deleted_at IS NULL AND (e.owner_id = who OR who = ANY (e.participants)) AND e.ends_at >= now() - interval '1 day'
 ON CONFLICT (event_id, user_id) DO UPDATE SET state = 'pendente', attempts = 0, last_error = '', updated_at = now();
 PERFORM adm_private.audit_log(who, 'google.connect', 'user', who::text, jsonb_build_object('email', p_email));
END $$;

-- Token cifrado da própria pessoa (só o servidor recebe; o navegador nunca vê).
CREATE FUNCTION adm_api.google_account_token() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda');
BEGIN
 RETURN (SELECT jsonb_build_object('userId', g.user_id, 'email', g.email, 'calendarId', g.calendar_id, 'status', g.status, 'cipher', g.token_cipher)
  FROM adm_private.google_accounts g WHERE g.user_id = who);
END $$;

-- Resultado de uma consulta ao Google da própria pessoa (conexão em ordem ou com erro).
CREATE FUNCTION adm_api.google_account_status(p_ok boolean, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda');
BEGIN
 UPDATE adm_private.google_accounts SET status = CASE WHEN p_ok THEN 'ativa' ELSE 'erro' END,
  last_error = CASE WHEN p_ok THEN '' ELSE left(coalesce(p_error, ''), 500) END,
  last_sync_at = CASE WHEN p_ok THEN now() ELSE last_sync_at END
 WHERE user_id = who;
END $$;

-- Desconecta: devolve o token cifrado (para o servidor revogá-lo no Google) e esquece a conexão.
-- Os compromissos já enviados continuam no Google da pessoa.
CREATE FUNCTION adm_api.google_account_delete() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); g adm_private.google_accounts;
BEGIN
 DELETE FROM adm_private.google_accounts WHERE user_id = who RETURNING * INTO g;
 IF NOT FOUND THEN RETURN NULL; END IF;
 DELETE FROM adm_private.event_sync WHERE user_id = who;
 PERFORM adm_private.audit_log(who, 'google.disconnect', 'user', who::text, jsonb_build_object('email', g.email));
 RETURN jsonb_build_object('userId', who, 'cipher', g.token_cipher);
END $$;

-- Envios ao Google a fazer. Com p_event: as cópias daquele compromisso (quem pode alterá-lo,
-- logo depois de salvar). Sem p_event: as pendências da própria pessoa (até 20).
-- Inclui o token cifrado de cada pessoa: o servidor usa e descarta.
CREATE FUNCTION adm_api.agenda_sync_jobs(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda'); e adm_private.events;
BEGIN
 IF p_event IS NOT NULL THEN
  SELECT * INTO e FROM adm_private.events WHERE id = p_event;
  IF NOT FOUND OR NOT adm_private.has_module('agenda', true)
   OR NOT (e.owner_id = who OR who = ANY (e.participants) OR adm_private.is_admin()) THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = 'Compromisso não encontrado.';
  END IF;
 END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('eventId', s.event_id, 'userId', s.user_id, 'state', s.state, 'googleEventId', s.google_event_id,
   'calendarId', g.calendar_id, 'cipher', g.token_cipher,
   'event', CASE WHEN ev.deleted_at IS NULL THEN adm_private.event_json(ev) END))
  FROM (SELECT * FROM adm_private.event_sync x
    WHERE (p_event IS NULL AND x.user_id = who AND x.attempts < 5 AND x.state <> 'ok') OR (x.event_id = p_event AND x.state <> 'ok')
    ORDER BY x.updated_at LIMIT 20) s
  JOIN adm_private.google_accounts g ON g.user_id = s.user_id AND g.status = 'ativa'
  JOIN adm_private.events ev ON ev.id = s.event_id), '[]'::jsonb);
END $$;

-- Resultado de um envio. p_revision: a versão enviada (se o compromisso mudou nesse meio-tempo,
-- continua pendente). p_account_error: o Google recusou a conexão da pessoa (precisa reconectar).
CREATE FUNCTION adm_api.agenda_sync_done(p_event uuid, p_user uuid, p_google_id text, p_revision integer, p_ok boolean, p_error text, p_account_error boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('agenda'); e adm_private.events; s adm_private.event_sync;
BEGIN
 SELECT * INTO e FROM adm_private.events WHERE id = p_event;
 SELECT * INTO s FROM adm_private.event_sync WHERE event_id = p_event AND user_id = p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_user <> who AND NOT (adm_private.has_module('agenda', true) AND (e.owner_id = who OR who = ANY (e.participants) OR adm_private.is_admin())) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Compromisso não encontrado.';
 END IF;
 IF p_ok AND s.state = 'remover' THEN
  DELETE FROM adm_private.event_sync WHERE event_id = p_event AND user_id = p_user;
 ELSIF p_ok THEN
  UPDATE adm_private.event_sync SET google_event_id = coalesce(p_google_id, google_event_id),
   state = CASE WHEN e.deleted_at IS NOT NULL THEN 'remover' WHEN e.revision > coalesce(p_revision, 0) THEN 'pendente' ELSE 'ok' END,
   attempts = 0, last_error = '', synced_revision = p_revision, updated_at = now()
  WHERE event_id = p_event AND user_id = p_user;
 ELSE
  UPDATE adm_private.event_sync SET state = CASE WHEN state = 'remover' THEN 'remover' ELSE 'erro' END,
   google_event_id = coalesce(p_google_id, google_event_id),
   attempts = attempts + 1, last_error = left(coalesce(p_error, ''), 500), updated_at = now()
  WHERE event_id = p_event AND user_id = p_user;
 END IF;
 IF p_account_error THEN
  UPDATE adm_private.google_accounts SET status = 'erro', last_error = left(coalesce(p_error, ''), 500) WHERE user_id = p_user;
 END IF;
END $$;

GRANT EXECUTE ON FUNCTION adm_api.agenda_load(date, date), adm_api.agenda_event_get(uuid),
 adm_api.agenda_event_save(uuid, integer, uuid, text, text, text, boolean, timestamp, timestamp, uuid[], boolean),
 adm_api.agenda_event_delete(uuid, integer),
 adm_api.google_account_save(text, text), adm_api.google_account_token(), adm_api.google_account_status(boolean, text),
 adm_api.google_account_delete(), adm_api.agenda_sync_jobs(uuid),
 adm_api.agenda_sync_done(uuid, uuid, text, integer, boolean, text, boolean)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('008_agenda');
NOTIFY pgrst, 'reload schema';
COMMIT;
