-- 042: telas nos módulos certos para os perfis de acesso (041).
-- 1) Ficha de handoff: preenchida em Contratos (contrato assinado), por quem edita Contratos.
--    A aba Implantação (Tarefas) continua mostrando a ficha, só para consulta e sem o valor.
-- 2) Capacidade da equipe: sai da Rentabilidade e vai para Tarefas › Tempo. Veem os gestores de
--    Tarefas e quem tem a Rentabilidade; cadastram férias/ausências os gestores e quem edita a
--    Rentabilidade.
-- 3) Valores de fechamento (preços das propostas, mensalidade/valor dos contratos, parcelas,
--    reajustes, valor do lead no CRM): só para quem EDITA o módulo. Quem só vê recebe o resto.
-- 4) Dados da contratada e modelos de contrato: só o administrador altera.
-- 5) Todos usam Tarefas (registrar tempo, ver as tarefas): os perfis e os usuários sem o módulo
--    passam a ter Tarefas com edição.
-- (Os custos da Precificação em modo "ver" são resumidos no servidor, em /api/pricing.)
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- ------------------------------------------------------------------- 1) handoff ---
CREATE FUNCTION adm_private.require_handoff(p_company uuid, p_write boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid;
BEGIN
 IF adm_private.has_module('contratos', p_write) THEN
  who := adm_private.require_module('contratos', p_write);
  IF NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL)
   OR NOT EXISTS (SELECT 1 FROM adm_private.contracts WHERE company_id = p_company AND status = 'assinado') THEN
   RAISE SQLSTATE 'PT404' USING MESSAGE = 'Empresa não encontrada.';
  END IF;
  RETURN who;
 END IF;
 IF p_write THEN
  PERFORM adm_private.require_actor();
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Quem edita Contratos preenche a ficha de handoff, no contrato assinado.';
 END IF;
 RETURN adm_private.require_task_company(p_company, false);
END $$;

CREATE OR REPLACE FUNCTION adm_api.handoff_get(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_handoff(p_company, false); c adm_private.companies; k adm_private.contracts;
 h adm_private.company_handoffs; ct jsonb;
BEGIN
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 SELECT x.* INTO k FROM adm_private.contracts x WHERE x.company_id = p_company AND x.status = 'assinado'
  AND adm_private.contract_billing(x) = 'mensal' ORDER BY x.signed_at DESC NULLS LAST LIMIT 1;
 SELECT * INTO h FROM adm_private.company_handoffs WHERE company_id = p_company;
 SELECT x INTO ct FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END) x
 ORDER BY coalesce((x->>'main')::boolean, false) DESC LIMIT 1;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('contratos', true),
  -- Valor contratado: só quem edita Contratos vê (a Implantação mostra a ficha sem ele).
  'handoff', CASE WHEN adm_private.has_module('contratos', true) OR h.company_id IS NULL THEN adm_private.handoff_json(h)
    ELSE jsonb_set(adm_private.handoff_json(h), '{doc}', coalesce(h.doc, '{}'::jsonb) - 'valorMensal') END,
  'company', jsonb_build_object('name', adm_private.company_name(c.id), 'legalName', c.legal_name, 'document', c.document,
    'driveUrl', c.drive_url, 'inboxKey', c.inbox_key),
  'signedAt', (k.signed_at AT TIME ZONE 'America/Sao_Paulo')::date,
  'defaults', jsonb_strip_nulls(jsonb_build_object(
    'clienteNome', nullif(k.doc->'signer'->>'name', ''),
    'dataContrato', (k.signed_at AT TIME ZONE 'America/Sao_Paulo')::date,
    'vendedorId', k.created_by,
    'decisorNome', nullif(ct->>'name', ''), 'decisorEmail', nullif(ct->>'email', ''), 'decisorCargo', nullif(ct->>'role', ''),
    'decisorTelefone', nullif(ct->>'phone', ''),
    'regime', CASE WHEN c.tax_regime IN ('simples', 'presumido', 'real') THEN c.tax_regime END,
    'pacote', coalesce(nullif(k.doc->'terms'->>'planName', ''),
      (SELECT p->>'nome' FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id)),
    'valorMensal', CASE WHEN NOT adm_private.has_module('contratos', true) THEN NULL WHEN k.id IS NOT NULL THEN adm_private.contract_current_fee(k, adm_private.today_br())
      ELSE (SELECT f.amount FROM adm_private.company_fees f WHERE f.company_id = c.id ORDER BY f.starts_on DESC LIMIT 1) END)),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name)) FROM adm_private.users u WHERE u.active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_api.handoff_save(p_company uuid, p_revision integer, p_doc jsonb, p_submit boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_handoff(p_company, true); h adm_private.company_handoffs; primeiro boolean := false;
 c adm_private.companies; contatos jsonb; x jsonb; lider uuid; dia date; e adm_private.events; nome text := adm_private.company_name(p_company);
 seg text;
BEGIN
 IF jsonb_typeof(p_doc) IS DISTINCT FROM 'object' THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados da ficha inválidos.'; END IF;
 IF p_doc->>'vendedorId' ~ '^[0-9a-f-]{36}$' AND NOT EXISTS (SELECT 1 FROM adm_private.users WHERE id = (p_doc->>'vendedorId')::uuid) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Vendedor não encontrado.';
 END IF;
 SELECT * INTO h FROM adm_private.company_handoffs WHERE company_id = p_company FOR UPDATE;
 IF h.company_id IS NULL THEN
  IF p_revision IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ficha foi apagada. Recarregue a página.'; END IF;
  INSERT INTO adm_private.company_handoffs (company_id, doc, updated_by) VALUES (p_company, p_doc, who) RETURNING * INTO h;
 ELSE
  IF h.revision IS DISTINCT FROM p_revision THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE = 'A ficha foi alterada por outra pessoa. Recarregue a página e confira.';
  END IF;
  UPDATE adm_private.company_handoffs SET doc = p_doc, revision = revision + 1, updated_at = now(), updated_by = who
  WHERE company_id = p_company RETURNING * INTO h;
 END IF;

 IF coalesce(p_submit, false) AND h.status = 'rascunho' THEN
  primeiro := true;
  -- Contatos do decisor e do financeiro na ficha da empresa (se o e-mail ainda não está lá).
  SELECT * INTO c FROM adm_private.companies WHERE id = p_company FOR UPDATE;
  contatos := CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END;
  FOR x IN SELECT * FROM jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('name', left(coalesce(nullif(p_doc->>'decisorNome', ''), p_doc->>'decisorEmail'), 160), 'role', left(coalesce(p_doc->>'decisorCargo', ''), 80),
     'email', p_doc->>'decisorEmail', 'phone', adm_private.handoff_phone(p_doc->>'decisorTelefone'), 'notes', '',
     'main', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(contatos) y WHERE (y->>'main')::boolean)),
    jsonb_build_object('name', left(coalesce(nullif(p_doc->>'financeiroNome', ''), p_doc->>'financeiroEmail'), 160), 'role', 'Responsável financeiro',
     'email', p_doc->>'financeiroEmail', 'phone', '', 'notes', '', 'main', false))) LOOP
   IF coalesce(x->>'email', '') <> '' AND jsonb_array_length(contatos) < 30
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(contatos) y WHERE lower(y->>'email') = lower(x->>'email')) THEN
    contatos := contatos || jsonb_build_array(x);
   END IF;
  END LOOP;
  seg := CASE p_doc->>'segmento' WHEN 'comercio' THEN 'Comércio' WHEN 'servico' THEN 'Serviço' WHEN 'industria' THEN 'Indústria'
   WHEN 'terceiro' THEN 'Terceiro setor' ELSE '' END;
  UPDATE adm_private.companies SET details = jsonb_set(details, '{contacts}', contatos),
   tax_regime = coalesce(tax_regime, nullif(p_doc->>'regime', '')), segment = CASE WHEN segment = '' THEN seg ELSE segment END,
   revision = revision + 1, updated_at = now(), updated_by = who
  WHERE id = p_company;

  -- Check-in D+7 (próximo dia útil da semana) na Agenda do responsável principal.
  lider := (SELECT user_id FROM adm_private.company_members WHERE company_id = p_company AND lead);
  dia := adm_private.today_br() + 7;
  dia := dia + CASE extract(isodow FROM dia) WHEN 6 THEN 2 WHEN 7 THEN 1 ELSE 0 END;
  INSERT INTO adm_private.events (company_id, title, description, starts_at, ends_at, owner_id, participants, updated_by)
  VALUES (p_company, left('Check-in D+7 — ' || nome, 160),
   left(concat_ws(E'\n', 'Primeiro check-in com o cliente depois do kickoff (ficha de handoff).',
    'Contato: ' || concat_ws(' · ', nullif(p_doc->>'decisorNome', ''), nullif(p_doc->>'decisorEmail', ''), nullif(p_doc->>'decisorTelefone', ''))), 5000),
   (dia + time '10:00') AT TIME ZONE 'America/Sao_Paulo', (dia + time '10:30') AT TIME ZONE 'America/Sao_Paulo',
   coalesce(lider, who), CASE WHEN lider IS NOT NULL AND lider <> who THEN ARRAY[who] ELSE '{}' END, who)
  RETURNING * INTO e;
  PERFORM adm_private.event_sync_plan(e);

  UPDATE adm_private.company_handoffs SET status = 'enviada', submitted_at = now(), submitted_by = who, checkin_event = e.id
  WHERE company_id = p_company RETURNING * INTO h;

  -- Aviso à equipe da empresa (o próprio autor não recebe).
  FOR x IN SELECT to_jsonb(m.user_id) FROM adm_private.company_members m WHERE m.company_id = p_company LOOP
   PERFORM adm_private.notify((x #>> '{}')::uuid, 'handoff.enviada', jsonb_build_object('companyId', p_company, 'company', nome,
    'by', adm_private.user_name(who), 'seller', adm_private.user_name(nullif(p_doc->>'vendedorId', '')::uuid),
    'doc', p_doc, 'checkin', dia));
  END LOOP;
  PERFORM adm_private.audit_log(who, 'handoff.submit', 'company', p_company::text, jsonb_build_object('checkin', dia));
 ELSE
  PERFORM adm_private.audit_log(who, 'handoff.save', 'company', p_company::text, '{}'::jsonb);
 END IF;
 RETURN jsonb_build_object('handoff', adm_private.handoff_json(h), 'first', primeiro, 'inboxKey', (SELECT inbox_key FROM adm_private.companies WHERE id = p_company));
END $$;

CREATE OR REPLACE FUNCTION adm_api.handoff_welcome_sent(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_handoff(p_company, true); h adm_private.company_handoffs;
BEGIN
 UPDATE adm_private.company_handoffs SET welcome_at = now() WHERE company_id = p_company AND status = 'enviada' RETURNING * INTO h;
 IF h.company_id IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Envie a ficha antes das boas-vindas.'; END IF;
 PERFORM adm_private.audit_log(who, 'handoff.welcome', 'company', p_company::text, '{}'::jsonb);
 RETURN adm_private.handoff_json(h);
END $$;

-- ----------------------------------------------------------------- 2) capacidade ---
CREATE FUNCTION adm_private.can_see_capacity(p_write boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT adm_private.can_manage_tasks() OR adm_private.has_module('rentabilidade', p_write)
$$;

CREATE FUNCTION adm_private.require_capacity(p_write boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF adm_private.mfa_blocked() THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Ative a verificação em duas etapas em Minha conta para continuar.';
 END IF;
 IF NOT adm_private.can_see_capacity(p_write) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = CASE WHEN p_write THEN 'Somente gestores cadastram férias e ausências.' ELSE 'A capacidade da equipe é só para gestores.' END;
 END IF;
 RETURN who;
END $$;

CREATE OR REPLACE FUNCTION adm_api.capacity_data(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE fim date := (p_month + interval '1 month')::date;
BEGIN
 PERFORM adm_private.require_capacity(false);
 IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Mês inválido.'; END IF;
 RETURN jsonb_build_object(
  'canEdit', adm_private.can_see_capacity(true),
  'calendar', (SELECT jsonb_build_object('carnaval', doc->'carnaval', 'corpusChristi', doc->'corpusChristi', 'quartaCinzas', doc->'quartaCinzas', 'feriados', doc->'feriados') FROM adm_private.tasks_config),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'admin', u.is_admin, 'active', u.active,
     'monthlyHours', t.monthly_hours, 'countsHours', t.counts_hours) ORDER BY lower(u.name))
    FROM adm_private.users u JOIN adm_private.team_profiles t ON t.user_id = u.id), '[]'::jsonb),
  -- Ausências do mês e das próximas (até um ano), para a lista da tela.
  'absences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'userId', a.user_id, 'kind', a.kind, 'from', a.starts_on, 'to', a.ends_on, 'note', a.note)
     ORDER BY a.starts_on)
    FROM adm_private.team_absences a WHERE a.ends_on >= p_month AND a.starts_on < (p_month + interval '13 months')::date), '[]'::jsonb),
  'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.trade_name, ''), c.legal_name), 'status', c.status,
     'leadId', (SELECT user_id FROM adm_private.company_members WHERE company_id = c.id AND lead),
     'planned', coalesce((SELECT minutes FROM adm_private.company_planned_time WHERE company_id = c.id),
       (SELECT sum((s->>'minutos')::numeric) FROM adm_private.pricing_tables t, jsonb_array_elements(t.doc->'planos') p, jsonb_array_elements(p->'servicos') s
        WHERE t.id = c.pricing_table_id AND p->>'id' = c.pricing_plan_id)))
     ORDER BY lower(coalesce(nullif(c.trade_name, ''), c.legal_name)))
    FROM adm_private.companies c WHERE c.deleted_at IS NULL AND c.status IN ('ativa', 'implantacao')), '[]'::jsonb),
  -- Minutos registrados no mês por pessoa (mês do início da sessão, horário de Brasília).
  'time', coalesce((SELECT jsonb_object_agg(x.user_id, x.minutos) FROM (
    SELECT s.user_id, round(sum(adm_private.session_seconds(s)) / 60.0) AS minutos FROM adm_private.time_sessions s
    WHERE s.deleted_at IS NULL AND s.started_at >= (p_month::timestamp AT TIME ZONE 'America/Sao_Paulo') AND s.started_at < (fim::timestamp AT TIME ZONE 'America/Sao_Paulo')
    GROUP BY 1) x), '{}'::jsonb),
  -- Planos das tabelas ativas (simulação de cliente novo).
  'tables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
     'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p->>'id', 'name', p->>'nome',
        'minutes', coalesce((SELECT sum((s->>'minutos')::numeric) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'servicos') = 'array' THEN p->'servicos' ELSE '[]'::jsonb END) s), 0)))
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.doc->'planos') = 'array' THEN t.doc->'planos' ELSE '[]'::jsonb END) p), '[]'::jsonb))
     ORDER BY lower(t.name))
    FROM adm_private.pricing_tables t WHERE t.active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_api.absence_save(p_id uuid, p_user uuid, p_kind text, p_from date, p_to date, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_capacity(true); novo uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM adm_private.team_profiles WHERE user_id = p_user) THEN
  RAISE SQLSTATE 'PT404' USING MESSAGE = 'Pessoa não encontrada na equipe.';
 END IF;
 IF p_kind NOT IN ('ferias', 'ausencia') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tipo inválido.'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Período inválido.'; END IF;
 IF p_to > p_from + 366 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Cadastre períodos de até um ano.'; END IF;
 IF p_id IS NULL THEN
  INSERT INTO adm_private.team_absences (user_id, kind, starts_on, ends_on, note, created_by)
  VALUES (p_user, p_kind, p_from, p_to, left(btrim(coalesce(p_note, '')), 200), who) RETURNING id INTO novo;
 ELSE
  UPDATE adm_private.team_absences SET user_id = p_user, kind = p_kind, starts_on = p_from, ends_on = p_to, note = left(btrim(coalesce(p_note, '')), 200)
   WHERE id = p_id RETURNING id INTO novo;
  IF novo IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Ausência não encontrada. Recarregue a página.'; END IF;
 END IF;
 PERFORM adm_private.audit_log(who, 'absence.save', 'user', p_user::text, jsonb_build_object('kind', p_kind, 'from', p_from, 'to', p_to));
 RETURN novo;
END $$;

CREATE OR REPLACE FUNCTION adm_api.absence_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_capacity(true); a adm_private.team_absences;
BEGIN
 DELETE FROM adm_private.team_absences WHERE id = p_id RETURNING * INTO a;
 IF FOUND THEN
  PERFORM adm_private.audit_log(who, 'absence.delete', 'user', a.user_id::text, jsonb_build_object('kind', a.kind, 'from', a.starts_on, 'to', a.ends_on));
 END IF;
END $$;

UPDATE adm_private.modules SET description = 'Receita × gasto da operação por empresa, previsto × real, tendência, revisão de planos e simulador.'
WHERE key = 'rentabilidade';

-- ------------------------------------------------------------------- 3) valores ---
CREATE FUNCTION adm_private.require_contract_values() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos');
BEGIN
 IF NOT adm_private.has_module('contratos', true) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Valores dos contratos: só para quem edita Contratos.';
 END IF;
 RETURN who;
END $$;

-- Quem só VÊ Propostas não recebe os valores: sem preços, documento nem cálculo (snapshot).
CREATE OR REPLACE FUNCTION adm_private.proposal_json(p adm_private.proposals, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN adm_private.has_module('propostas', true) THEN j
  ELSE j - 'doc' - 'snapshot' || jsonb_build_object('valuesHidden', true,
   'plans', (SELECT coalesce(jsonb_agg(x - 'price'), '[]'::jsonb) FROM jsonb_array_elements(j->'plans') x),
   'decision', CASE WHEN jsonb_typeof(j->'decision') = 'object' THEN (j->'decision') - 'price' ELSE j->'decision' END) END
 FROM (SELECT jsonb_build_object('id', p.id, 'number', p.number, 'status', p.status,
  'expired', p.status = 'enviada' AND p.valid_until < adm_private.today_br(),
  'client', p.client, 'companyId', p.company_id, 'company', adm_private.company_name(p.company_id),
  'tableId', p.pricing_table_id, 'tableName', (SELECT name FROM adm_private.pricing_tables WHERE id = p.pricing_table_id),
  'validUntil', p.valid_until, 'sentAt', p.sent_at, 'viewedAt', p.viewed_at, 'viewCount', p.view_count,
  'decidedAt', p.decided_at, 'decision', p.decision,
  'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x->>'id', 'name', x->>'nome', 'price', (x->>'preco')::numeric))
    FROM jsonb_array_elements(p.snapshot->'public'->'planos') x), '[]'::jsonb),
  'token', CASE WHEN adm_private.has_module('propostas', true) THEN p.public_token END,
  'revision', p.revision, 'createdAt', p.created_at, 'createdBy', adm_private.user_name(p.created_by),
  'updatedAt', p.updated_at, 'updatedBy', adm_private.user_name(p.updated_by))
 || CASE WHEN p_full THEN jsonb_build_object('doc', p.doc, 'snapshot', p.snapshot,
   'contracts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status) ORDER BY c.number)
     FROM adm_private.contracts c WHERE c.proposal_id = p.id), '[]'::jsonb)) ELSE '{}'::jsonb END AS j) s
$$;

-- Quem só VÊ Contratos não recebe os valores: sem mensalidade, implantação, parcelas nem o texto
-- do contrato (que traz os valores).
CREATE OR REPLACE FUNCTION adm_private.contract_json(c adm_private.contracts, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN adm_private.has_module('contratos', true) THEN j
  ELSE j - 'doc' - 'body' || jsonb_build_object('valuesHidden', true,
   'terms', CASE WHEN jsonb_typeof(j->'terms') = 'object' THEN (j->'terms') - 'monthly' - 'setupFee' - 'installments' ELSE j->'terms' END) END
 FROM (SELECT jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
  'proposalId', c.proposal_id, 'proposalNumber', (SELECT number FROM adm_private.proposals WHERE id = c.proposal_id),
  'companyId', c.company_id, 'company', adm_private.company_name(c.company_id),
  'templateId', c.template_id, 'templateName', (SELECT name FROM adm_private.contract_templates WHERE id = c.template_id),
  'client', c.doc->'client', 'signer', c.doc->'signer', 'terms', c.doc->'terms',
  'sentAt', c.sent_at, 'viewedAt', c.viewed_at, 'signedAt', c.signed_at, 'signature', c.signature,
  'createdCompany', c.created_company, 'hash', c.body_hash,
  'token', CASE WHEN adm_private.has_module('contratos', true) THEN c.public_token END,
  'revision', c.revision, 'createdAt', c.created_at, 'createdBy', adm_private.user_name(c.created_by),
  'updatedAt', c.updated_at, 'updatedBy', adm_private.user_name(c.updated_by))
 || CASE WHEN p_full THEN jsonb_build_object('doc', c.doc, 'body', c.body) ELSE '{}'::jsonb END AS j) s
$$;

-- Quem só VÊ o CRM não recebe o valor estimado do negócio.
CREATE OR REPLACE FUNCTION adm_private.lead_json(l adm_private.leads) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT CASE WHEN adm_private.has_module('crm', true) THEN j ELSE j || jsonb_build_object('value', NULL, 'valuesHidden', true) END
 FROM (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'name', l.name, 'contactName', l.contact_name, 'email', l.email,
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
     'viewedAt', p.viewed_at, 'sentAt', p.sent_at) FROM adm_private.proposals p WHERE p.lead_id = l.id ORDER BY p.number DESC LIMIT 1)) AS j) s
$$;

CREATE OR REPLACE FUNCTION adm_api.contract_installments(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_contract_values();
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN jsonb_build_object('items', CASE WHEN adm_private.contract_billing(c) = 'projeto' THEN adm_private.contract_installments_json(c) ELSE '[]'::jsonb END);
END $$;

CREATE OR REPLACE FUNCTION adm_api.contract_adjustments_list(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_contract_values();
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN jsonb_build_object('next', CASE WHEN c.status = 'assinado' AND adm_private.contract_billing(c) = 'mensal' THEN adm_private.contract_next_adjustment(c) END,
  'items', coalesce((SELECT jsonb_agg(adm_private.adjustment_json(a, true) ORDER BY a.due_on DESC)
   FROM adm_private.contract_adjustments a WHERE a.contract_id = c.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_api.contract_adjustments_due(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE hoje date := adm_private.today_br(); dias integer := least(greatest(coalesce(p_days, 30), 0), 366);
BEGIN
 PERFORM adm_private.require_contract_values();
 PERFORM adm_private.require_module('contratos');
 RETURN jsonb_build_object('canEdit', adm_private.has_module('contratos', true), 'today', hoje, 'days', dias,
  'adjustments', coalesce((SELECT jsonb_agg(jsonb_build_object('contractId', (x.c).id, 'number', (x.c).number, 'dueOn', x.due,
     'overdue', x.due < hoje, 'company', adm_private.company_name((x.c).company_id), 'companyId', (x.c).company_id,
     'client', (x.c).doc->'client'->>'legalName', 'tradeName', (x.c).doc->'client'->>'tradeName', 'signer', (x.c).doc->'signer',
     'startDate', (x.c).doc->'terms'->>'startDate', 'currentAmount', adm_private.contract_current_fee(x.c, x.due),
     'last', (SELECT adm_private.adjustment_json(a, false) FROM adm_private.contract_adjustments a WHERE a.contract_id = (x.c).id ORDER BY a.due_on DESC LIMIT 1))
    ORDER BY x.due, (x.c).number)
   FROM (SELECT c, adm_private.contract_next_adjustment(c) AS due FROM adm_private.contracts c
     LEFT JOIN adm_private.companies e ON e.id = c.company_id
     WHERE c.status = 'assinado' AND adm_private.contract_billing(c) = 'mensal'
      AND (c.company_id IS NULL OR (e.deleted_at IS NULL AND e.status <> 'encerrada'))) x
   WHERE x.due IS NOT NULL AND x.due <= hoje + dias), '[]'::jsonb),
  'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('contractId', (x.c).id, 'number', (x.c).number, 'endsOn', x.fim,
     'daysLeft', x.fim - hoje, 'company', adm_private.company_name((x.c).company_id), 'companyId', (x.c).company_id,
     'client', (x.c).doc->'client'->>'legalName', 'tradeName', (x.c).doc->'client'->>'tradeName', 'planName', (x.c).doc->'terms'->>'planName',
     'amount', ((x.c).doc->'terms'->>'monthly')::numeric)
    ORDER BY x.fim, (x.c).number)
   FROM (SELECT c, adm_private.contract_end_date(c) AS fim FROM adm_private.contracts c
     WHERE c.status = 'assinado' AND adm_private.contract_billing(c) = 'projeto') x
   WHERE x.fim BETWEEN hoje AND hoje + dias), '[]'::jsonb),
  -- Projetos assinados com parcelas que esperam a aceitação de uma etapa (sem limite de data).
  'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('contractId', (x.c).id, 'number', (x.c).number,
     'company', adm_private.company_name((x.c).company_id), 'companyId', (x.c).company_id,
     'client', (x.c).doc->'client'->>'legalName', 'tradeName', (x.c).doc->'client'->>'tradeName', 'planName', (x.c).doc->'terms'->>'planName',
     'index', x.idx, 'total', x.total, 'stage', (x.p->>'stage')::integer, 'amount', (x.p->>'amount')::numeric)
    ORDER BY (x.c).number, x.idx)
   FROM (SELECT c, p.value AS p, p.ordinality::integer AS idx, jsonb_array_length(adm_private.contract_installments_of(c)) AS total
     FROM adm_private.contracts c, jsonb_array_elements(adm_private.contract_installments_of(c)) WITH ORDINALITY p
     WHERE c.status = 'assinado' AND adm_private.contract_billing(c) = 'projeto' AND p.value->>'trigger' = 'etapa'
      AND NOT EXISTS (SELECT 1 FROM adm_private.contract_installments_released r WHERE r.contract_id = c.id AND r.idx = p.ordinality)) x), '[]'::jsonb));
END $$;

-- ----------------------------------------------------- 4) contratada e modelos ---
CREATE OR REPLACE FUNCTION adm_api.contract_settings_save(p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); s adm_private.contract_settings;
BEGIN
 SELECT * INTO s FROM adm_private.contract_settings FOR UPDATE;
 IF s.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Os dados foram alterados por outra pessoa. Recarregue a página.';
 END IF;
 BEGIN
  UPDATE adm_private.contract_settings SET doc = p_doc, revision = revision + 1, updated_by = who, updated_at = now() RETURNING * INTO s;
 EXCEPTION WHEN check_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Dados inválidos.';
 END;
 PERFORM adm_private.audit_log(who, 'contract.settings', 'contract_settings', 'settings', jsonb_build_object('revision', s.revision));
 RETURN jsonb_build_object('doc', s.doc, 'revision', s.revision);
END $$;

CREATE OR REPLACE FUNCTION adm_api.contract_template_save(p_id uuid, p_revision integer, p_name text, p_body text, p_active boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); t adm_private.contract_templates;
BEGIN
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.contract_templates (name, body, active, updated_by) VALUES (btrim(p_name), p_body, coalesce(p_active, true), who) RETURNING * INTO t;
  ELSE
   SELECT * INTO t FROM adm_private.contract_templates WHERE id = p_id FOR UPDATE;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Modelo não encontrado.'; END IF;
   IF t.revision IS DISTINCT FROM p_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este modelo foi alterado por outra pessoa. Recarregue a página.'; END IF;
   UPDATE adm_private.contract_templates SET name = btrim(p_name), body = p_body, active = coalesce(p_active, true),
    revision = revision + 1, updated_by = who, updated_at = now() WHERE id = p_id RETURNING * INTO t;
  END IF;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe um modelo com este nome.';
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o nome (até 120 caracteres) e o texto do modelo.';
 END;
 PERFORM adm_private.audit_log(who, 'contract.template_save', 'contract_template', t.id::text, jsonb_build_object('name', t.name, 'revision', t.revision));
 RETURN jsonb_build_object('id', t.id, 'name', t.name, 'body', t.body, 'active', t.active, 'revision', t.revision);
END $$;

CREATE OR REPLACE FUNCTION adm_api.contract_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE s adm_private.contract_settings;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO s FROM adm_private.contract_settings;
 RETURN jsonb_build_object('canEdit', adm_private.has_module('contratos', true), 'canConfigure', adm_private.is_admin(),
  'settings', jsonb_build_object('doc', s.doc, 'revision', s.revision, 'updatedAt', s.updated_at, 'updatedBy', adm_private.user_name(s.updated_by)),
  'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'body', t.body, 'active', t.active,
    'revision', t.revision, 'updatedAt', t.updated_at, 'updatedBy', adm_private.user_name(t.updated_by),
    'used', (SELECT count(*) FROM adm_private.contracts WHERE template_id = t.id)) ORDER BY t.active DESC, lower(t.name))
   FROM adm_private.contract_templates t), '[]'::jsonb));
END $$;

-- -------------------------------------------------------- 5) Tarefas para todos ---
UPDATE adm_private.access_profiles p SET modules = (SELECT jsonb_agg(e ORDER BY m.position, m.key)
  FROM jsonb_array_elements(p.modules || '[{"key": "tarefas", "access": "write"}]'::jsonb) e JOIN adm_private.modules m ON m.key = e->>'key'),
 revision = revision + 1, updated_at = now()
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.modules) e WHERE e->>'key' = 'tarefas');

INSERT INTO adm_private.user_modules (user_id, module_key, access)
SELECT u.id, 'tarefas', 'write' FROM adm_private.users u WHERE u.active AND NOT u.is_admin
ON CONFLICT (user_id, module_key) DO NOTHING;

INSERT INTO adm_private.schema_migrations (version) VALUES ('042_modulos_e_perfis');
NOTIFY pgrst, 'reload schema';
COMMIT;
