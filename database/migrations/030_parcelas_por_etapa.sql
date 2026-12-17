-- Parcelas de projeto ligadas a etapas (sem data fixa).
--  • Cada parcela de projeto vence "na assinatura", "após a aceitação da etapa N" ou numa data
--    (terms.installments[].trigger: 'assinatura' | 'etapa' | 'data'; sem trigger = 'data').
--  • Na assinatura, só as parcelas com data ou "na assinatura" viram receita avulsa. As ligadas a
--    uma etapa entram quando a equipe marca a etapa como aceita (contract_stage_done), no mês
--    em que isso acontece; o evento entra na trilha do contrato ('etapa_aceita').
--  • Lista de parcelas aguardando etapa em contract_adjustments_due ('stages') para o painel.
--  • Modelos de projeto (se nunca editados na tela): a cláusula 8.2 explica o vencimento por etapa.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

ALTER TABLE adm_private.contract_events DROP CONSTRAINT contract_events_kind_check;
ALTER TABLE adm_private.contract_events ADD CONSTRAINT contract_events_kind_check CHECK (kind IN ('enviado', 'visualizado',
 'codigo_enviado', 'codigo_incorreto', 'assinado', 'copia_enviada', 'copia_falhou', 'rascunho', 'cancelado', 'etapa_aceita'));

-- Parcelas já lançadas como receita avulsa (idx = posição da parcela, a partir de 1).
CREATE TABLE adm_private.contract_installments_released (
 contract_id uuid NOT NULL REFERENCES adm_private.contracts,
 idx integer NOT NULL CHECK (idx BETWEEN 1 AND 24),
 released_on date NOT NULL,
 revenue_id uuid REFERENCES adm_private.company_extra_revenue ON DELETE SET NULL,
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (contract_id, idx)
);
ALTER TABLE adm_private.contract_installments_released ENABLE ROW LEVEL SECURITY;

-- Parcelas do projeto (as do contrato ou uma só na data de início), com o gatilho preenchido.
CREATE FUNCTION adm_private.contract_installments_of(c adm_private.contracts) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(c.doc->'terms'->'installments') = 'array' AND jsonb_array_length(c.doc->'terms'->'installments') > 0
  THEN (SELECT jsonb_agg(x || jsonb_build_object('trigger', CASE WHEN x->>'trigger' IN ('assinatura', 'etapa') THEN x->>'trigger' ELSE 'data' END) ORDER BY o)
        FROM jsonb_array_elements(c.doc->'terms'->'installments') WITH ORDINALITY y(x, o))
  ELSE jsonb_build_array(jsonb_build_object('trigger', 'data', 'stage', NULL, 'dueDate', c.doc->'terms'->>'startDate', 'amount', c.doc->'terms'->'monthly')) END
$$;

CREATE FUNCTION adm_private.contract_installments_json(c adm_private.contracts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('index', p.o, 'trigger', p.x->>'trigger', 'stage', (p.x->>'stage')::integer,
   'dueDate', p.x->>'dueDate', 'amount', (p.x->>'amount')::numeric, 'releasedOn', r.released_on,
   'releasedBy', adm_private.user_name(r.created_by)) ORDER BY p.o), '[]'::jsonb)
 FROM jsonb_array_elements(adm_private.contract_installments_of(c)) WITH ORDINALITY p(x, o)
 LEFT JOIN adm_private.contract_installments_released r ON r.contract_id = c.id AND r.idx = p.o
$$;

CREATE FUNCTION adm_api.contract_installments(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN jsonb_build_object('items', CASE WHEN adm_private.contract_billing(c) = 'projeto' THEN adm_private.contract_installments_json(c) ELSE '[]'::jsonb END);
END $$;

-- Etapa entregue e aceita: lança a parcela ligada a ela como receita avulsa do mês.
CREATE FUNCTION adm_api.contract_stage_done(p_contract uuid, p_index integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts; ps jsonb; x jsonb; receita uuid; hoje date := adm_private.today_br();
BEGIN
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 IF c.status <> 'assinado' OR adm_private.contract_billing(c) <> 'projeto' OR c.company_id IS NULL THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Só contratos de projeto assinados têm parcelas por etapa.';
 END IF;
 ps := adm_private.contract_installments_of(c);
 x := ps->(p_index - 1);
 IF p_index IS NULL OR p_index < 1 OR x IS NULL OR x->>'trigger' <> 'etapa' THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Parcela não encontrada ou não ligada a uma etapa.';
 END IF;
 IF EXISTS (SELECT 1 FROM adm_private.contract_installments_released WHERE contract_id = c.id AND idx = p_index) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta parcela já foi lançada. Recarregue a página.';
 END IF;
 INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
 VALUES (c.company_id, date_trunc('month', hoje)::date,
  left('Contrato nº ' || c.number || ' — parcela ' || p_index || '/' || jsonb_array_length(ps) || ' (Etapa ' || coalesce(x->>'stage', '?')
   || ' aceita em ' || to_char(hoje, 'DD/MM/YYYY') || ')', 160),
  (x->>'amount')::numeric, who) RETURNING id INTO receita;
 INSERT INTO adm_private.contract_installments_released (contract_id, idx, released_on, revenue_id, created_by)
 VALUES (c.id, p_index, hoje, receita, who);
 PERFORM adm_private.contract_log(c.id, 'etapa_aceita', NULL, NULL,
  jsonb_build_object('parcela', p_index, 'etapa', (x->>'stage')::integer, 'valor', (x->>'amount')::numeric), who);
 PERFORM adm_private.audit_log(who, 'contract.stage_done', 'contract', c.id::text,
  jsonb_build_object('number', c.number, 'installment', p_index, 'stage', x->>'stage', 'amount', x->>'amount'));
 RETURN jsonb_build_object('items', adm_private.contract_installments_json(c));
END $$;

-- Projetos já assinados: as parcelas deles já viraram receita avulsa na assinatura.
INSERT INTO adm_private.contract_installments_released (contract_id, idx, released_on)
SELECT c.id, p.o, (c.signed_at AT TIME ZONE 'America/Sao_Paulo')::date
FROM adm_private.contracts c, jsonb_array_elements(adm_private.contract_installments_of(c)) WITH ORDINALITY p(x, o)
WHERE c.status = 'assinado' AND adm_private.contract_billing(c) = 'projeto' AND p.x->>'trigger' <> 'etapa'
ON CONFLICT DO NOTHING;

-- Lista de reajustes e projetos (versão da migração 018) com as parcelas aguardando etapa.
CREATE OR REPLACE FUNCTION adm_api.contract_adjustments_due(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE hoje date := adm_private.today_br(); dias integer := least(greatest(coalesce(p_days, 30), 0), 366);
BEGIN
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

-- Aceite (versão da migração 019): parcelas ligadas a etapa não entram na assinatura.
CREATE OR REPLACE FUNCTION adm_api.pub_contract_sign(p_token text, p_code_hash text, p_hash text, p_name text, p_cpf text,
 p_ip text, p_user_agent text, p_company jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token); e adm_private.companies; t jsonb := c.doc->'terms';
 inicio date; mes date; fim date; nova boolean := false; quem uuid; projeto boolean := adm_private.contract_billing(c) = 'projeto';
 parcelas jsonb; n integer; evid jsonb; receita uuid; i integer := 0; x jsonb; implantacao numeric := coalesce((t->>'setupFee')::numeric, 0);
BEGIN
 IF c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não está aguardando aceite.'; END IF;
 IF p_hash IS DISTINCT FROM c.body_hash THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato mudou desde que a página foi aberta. Recarregue e leia de novo.'; END IF;
 IF c.code_hash IS NULL OR c.code_expires < now() THEN
  RETURN jsonb_build_object('ok', false, 'error', 'O código venceu. Peça um novo.');
 END IF;
 IF c.code_attempts >= 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'Muitas tentativas. Peça um novo código.'); END IF;
 IF p_code_hash IS DISTINCT FROM c.code_hash THEN
  UPDATE adm_private.contracts SET code_attempts = code_attempts + 1 WHERE id = c.id;
  PERFORM adm_private.contract_log(c.id, 'codigo_incorreto', p_ip, p_user_agent, jsonb_build_object('nome', p_name), NULL);
  RETURN jsonb_build_object('ok', false, 'error', 'Código incorreto.', 'left', 4 - c.code_attempts);
 END IF;

 inicio := (t->>'startDate')::date;
 mes := date_trunc('month', inicio)::date;
 fim := adm_private.contract_end_date(c);
 quem := c.created_by;
 -- Empresa: a ligada ao contrato, a do mesmo CNPJ/CPF ou uma nova.
 IF c.company_id IS NOT NULL THEN SELECT * INTO e FROM adm_private.companies WHERE id = c.company_id AND deleted_at IS NULL; END IF;
 IF e.id IS NULL AND nullif(p_company->>'document', '') IS NOT NULL THEN
  SELECT * INTO e FROM adm_private.companies WHERE document = p_company->>'document' AND deleted_at IS NULL AND kind <> 'estrangeira';
 END IF;
 IF e.id IS NULL THEN
  e := adm_private.company_write(NULL, CASE WHEN projeto THEN p_company || jsonb_build_object('fees', '[]'::jsonb) ELSE p_company END, quem);
  nova := true;
  PERFORM adm_private.audit_log(NULL, 'company.create', 'company', e.id::text, jsonb_build_object('contract', c.number));
 ELSIF projeto THEN
  UPDATE adm_private.companies SET status = 'ativa', client_since = least(client_since, inicio),
   revision = revision + 1, updated_at = now(), updated_by = quem
  WHERE id = e.id RETURNING * INTO e;
  PERFORM adm_private.audit_log(NULL, 'company.contract', 'company', e.id::text, jsonb_build_object('contract', c.number));
 ELSE
  UPDATE adm_private.companies SET status = 'ativa', client_since = least(client_since, inicio),
   contract_end = coalesce(fim, contract_end),
   pricing_table_id = coalesce((t->>'tableId')::uuid, pricing_table_id),
   pricing_plan_id = CASE WHEN t->>'tableId' IS NOT NULL THEN nullif(t->>'planId', '') ELSE pricing_plan_id END,
   revision = revision + 1, updated_at = now(), updated_by = quem
  WHERE id = e.id RETURNING * INTO e;
  INSERT INTO adm_private.company_fees (company_id, starts_on, amount, note)
  VALUES (e.id, mes, (t->>'monthly')::numeric, 'Contrato nº ' || c.number)
  ON CONFLICT (company_id, starts_on) DO UPDATE SET amount = excluded.amount, note = excluded.note;
  PERFORM adm_private.audit_log(NULL, 'company.contract', 'company', e.id::text, jsonb_build_object('contract', c.number));
 END IF;

 -- Receitas avulsas (Rentabilidade): parcelas do projeto com data ou na assinatura, e implantação.
 -- Parcelas ligadas a uma etapa entram depois, em contract_stage_done.
 IF projeto THEN
  parcelas := adm_private.contract_installments_of(c);
  n := jsonb_array_length(parcelas);
  FOR x IN SELECT value FROM jsonb_array_elements(parcelas) LOOP
   i := i + 1;
   CONTINUE WHEN x->>'trigger' = 'etapa';
   INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
   VALUES (e.id, date_trunc('month', CASE WHEN x->>'trigger' = 'assinatura' THEN adm_private.today_br() ELSE (x->>'dueDate')::date END)::date,
    left('Contrato nº ' || c.number || ' — ' || CASE WHEN n = 1 THEN 'projeto' ELSE 'parcela ' || i || '/' || n END
     || CASE WHEN x->>'trigger' = 'assinatura' THEN ' (na assinatura)' ELSE ' (vence ' || to_char((x->>'dueDate')::date, 'DD/MM/YYYY') || ')' END, 160),
    (x->>'amount')::numeric, quem) RETURNING id INTO receita;
   INSERT INTO adm_private.contract_installments_released (contract_id, idx, released_on, revenue_id, created_by)
   VALUES (c.id, i, adm_private.today_br(), receita, quem);
  END LOOP;
 END IF;
 IF implantacao > 0 THEN
  INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
  VALUES (e.id, mes, 'Contrato nº ' || c.number || ' — implantação', implantacao, quem);
 END IF;

 UPDATE adm_private.contracts SET status = 'assinado', company_id = e.id, created_company = nova, signed_at = now(),
  code_hash = NULL, code_expires = NULL,
  signature = jsonb_build_object('name', p_name, 'cpf', p_cpf, 'email', c.doc->'signer'->>'email', 'ip', p_ip, 'userAgent', p_user_agent,
   'hash', c.body_hash, 'codeSentAt', c.code_sent_at, 'at', now()),
  revision = revision + 1, updated_at = now()
 WHERE id = c.id RETURNING * INTO c;
 PERFORM adm_private.audit_log(NULL, 'contract.sign', 'contract', c.id::text, jsonb_build_object('number', c.number, 'ip', p_ip, 'hash', c.body_hash));
 -- Registro de evidências: o aceite e tudo o que veio antes, congelados com o próprio hash.
 PERFORM adm_private.contract_log(c.id, 'assinado', p_ip, p_user_agent, jsonb_build_object('nome', p_name, 'cpf', p_cpf, 'email', c.doc->'signer'->>'email'), NULL);
 evid := adm_private.contract_evidence(c);
 UPDATE adm_private.contracts SET evidence = evid, evidence_hash = encode(sha256(convert_to(evid::text, 'UTF8')), 'hex') WHERE id = c.id RETURNING * INTO c;
 IF c.created_by IS NOT NULL THEN
  PERFORM adm_private.notify(c.created_by, 'contrato.assinado', jsonb_build_object('contractId', c.id, 'number', c.number,
   'companyId', e.id, 'company', adm_private.company_name(e.id), 'monthly', t->'monthly', 'startDate', t->>'startDate',
   'billing', CASE WHEN projeto THEN 'projeto' ELSE 'mensal' END, 'endDate', fim,
   'name', p_name, 'newCompany', nova));
 END IF;
 RETURN jsonb_build_object('ok', true, 'signedAt', c.signed_at, 'evidenceHash', c.evidence_hash);
END $$;

-- Modelos de projeto: cláusula 8.2 com o vencimento por etapa (só os nunca editados na tela).
UPDATE adm_private.contract_templates
 SET body = replace(body, '8.2. O pagamento será feito nas parcelas e datas abaixo:', '8.2. O pagamento será feito nas parcelas abaixo. A parcela ligada a uma etapa vence depois da aceitação da entrega dessa etapa, na forma da Cláusula Quinta, e a FINTRIA enviará a cobrança quando isso acontecer:'), revision = revision + 1, updated_at = now()
 WHERE name IN ('Projeto (ex.: Precificação) — Condições Gerais e Anexo de Projeto', 'Projeto — Pessoa física (consumidor)')
  AND updated_by IS NULL AND position('8.2. O pagamento será feito nas parcelas e datas abaixo:' IN body) > 0;

GRANT EXECUTE ON FUNCTION adm_api.contract_installments(uuid), adm_api.contract_stage_done(uuid, integer) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('030_parcelas_por_etapa');
NOTIFY pgrst, 'reload schema';
COMMIT;
