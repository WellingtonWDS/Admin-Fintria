-- Fase 10 — Contratos: projeto e reajuste anual.
--  • Contrato de projeto (terms.billing = 'projeto'): ao assinar, o valor vira receita avulsa
--    (company_extra_revenue, migração 006), em parcela única ou nas parcelas do contrato, e não
--    mensalidade. A implantação (cobrança única) também vira receita avulsa, nos dois tipos.
--  • Reajuste anual (contratos mensais): lista dos reajustes a fazer, registro do reajuste com o
--    aditivo (texto e hash) e o novo valor na mensalidade da empresa a partir do mês da data-base.
--  • Modelo "Reajuste anual (aditivo)" e parcelas no modelo de projeto (se nunca foi editado).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Reajustes registrados (um por contrato e data-base). skipped = tratado fora do sistema.
CREATE TABLE adm_private.contract_adjustments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contract_id uuid NOT NULL REFERENCES adm_private.contracts ON DELETE CASCADE,
 company_id uuid REFERENCES adm_private.companies ON DELETE SET NULL,
 due_on date NOT NULL,
 skipped boolean NOT NULL DEFAULT false,
 index_pct numeric(7, 4) CHECK (index_pct BETWEEN -50 AND 100),
 old_amount numeric(12, 2) CHECK (old_amount >= 0),
 new_amount numeric(12, 2) CHECK (new_amount >= 0),
 starts_on date CHECK (extract(day FROM starts_on) = 1),
 template_id uuid REFERENCES adm_private.contract_templates ON DELETE SET NULL,
 body text CHECK (length(body) <= 100000),
 body_hash text CHECK (body_hash ~ '^[0-9a-f]{64}$'),
 notified_at timestamptz,
 notified_to text,
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (contract_id, due_on),
 CHECK (skipped OR (index_pct IS NOT NULL AND old_amount IS NOT NULL AND new_amount IS NOT NULL AND starts_on IS NOT NULL AND body IS NOT NULL AND body_hash IS NOT NULL))
);
ALTER TABLE adm_private.contract_adjustments ENABLE ROW LEVEL SECURITY;

-- Regras --------------------------------------------------------------------------------------
CREATE FUNCTION adm_private.contract_billing(c adm_private.contracts) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE WHEN c.doc->'terms'->>'billing' = 'projeto' THEN 'projeto' ELSE 'mensal' END
$$;

-- Fim do prazo (último dia), como em contract_end; nulo = prazo indeterminado.
CREATE FUNCTION adm_private.contract_end_date(c adm_private.contracts) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE WHEN coalesce((c.doc->'terms'->>'termMonths')::integer, 0) > 0 AND c.doc->'terms'->>'startDate' IS NOT NULL
  THEN ((c.doc->'terms'->>'startDate')::date + make_interval(months => (c.doc->'terms'->>'termMonths')::integer))::date - 1 END
$$;

-- Próxima data-base de reajuste ainda não registrada (início + 12, 24, 36… meses).
CREATE FUNCTION adm_private.contract_next_adjustment(c adm_private.contracts) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT min(d) FROM (
  SELECT ((c.doc->'terms'->>'startDate')::date + make_interval(months => 12 * k))::date AS d FROM generate_series(1, 60) k
 ) x WHERE c.doc->'terms'->>'startDate' IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM adm_private.contract_adjustments a WHERE a.contract_id = c.id AND a.due_on = x.d)
$$;

-- Mensalidade em vigor na empresa num mês (ou o valor do contrato, se a ficha não tiver).
CREATE FUNCTION adm_private.contract_current_fee(c adm_private.contracts, p_on date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce((SELECT f.amount FROM adm_private.company_fees f WHERE f.company_id = c.company_id AND f.starts_on <= date_trunc('month', p_on)::date
   ORDER BY f.starts_on DESC LIMIT 1), (c.doc->'terms'->>'monthly')::numeric)
$$;

CREATE FUNCTION adm_private.adjustment_json(a adm_private.contract_adjustments, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', a.id, 'contractId', a.contract_id, 'dueOn', a.due_on, 'skipped', a.skipped, 'indexPct', a.index_pct,
  'oldAmount', a.old_amount, 'newAmount', a.new_amount, 'startsOn', a.starts_on, 'hash', a.body_hash,
  'notifiedAt', a.notified_at, 'notifiedTo', a.notified_to, 'createdAt', a.created_at, 'createdBy', adm_private.user_name(a.created_by))
 || CASE WHEN p_full THEN jsonb_build_object('body', a.body) ELSE '{}'::jsonb END
$$;

-- Equipe: reajustes e projetos ------------------------------------------------------------------
-- Reajustes até p_days dias à frente (inclui os atrasados) e projetos que terminam nesse prazo.
CREATE FUNCTION adm_api.contract_adjustments_due(p_days integer) RETURNS jsonb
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
   WHERE x.fim BETWEEN hoje AND hoje + dias), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.contract_adjustments_list(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN jsonb_build_object('next', CASE WHEN c.status = 'assinado' AND adm_private.contract_billing(c) = 'mensal' THEN adm_private.contract_next_adjustment(c) END,
  'items', coalesce((SELECT jsonb_agg(adm_private.adjustment_json(a, true) ORDER BY a.due_on DESC)
   FROM adm_private.contract_adjustments a WHERE a.contract_id = c.id), '[]'::jsonb));
END $$;

-- Registra o reajuste da próxima data-base. O valor novo é conferido aqui (a mensalidade em vigor
-- pode ter mudado desde que a tela calculou). p_skip = reajuste tratado fora do sistema.
CREATE FUNCTION adm_api.contract_adjust(p_contract uuid, p_due date, p_skip boolean, p_pct numeric, p_new numeric,
 p_template uuid, p_body text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts; a adm_private.contract_adjustments;
 antigo numeric; novo numeric; mes date;
BEGIN
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_contract FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 IF c.status <> 'assinado' OR adm_private.contract_billing(c) <> 'mensal' THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Só contratos mensais assinados têm reajuste.';
 END IF;
 IF p_due IS DISTINCT FROM adm_private.contract_next_adjustment(c) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este reajuste já foi registrado ou a data mudou. Recarregue a página.';
 END IF;
 IF p_due > adm_private.today_br() + 30 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'O reajuste só pode ser registrado a partir de 30 dias antes da data-base.';
 END IF;
 IF coalesce(p_skip, false) THEN
  INSERT INTO adm_private.contract_adjustments (contract_id, company_id, due_on, skipped, created_by)
  VALUES (c.id, c.company_id, p_due, true, who) RETURNING * INTO a;
  PERFORM adm_private.audit_log(who, 'contract.adjust_skip', 'contract', c.id::text, jsonb_build_object('number', c.number, 'due', p_due));
  RETURN adm_private.adjustment_json(a, true);
 END IF;
 IF p_pct IS NULL OR p_pct < -50 OR p_pct > 100 THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe a variação do IPCA em % (entre -50 e 100).'; END IF;
 IF p_template IS NULL OR NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE id = p_template) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha o modelo do aditivo.';
 END IF;
 antigo := adm_private.contract_current_fee(c, p_due);
 IF antigo IS NULL OR antigo <= 0 THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato não tem mensalidade para reajustar.'; END IF;
 novo := round(antigo * (1 + greatest(p_pct, 0) / 100), 2);
 IF p_new IS DISTINCT FROM novo THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'A mensalidade da empresa mudou desde que a página foi aberta. Recarregue e confira o novo valor.';
 END IF;
 mes := date_trunc('month', p_due)::date;
 BEGIN
  INSERT INTO adm_private.contract_adjustments (contract_id, company_id, due_on, index_pct, old_amount, new_amount, starts_on, template_id, body, body_hash, created_by)
  VALUES (c.id, c.company_id, p_due, p_pct, antigo, novo, mes, p_template, p_body, p_hash, who) RETURNING * INTO a;
 EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o índice e o texto do aditivo.';
 END;
 IF c.company_id IS NOT NULL THEN
  INSERT INTO adm_private.company_fees (company_id, starts_on, amount, note)
  VALUES (c.company_id, mes, novo, left('Reajuste do contrato nº ' || c.number || ' (IPCA ' || replace(trim(to_char(p_pct, 'FM990D00')), '.', ',') || '%)', 200))
  ON CONFLICT (company_id, starts_on) DO UPDATE SET amount = excluded.amount, note = excluded.note;
 END IF;
 PERFORM adm_private.audit_log(who, 'contract.adjust', 'contract', c.id::text,
  jsonb_build_object('number', c.number, 'due', p_due, 'pct', p_pct, 'old', antigo, 'new', novo, 'hash', p_hash));
 RETURN adm_private.adjustment_json(a, true);
END $$;

CREATE FUNCTION adm_api.contract_adjustment_notified(p_id uuid, p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); a adm_private.contract_adjustments;
BEGIN
 UPDATE adm_private.contract_adjustments SET notified_at = now(), notified_to = left(p_to, 254) WHERE id = p_id AND NOT skipped RETURNING * INTO a;
 IF a.id IS NULL THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Reajuste não encontrado.'; END IF;
 PERFORM adm_private.audit_log(who, 'contract.adjust_notify', 'contract', a.contract_id::text, jsonb_build_object('due', a.due_on, 'to', p_to));
 RETURN adm_private.adjustment_json(a, false);
END $$;

-- Aceite (substitui a versão da migração 010) ---------------------------------------------------
-- Mensal: como antes (mensalidade na ficha). Projeto: o valor vira receita avulsa (parcelas), sem
-- mexer na mensalidade, na tabela/plano nem no fim de contrato de uma empresa que já existe.
CREATE OR REPLACE FUNCTION adm_api.pub_contract_sign(p_token text, p_code_hash text, p_hash text, p_name text, p_cpf text,
 p_ip text, p_user_agent text, p_company jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token); e adm_private.companies; t jsonb := c.doc->'terms';
 inicio date; mes date; fim date; nova boolean := false; quem uuid; projeto boolean := adm_private.contract_billing(c) = 'projeto';
 parcelas jsonb; n integer; i integer := 0; x jsonb; implantacao numeric := coalesce((t->>'setupFee')::numeric, 0);
BEGIN
 IF c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não está aguardando aceite.'; END IF;
 IF p_hash IS DISTINCT FROM c.body_hash THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato mudou desde que a página foi aberta. Recarregue e leia de novo.'; END IF;
 IF c.code_hash IS NULL OR c.code_expires < now() THEN
  RETURN jsonb_build_object('ok', false, 'error', 'O código venceu. Peça um novo.');
 END IF;
 IF c.code_attempts >= 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'Muitas tentativas. Peça um novo código.'); END IF;
 IF p_code_hash IS DISTINCT FROM c.code_hash THEN
  UPDATE adm_private.contracts SET code_attempts = code_attempts + 1 WHERE id = c.id;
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
  UPDATE adm_private.companies SET status = 'ativa', client_since = coalesce(client_since, inicio),
   revision = revision + 1, updated_at = now(), updated_by = quem
  WHERE id = e.id RETURNING * INTO e;
  PERFORM adm_private.audit_log(NULL, 'company.contract', 'company', e.id::text, jsonb_build_object('contract', c.number));
 ELSE
  UPDATE adm_private.companies SET status = 'ativa', client_since = coalesce(client_since, inicio),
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

 -- Receitas avulsas (Rentabilidade): parcelas do projeto e implantação.
 IF projeto THEN
  parcelas := CASE WHEN jsonb_typeof(t->'installments') = 'array' AND jsonb_array_length(t->'installments') > 0 THEN t->'installments'
   ELSE jsonb_build_array(jsonb_build_object('dueDate', inicio, 'amount', t->'monthly')) END;
  n := jsonb_array_length(parcelas);
  FOR x IN SELECT value FROM jsonb_array_elements(parcelas) LOOP
   i := i + 1;
   INSERT INTO adm_private.company_extra_revenue (company_id, month, description, amount, created_by)
   VALUES (e.id, date_trunc('month', (x->>'dueDate')::date)::date,
    left('Contrato nº ' || c.number || ' — ' || CASE WHEN n = 1 THEN 'projeto' ELSE 'parcela ' || i || '/' || n END
     || ' (vence ' || to_char((x->>'dueDate')::date, 'DD/MM/YYYY') || ')', 160),
    (x->>'amount')::numeric, quem);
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
 IF c.created_by IS NOT NULL THEN
  PERFORM adm_private.notify(c.created_by, 'contrato.assinado', jsonb_build_object('contractId', c.id, 'number', c.number,
   'companyId', e.id, 'company', adm_private.company_name(e.id), 'monthly', t->'monthly', 'startDate', t->>'startDate',
   'billing', CASE WHEN projeto THEN 'projeto' ELSE 'mensal' END, 'endDate', fim,
   'name', p_name, 'newCompany', nova));
 END IF;
 RETURN jsonb_build_object('ok', true, 'signedAt', c.signed_at);
END $$;

-- Modelos ------------------------------------------------------------------------------------
INSERT INTO adm_private.contract_templates (name, body)
SELECT 'Reajuste anual (aditivo)', $tpl$# ADITIVO DE REAJUSTE ANUAL AO CONTRATO Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, doravante FINTRIA.

CONTRATANTE: {{cliente.nome}}, inscrita no {{cliente.tipo_documento}} sob o nº {{cliente.documento}}, doravante CLIENTE.

# 1. Reajuste

1.1. Conforme a cláusula de reajuste do contrato nº {{contrato.numero}}, os valores são reajustados a cada 12 (doze) meses, contados do início do contrato, pela variação acumulada do IPCA/IBGE no período.

1.2. Data-base deste reajuste: {{reajuste.data_base}}. Variação acumulada do IPCA/IBGE nos 12 meses anteriores: {{reajuste.indice}}.

1.3. A mensalidade passa de {{reajuste.valor_anterior}} para {{reajuste.valor_novo}} ({{reajuste.valor_novo_extenso}}), a partir da mensalidade de {{reajuste.vigencia}}. Variação negativa do índice não reduz o valor.

# 2. Demais condições

2.1. Este aditivo apenas formaliza a aplicação do reajuste já previsto no contrato. Todas as demais cláusulas continuam em vigor, sem alteração.

{{contratada.cidade}}, {{data.hoje}}.$tpl$
WHERE NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE lower(name) = lower('Reajuste anual (aditivo)'));

-- Modelo de projeto (migração 017), se nunca foi editado: pagamento pelas parcelas do contrato.
UPDATE adm_private.contract_templates
 SET body = replace(replace(body,
  '- Pagamento: 50% na assinatura e 50% na entrega final, salvo condição diferente nas Observações',
  '- Pagamento: conforme a cláusula 8.2'),
  '8.2. Salvo condição diferente nas Observações deste contrato, o pagamento será feito em 2 (duas) parcelas: 50% (cinquenta por cento) em até 5 (cinco) dias úteis após a assinatura, e 50% (cinquenta por cento) em até 5 (cinco) dias úteis após a aceitação da entrega final (cláusula 5).',
  E'8.2. O pagamento será feito nas parcelas e datas abaixo:\n\n{{projeto.parcelas}}'),
  updated_at = now()
 WHERE name = 'Projeto (ex.: Precificação) — Condições Gerais e Anexo de Projeto' AND revision = 1;

GRANT EXECUTE ON FUNCTION adm_api.contract_adjustments_due(integer), adm_api.contract_adjustments_list(uuid),
 adm_api.contract_adjust(uuid, date, boolean, numeric, numeric, uuid, text, text), adm_api.contract_adjustment_notified(uuid, text)
 TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('018_contratos_projeto_reajuste');
NOTIFY pgrst, 'reload schema';
COMMIT;
