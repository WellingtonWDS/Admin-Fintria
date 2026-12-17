-- Fase 15 — CRM: leads em funil (novo → ganho/perdido), atividades com data (entram na Agenda
-- e avisam o responsável), histórico do lead e ligação com as propostas: proposta enviada
-- leva o lead para "Proposta enviada" e proposta aceita fecha o lead como ganho.
-- O n8n cria leads do formulário de contato (int_lead_create, conta de integração).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.modules (key, name, description, position, available) VALUES
 ('crm', 'CRM', 'Leads, funil comercial, atividades e indicadores, do primeiro contato até o contrato.', 15, true);

-- Ordem das etapas do funil (perdido fica fora da sequência).
CREATE FUNCTION adm_private.crm_stage_order(p_stage text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT array_position(ARRAY['novo', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'ganho'], p_stage)
$$;

CREATE TABLE adm_private.leads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
 name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 200),
 contact_name text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 160),
 email text NOT NULL DEFAULT '' CHECK (length(email) <= 254),
 phone text NOT NULL DEFAULT '' CHECK (phone ~ '^[0-9]{0,13}$'),
 document text NOT NULL DEFAULT '' CHECK (length(document) <= 40),
 source text NOT NULL DEFAULT 'outro' CHECK (source IN ('indicacao', 'site', 'formulario', 'instagram', 'linkedin', 'evento', 'contador', 'outro')),
 segment text NOT NULL DEFAULT '' CHECK (length(segment) <= 120),
 revenue numeric(14,2) CHECK (revenue >= 0),
 value numeric(14,2) CHECK (value >= 0),
 owner_id uuid REFERENCES adm_private.users ON DELETE SET NULL,
 stage text NOT NULL DEFAULT 'novo' CHECK (stage IN ('novo', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'ganho', 'perdido')),
 lost_reason text NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 1000),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
 stage_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 deleted_at timestamptz,
 CHECK (stage <> 'perdido' OR btrim(lost_reason) <> ''),
 CHECK ((stage IN ('ganho', 'perdido')) = (closed_at IS NOT NULL))
);
CREATE INDEX leads_open ON adm_private.leads (stage) WHERE deleted_at IS NULL;

-- Histórico: criação, troca de etapa, notas e ligação com propostas. user_id nulo = automático.
CREATE TABLE adm_private.lead_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 lead_id uuid NOT NULL REFERENCES adm_private.leads ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('criado', 'etapa', 'nota', 'proposta')),
 text text NOT NULL DEFAULT '' CHECK (length(text) <= 4000),
 from_stage text,
 to_stage text,
 user_id uuid REFERENCES adm_private.users ON DELETE SET NULL,
 at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_events_lead ON adm_private.lead_events (lead_id, at);

-- Atividades (próximos passos). Com data: compromisso na Agenda do responsável (event_id).
CREATE TABLE adm_private.lead_activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 lead_id uuid NOT NULL REFERENCES adm_private.leads ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('ligacao', 'reuniao', 'email', 'retorno', 'outro')),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
 due_at timestamptz,
 owner_id uuid REFERENCES adm_private.users ON DELETE SET NULL,
 event_id uuid REFERENCES adm_private.events ON DELETE SET NULL,
 done_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE INDEX lead_activities_lead ON adm_private.lead_activities (lead_id);
CREATE INDEX lead_activities_open ON adm_private.lead_activities (owner_id, due_at) WHERE done_at IS NULL;

ALTER TABLE adm_private.proposals ADD COLUMN lead_id uuid REFERENCES adm_private.leads ON DELETE SET NULL;
CREATE INDEX proposals_lead ON adm_private.proposals (lead_id) WHERE lead_id IS NOT NULL;

ALTER TABLE adm_private.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.lead_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.lead_activities ENABLE ROW LEVEL SECURITY;

ALTER TABLE adm_private.outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE adm_private.outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta',
 'comunicacao.recebida', 'proposta.aceita', 'proposta.recusada', 'contrato.assinado', 'implantacao.pendente', 'checklist.atribuido',
 'crm.atividade', 'crm.lead'));

-- Funções internas -----------------------------------------------------------------------------
CREATE FUNCTION adm_private.lead_json(l adm_private.leads) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', l.id, 'number', l.number, 'name', l.name, 'contactName', l.contact_name, 'email', l.email,
  'phone', l.phone, 'document', l.document, 'source', l.source, 'segment', l.segment, 'revenue', l.revenue, 'value', l.value,
  'ownerId', l.owner_id, 'owner', adm_private.user_name(l.owner_id), 'stage', l.stage, 'lostReason', l.lost_reason, 'notes', l.notes,
  'stageAt', l.stage_at, 'closedAt', l.closed_at, 'revision', l.revision, 'createdAt', l.created_at,
  'createdBy', adm_private.user_name(l.created_by), 'updatedAt', l.updated_at, 'updatedBy', adm_private.user_name(l.updated_by),
  -- Etapas pelas quais o lead já passou (para a conversão por etapa).
  'reached', (SELECT jsonb_agg(DISTINCT s) FROM (SELECT l.stage AS s UNION SELECT to_stage FROM adm_private.lead_events
    WHERE lead_id = l.id AND kind = 'etapa' AND to_stage IS NOT NULL) x),
  -- Próxima atividade em aberto.
  'next', (SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'description', a.description, 'due', adm_private.agenda_local(a.due_at),
     'late', a.due_at < now()) FROM adm_private.lead_activities a WHERE a.lead_id = l.id AND a.done_at IS NULL
    ORDER BY a.due_at NULLS LAST, a.created_at LIMIT 1),
  -- Proposta mais recente ligada ao lead.
  'proposal', (SELECT jsonb_build_object('id', p.id, 'number', p.number, 'status', p.status, 'viewCount', p.view_count,
     'viewedAt', p.viewed_at, 'sentAt', p.sent_at) FROM adm_private.proposals p WHERE p.lead_id = l.id ORDER BY p.number DESC LIMIT 1))
$$;

CREATE FUNCTION adm_private.lead_log(p_lead uuid, p_kind text, p_text text, p_from text DEFAULT NULL, p_to text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 INSERT INTO adm_private.lead_events (lead_id, kind, text, from_stage, to_stage, user_id)
 VALUES (p_lead, p_kind, coalesce(p_text, ''), p_from, p_to, adm_private.actor())
$$;

-- Troca de etapa (com o registro no histórico). Reabrir (sair de ganho/perdido) limpa o fechamento.
CREATE FUNCTION adm_private.lead_set_stage(l adm_private.leads, p_stage text, p_reason text) RETURNS adm_private.leads
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE antes text := l.stage;
BEGIN
 IF p_stage = l.stage THEN RETURN l; END IF;
 IF p_stage = 'perdido' AND btrim(coalesce(p_reason, '')) = '' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe o motivo da perda.';
 END IF;
 UPDATE adm_private.leads SET stage = p_stage, stage_at = now(),
  lost_reason = CASE WHEN p_stage = 'perdido' THEN btrim(p_reason) ELSE '' END,
  closed_at = CASE WHEN p_stage IN ('ganho', 'perdido') THEN now() END,
  revision = revision + 1, updated_at = now(), updated_by = coalesce(adm_private.actor(), updated_by)
 WHERE id = l.id RETURNING * INTO l;
 PERFORM adm_private.lead_log(l.id, 'etapa', CASE WHEN p_stage = 'perdido' THEN btrim(p_reason) ELSE '' END,
  antes, p_stage);
 RETURN l;
END $$;

CREATE FUNCTION adm_private.lock_lead(p_id uuid, p_revision integer) RETURNS adm_private.leads
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE l adm_private.leads;
BEGIN
 SELECT * INTO l FROM adm_private.leads WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Lead não encontrado.'; END IF;
 IF p_revision IS NOT NULL AND l.revision <> p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este lead foi alterado por outra pessoa. Recarregue a página.';
 END IF;
 RETURN l;
END $$;

-- Proposta ligada a um lead: enviada → "Proposta enviada" (se o lead estava antes disso) e o valor
-- do lead passa a ser o do plano recomendado; aceita → ganho.
CREATE FUNCTION adm_private.proposals_lead_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE l adm_private.leads; preco numeric;
BEGIN
 IF NEW.lead_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
 SELECT * INTO l FROM adm_private.leads WHERE id = NEW.lead_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NEW.status = 'enviada' THEN
  SELECT (x->>'preco')::numeric INTO preco FROM jsonb_array_elements(NEW.snapshot->'public'->'planos') x
  ORDER BY coalesce((x->>'recomendado')::boolean, false) DESC LIMIT 1;
  IF preco IS NOT NULL THEN UPDATE adm_private.leads SET value = preco WHERE id = l.id RETURNING * INTO l; END IF;
  PERFORM adm_private.lead_log(l.id, 'proposta', 'Proposta nº ' || NEW.number || ' enviada.');
  IF adm_private.crm_stage_order(l.stage) < 4 THEN PERFORM adm_private.lead_set_stage(l, 'proposta', NULL); END IF;
 ELSIF NEW.status = 'aceita' THEN
  IF NEW.decision ? 'price' THEN UPDATE adm_private.leads SET value = (NEW.decision->>'price')::numeric WHERE id = l.id RETURNING * INTO l; END IF;
  PERFORM adm_private.lead_log(l.id, 'proposta', 'Proposta nº ' || NEW.number || ' aceita' || coalesce(' (plano ' || (NEW.decision->>'planName') || ')', '') || '.');
  PERFORM adm_private.lead_set_stage(l, 'ganho', NULL);
 ELSIF NEW.status = 'recusada' THEN
  PERFORM adm_private.lead_log(l.id, 'proposta', 'Proposta nº ' || NEW.number || ' recusada pelo cliente' || coalesce(': ' || nullif(NEW.decision->>'reason', ''), '') || '.');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER proposals_lead_stage AFTER UPDATE OF status ON adm_private.proposals
 FOR EACH ROW EXECUTE FUNCTION adm_private.proposals_lead_stage();

-- Compromisso na Agenda de uma atividade com data (cria, altera ou apaga).
CREATE FUNCTION adm_private.activity_event(a adm_private.lead_activities) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE e adm_private.events; nome text := (SELECT name FROM adm_private.leads WHERE id = a.lead_id);
 tipo text := CASE a.kind WHEN 'ligacao' THEN 'Ligação' WHEN 'reuniao' THEN 'Reunião' WHEN 'email' THEN 'E-mail'
  WHEN 'retorno' THEN 'Retorno' ELSE 'Atividade' END;
BEGIN
 IF a.event_id IS NOT NULL THEN SELECT * INTO e FROM adm_private.events WHERE id = a.event_id; END IF;
 IF a.due_at IS NULL OR a.owner_id IS NULL THEN
  IF e.id IS NOT NULL AND e.deleted_at IS NULL THEN
   UPDATE adm_private.events SET deleted_at = now(), deleted_by = adm_private.actor(), revision = revision + 1 WHERE id = e.id RETURNING * INTO e;
   PERFORM adm_private.event_sync_plan(e);
  END IF;
  RETURN NULL;
 END IF;
 IF e.id IS NULL OR e.deleted_at IS NOT NULL THEN
  INSERT INTO adm_private.events (title, description, starts_at, ends_at, owner_id, updated_by)
  VALUES (left(tipo || ': ' || nome, 160), left(a.description || E'\n\nLead no CRM.', 5000), a.due_at,
   a.due_at + CASE WHEN a.kind = 'reuniao' THEN interval '1 hour' ELSE interval '30 minutes' END, a.owner_id, adm_private.actor())
  RETURNING * INTO e;
 ELSE
  UPDATE adm_private.events SET title = left(tipo || ': ' || nome, 160), description = left(a.description || E'\n\nLead no CRM.', 5000),
   starts_at = a.due_at, ends_at = a.due_at + (ends_at - starts_at), owner_id = a.owner_id,
   revision = revision + 1, updated_at = now(), updated_by = adm_private.actor()
  WHERE id = e.id RETURNING * INTO e;
 END IF;
 PERFORM adm_private.event_sync_plan(e);
 RETURN e.id;
END $$;

CREATE FUNCTION adm_private.activity_json(a adm_private.lead_activities) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'description', a.description, 'due', adm_private.agenda_local(a.due_at),
  'late', a.done_at IS NULL AND a.due_at < now(), 'ownerId', a.owner_id, 'owner', adm_private.user_name(a.owner_id),
  'eventId', a.event_id, 'doneAt', a.done_at, 'createdAt', a.created_at, 'createdBy', adm_private.user_name(a.created_by))
$$;

-- API: equipe -------------------------------------------------------------------------------
CREATE FUNCTION adm_api.crm_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('crm');
 RETURN jsonb_build_object('canEdit', adm_private.has_module('crm', true),
  'canPropose', adm_private.has_module('propostas', true),
  'users', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY u.name)
    FROM adm_private.users u WHERE u.active), '[]'::jsonb),
  'leads', coalesce((SELECT jsonb_agg(adm_private.lead_json(l) ORDER BY l.stage_at DESC) FROM (
    SELECT * FROM adm_private.leads WHERE deleted_at IS NULL ORDER BY stage_at DESC LIMIT 2000) l), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.crm_lead_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE l adm_private.leads;
BEGIN
 PERFORM adm_private.require_module('crm');
 SELECT * INTO l FROM adm_private.leads WHERE id = p_id AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Lead não encontrado.'; END IF;
 RETURN adm_private.lead_json(l) || jsonb_build_object(
  'activities', coalesce((SELECT jsonb_agg(adm_private.activity_json(a) ORDER BY a.done_at IS NOT NULL, a.due_at NULLS LAST, a.created_at)
    FROM adm_private.lead_activities a WHERE a.lead_id = l.id), '[]'::jsonb),
  'history', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'text', e.text, 'from', e.from_stage, 'to', e.to_stage,
    'user', adm_private.user_name(e.user_id), 'at', e.at) ORDER BY e.at DESC, e.id DESC) FROM adm_private.lead_events e WHERE e.lead_id = l.id), '[]'::jsonb),
  'proposals', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'number', p.number, 'status', p.status, 'viewCount', p.view_count,
    'contracts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
      'companyId', c.company_id, 'company', adm_private.company_name(c.company_id)) ORDER BY c.number) FROM adm_private.contracts c WHERE c.proposal_id = p.id), '[]'::jsonb))
    ORDER BY p.number DESC) FROM adm_private.proposals p WHERE p.lead_id = l.id), '[]'::jsonb),
  'canEdit', adm_private.has_module('crm', true), 'canPropose', adm_private.has_module('propostas', true));
END $$;

-- p_doc: { name, contactName, email, phone, document, source, segment, revenue, value, ownerId, notes } (validado pelo backend).
CREATE FUNCTION adm_api.crm_lead_save(p_id uuid, p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); l adm_private.leads; dono uuid := (p_doc->>'ownerId')::uuid;
BEGIN
 IF dono IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = dono AND active) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável inválido.';
 END IF;
 IF p_id IS NULL THEN
  INSERT INTO adm_private.leads (name, contact_name, email, phone, document, source, segment, revenue, value, owner_id, notes, created_by, updated_by)
  VALUES (p_doc->>'name', p_doc->>'contactName', p_doc->>'email', p_doc->>'phone', p_doc->>'document', p_doc->>'source', p_doc->>'segment',
   (p_doc->>'revenue')::numeric, (p_doc->>'value')::numeric, dono, p_doc->>'notes', who, who)
  RETURNING * INTO l;
  PERFORM adm_private.lead_log(l.id, 'criado', '', NULL, 'novo');
  PERFORM adm_private.audit_log(who, 'lead.create', 'lead', l.id::text, jsonb_build_object('number', l.number));
 ELSE
  l := adm_private.lock_lead(p_id, p_revision);
  UPDATE adm_private.leads SET name = p_doc->>'name', contact_name = p_doc->>'contactName', email = p_doc->>'email',
   phone = p_doc->>'phone', document = p_doc->>'document', source = p_doc->>'source', segment = p_doc->>'segment',
   revenue = (p_doc->>'revenue')::numeric, value = (p_doc->>'value')::numeric, owner_id = dono, notes = p_doc->>'notes',
   revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = l.id RETURNING * INTO l;
 END IF;
 RETURN adm_api.crm_lead_get(l.id);
END $$;

CREATE FUNCTION adm_api.crm_lead_stage(p_id uuid, p_revision integer, p_stage text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); l adm_private.leads := adm_private.lock_lead(p_id, p_revision);
BEGIN
 IF adm_private.crm_stage_order(p_stage) IS NULL AND p_stage IS DISTINCT FROM 'perdido' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Etapa inválida.';
 END IF;
 l := adm_private.lead_set_stage(l, p_stage, p_reason);
 PERFORM adm_private.audit_log(who, 'lead.stage', 'lead', l.id::text, jsonb_build_object('stage', p_stage));
 RETURN adm_private.lead_json(l);
END $$;

CREATE FUNCTION adm_api.crm_lead_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); l adm_private.leads := adm_private.lock_lead(p_id, NULL); a adm_private.lead_activities;
BEGIN
 UPDATE adm_private.leads SET deleted_at = now(), updated_by = who WHERE id = l.id;
 -- Compromissos em aberto saem da Agenda.
 FOR a IN SELECT * FROM adm_private.lead_activities WHERE lead_id = l.id AND done_at IS NULL AND event_id IS NOT NULL LOOP
  a.due_at := NULL;
  PERFORM adm_private.activity_event(a);
 END LOOP;
 PERFORM adm_private.audit_log(who, 'lead.delete', 'lead', l.id::text, jsonb_build_object('number', l.number, 'name', l.name));
END $$;

CREATE FUNCTION adm_api.crm_note(p_id uuid, p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); l adm_private.leads := adm_private.lock_lead(p_id, NULL);
BEGIN
 IF btrim(coalesce(p_text, '')) = '' OR length(p_text) > 4000 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escreva a anotação (até 4000 caracteres).'; END IF;
 PERFORM adm_private.lead_log(l.id, 'nota', btrim(p_text));
 RETURN adm_api.crm_lead_get(l.id);
END $$;

-- Atividade nova ou alterada (p_id nulo = nova). p_due_local: 'AAAA-MM-DDTHH:MM' de Brasília ou nulo.
-- Responsável diferente de quem grava recebe aviso.
CREATE FUNCTION adm_api.crm_activity_save(p_id uuid, p_lead uuid, p_kind text, p_description text, p_due_local text, p_owner uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); l adm_private.leads; a adm_private.lead_activities; antes uuid;
 p_due timestamptz := p_due_local::timestamp AT TIME ZONE 'America/Sao_Paulo';
BEGIN
 IF p_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = p_owner AND active) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável inválido.';
 END IF;
 IF p_due IS NOT NULL AND p_owner IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha o responsável da atividade com data.'; END IF;
 IF p_id IS NULL THEN
  l := adm_private.lock_lead(p_lead, NULL);
  INSERT INTO adm_private.lead_activities (lead_id, kind, description, due_at, owner_id, created_by)
  VALUES (l.id, p_kind, coalesce(p_description, ''), p_due, p_owner, who) RETURNING * INTO a;
 ELSE
  SELECT * INTO a FROM adm_private.lead_activities WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Atividade não encontrada.'; END IF;
  l := adm_private.lock_lead(a.lead_id, NULL);
  antes := a.owner_id;
  UPDATE adm_private.lead_activities SET kind = p_kind, description = coalesce(p_description, ''), due_at = p_due, owner_id = p_owner
  WHERE id = a.id RETURNING * INTO a;
 END IF;
 IF a.done_at IS NULL THEN
  UPDATE adm_private.lead_activities SET event_id = adm_private.activity_event(a) WHERE id = a.id RETURNING * INTO a;
 END IF;
 IF a.owner_id IS DISTINCT FROM antes THEN
  PERFORM adm_private.notify(a.owner_id, 'crm.atividade', jsonb_build_object('leadId', l.id, 'lead', l.name, 'kind', a.kind,
   'description', a.description, 'due', adm_private.agenda_local(a.due_at), 'by', adm_private.user_name(who)));
 END IF;
 RETURN adm_api.crm_lead_get(l.id);
END $$;

CREATE FUNCTION adm_api.crm_activity_done(p_id uuid, p_done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); a adm_private.lead_activities;
BEGIN
 UPDATE adm_private.lead_activities SET done_at = CASE WHEN p_done THEN coalesce(done_at, now()) END WHERE id = p_id RETURNING * INTO a;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Atividade não encontrada.'; END IF;
 RETURN adm_api.crm_lead_get(a.lead_id);
END $$;

CREATE FUNCTION adm_api.crm_activity_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('crm', true); a adm_private.lead_activities;
BEGIN
 SELECT * INTO a FROM adm_private.lead_activities WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Atividade não encontrada.'; END IF;
 a.due_at := NULL;
 PERFORM adm_private.activity_event(a);
 DELETE FROM adm_private.lead_activities WHERE id = a.id;
 RETURN adm_api.crm_lead_get(a.lead_id);
END $$;

-- Proposta criada a partir do lead (chamada pelo backend logo depois de salvar a proposta nova).
CREATE FUNCTION adm_api.crm_link_proposal(p_lead uuid, p_proposal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('propostas', true); l adm_private.leads; n integer;
BEGIN
 PERFORM adm_private.require_module('crm', true);
 l := adm_private.lock_lead(p_lead, NULL);
 UPDATE adm_private.proposals SET lead_id = l.id WHERE id = p_proposal AND lead_id IS NULL RETURNING number INTO n;
 IF n IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada.'; END IF;
 PERFORM adm_private.lead_log(l.id, 'proposta', 'Proposta nº ' || n || ' criada.');
END $$;

-- API: n8n (formulário de contato) -------------------------------------------------------------
-- O mesmo e-mail mandado de novo em até 1 hora (formulário enviado duas vezes, reenvio do n8n)
-- devolve o lead já criado.
CREATE FUNCTION adm_api.int_lead_create(p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE l adm_private.leads;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO l FROM adm_private.leads WHERE deleted_at IS NULL AND p_doc->>'email' <> '' AND email = p_doc->>'email'
  AND created_at > now() - interval '1 hour' ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id', l.id, 'number', l.number, 'duplicate', true); END IF;
 INSERT INTO adm_private.leads (name, contact_name, email, phone, source, segment, revenue, notes)
 VALUES (p_doc->>'name', p_doc->>'contactName', p_doc->>'email', p_doc->>'phone', p_doc->>'source', p_doc->>'segment',
  (p_doc->>'revenue')::numeric, p_doc->>'notes')
 RETURNING * INTO l;
 PERFORM adm_private.lead_log(l.id, 'criado', 'Pelo formulário de contato.', NULL, 'novo');
 PERFORM adm_private.audit_log(NULL, 'lead.create', 'lead', l.id::text, jsonb_build_object('number', l.number, 'source', l.source));
 -- Avisa quem pode editar o CRM (administradores e quem tem escrita no módulo).
 PERFORM adm_private.notify(u.id, 'crm.lead', jsonb_build_object('leadId', l.id, 'lead', l.name, 'contactName', l.contact_name,
  'email', l.email, 'phone', l.phone, 'notes', l.notes))
 FROM adm_private.users u WHERE u.active AND (u.is_admin OR EXISTS (SELECT 1 FROM adm_private.user_modules m
  WHERE m.user_id = u.id AND m.module_key = 'crm' AND m.access = 'write'));
 RETURN jsonb_build_object('id', l.id, 'number', l.number, 'duplicate', false);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.crm_load(), adm_api.crm_lead_get(uuid), adm_api.crm_lead_save(uuid, integer, jsonb),
 adm_api.crm_lead_stage(uuid, integer, text, text), adm_api.crm_lead_delete(uuid), adm_api.crm_note(uuid, text),
 adm_api.crm_activity_save(uuid, uuid, text, text, text, uuid), adm_api.crm_activity_done(uuid, boolean),
 adm_api.crm_activity_delete(uuid), adm_api.crm_link_proposal(uuid, uuid)
 TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.int_lead_create(jsonb) TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('031_crm');
NOTIFY pgrst, 'reload schema';
COMMIT;
