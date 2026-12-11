-- Fase 8 — Propostas e Contratos.
-- Proposta: cliente, diagnóstico (respostas da tabela de preço), planos oferecidos com o preço
-- calculado (ou ajustado) e validade. Ao enviar, gera um link para o cliente, que escolhe um
-- plano (aceita) ou recusa.
-- Contrato: dados do cliente e do plano, modelo de texto com campos ({{cliente.nome}}…). Ao
-- enviar, o texto é congelado e recebe um hash (SHA-256). O cliente abre o link, recebe um
-- código por e-mail (via n8n) e aceita: ficam guardados nome, CPF, e-mail, IP, navegador,
-- data/hora e o hash. O aceite cria (ou atualiza) a empresa como ativa, com a mensalidade.
-- As telas públicas do cliente usam a conta técnica de integração (funções pub_*), sempre
-- com o código secreto do link.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Propostas ----------------------------------------------------------------------------------
CREATE TABLE adm_private.proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
 status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'enviada', 'aceita', 'recusada', 'cancelada')),
 client jsonb NOT NULL CHECK (jsonb_typeof(client) = 'object' AND octet_length(client::text) <= 16384),
 company_id uuid REFERENCES adm_private.companies ON DELETE SET NULL,
 pricing_table_id uuid REFERENCES adm_private.pricing_tables ON DELETE SET NULL,
 -- Respostas do diagnóstico, planos oferecidos, textos (validados pelo backend).
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 131072),
 -- Preços calculados: "public" (o que o cliente vê) e "internal" (custo, margem, hora efetiva).
 snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(snapshot) = 'object' AND octet_length(snapshot::text) <= 262144),
 valid_until date NOT NULL,
 public_token text UNIQUE CHECK (public_token ~ '^[A-Za-z0-9_-]{40,64}$'),
 sent_at timestamptz,
 viewed_at timestamptz,
 view_count integer NOT NULL DEFAULT 0,
 decided_at timestamptz,
 decision jsonb CHECK (decision IS NULL OR jsonb_typeof(decision) = 'object'),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE INDEX proposals_status ON adm_private.proposals (status, created_at DESC);

-- Contratos ----------------------------------------------------------------------------------
-- Modelos de texto. Campos entre chaves duplas; "# " no início da linha = título, "- " = item.
CREATE TABLE adm_private.contract_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
 body text NOT NULL CHECK (length(body) BETWEEN 1 AND 100000),
 active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE UNIQUE INDEX contract_templates_name ON adm_private.contract_templates (lower(name));

-- Dados da Fintria (contratada) usados nos contratos: um único documento.
CREATE TABLE adm_private.contract_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 doc jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 16384),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
INSERT INTO adm_private.contract_settings (doc) VALUES ('{}');

CREATE TABLE adm_private.contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
 status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'enviado', 'assinado', 'cancelado')),
 proposal_id uuid REFERENCES adm_private.proposals ON DELETE SET NULL,
 company_id uuid REFERENCES adm_private.companies ON DELETE SET NULL,
 template_id uuid REFERENCES adm_private.contract_templates ON DELETE SET NULL,
 -- Cliente (com endereço), quem assina (nome e e-mail) e condições (plano, valor, início…).
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 65536),
 -- Texto final, congelado ao enviar, e o hash SHA-256 (hex) dele.
 body text CHECK (length(body) <= 200000),
 body_hash text CHECK (body_hash ~ '^[0-9a-f]{64}$'),
 public_token text UNIQUE CHECK (public_token ~ '^[A-Za-z0-9_-]{40,64}$'),
 sent_at timestamptz,
 viewed_at timestamptz,
 -- Código de confirmação enviado por e-mail (só o hash; vale 10 minutos, até 5 tentativas).
 code_hash text,
 code_expires timestamptz,
 code_attempts integer NOT NULL DEFAULT 0,
 code_sent_at timestamptz,
 code_window_start timestamptz,
 code_window_count integer NOT NULL DEFAULT 0,
 signed_at timestamptz,
 signature jsonb CHECK (signature IS NULL OR jsonb_typeof(signature) = 'object'),
 created_company boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 CHECK (status = 'rascunho' OR status = 'cancelado' OR (body IS NOT NULL AND body_hash IS NOT NULL)),
 CHECK (status <> 'assinado' OR (signed_at IS NOT NULL AND signature IS NOT NULL))
);
CREATE INDEX contracts_status ON adm_private.contracts (status, created_at DESC);
CREATE INDEX contracts_proposal ON adm_private.contracts (proposal_id);

ALTER TABLE adm_private.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.contract_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.contract_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.contracts ENABLE ROW LEVEL SECURITY;

UPDATE adm_private.modules SET available = true WHERE key IN ('propostas', 'contratos');

-- Avisos novos para a equipe (quem criou a proposta ou o contrato).
DO $$
DECLARE n text;
BEGIN
 SELECT conname INTO n FROM pg_constraint WHERE conrelid = 'adm_private.outbox'::regclass AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%tarefa.atribuida%';
 EXECUTE format('ALTER TABLE adm_private.outbox DROP CONSTRAINT %I', n);
END $$;
ALTER TABLE adm_private.outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('tarefa.atribuida', 'tarefa.reaberta',
 'comunicacao.recebida', 'proposta.aceita', 'proposta.recusada', 'contrato.assinado'));

-- Modelo inicial (ponto de partida: revisar com o jurídico antes de usar).
INSERT INTO adm_private.contract_templates (name, body) VALUES ('Prestação de serviços de BPO financeiro', $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE BPO FINANCEIRO Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, com sede em {{contratada.endereco}}, neste ato representada por {{contratada.representante}}.

CONTRATANTE: {{cliente.nome}}, inscrita no {{cliente.tipo_documento}} sob o nº {{cliente.documento}}, com endereço em {{cliente.endereco}}, neste ato representada por {{cliente.representante}} ({{cliente.email}}).

As partes acima identificadas têm entre si justo e contratado o seguinte:

# 1. Objeto

1.1. A CONTRATADA prestará à CONTRATANTE serviços de terceirização da rotina financeira (BPO financeiro), no plano {{plano.nome}}, que compreende:

{{plano.servicos}}

1.2. Serviços não listados acima poderão ser contratados à parte, mediante orçamento aprovado pela CONTRATANTE.

# 2. Obrigações da CONTRATANTE

2.1. Enviar à CONTRATADA, nos prazos combinados, os documentos e informações necessários à execução dos serviços, sendo responsável pela veracidade e integridade deles.

2.2. Manter a CONTRATADA informada sobre alterações em contas bancárias, acessos e fornecedores.

2.3. Aprovar os pagamentos que lhe forem apresentados, quando essa aprovação for prevista no fluxo combinado.

# 3. Obrigações da CONTRATADA

3.1. Executar os serviços com zelo e dentro dos prazos combinados.

3.2. Manter sigilo sobre todas as informações a que tiver acesso, tratando os dados pessoais conforme a Lei nº 13.709/2018 (LGPD), somente para a execução deste contrato.

# 4. Preço e pagamento

4.1. Pelos serviços, a CONTRATANTE pagará a mensalidade de {{valor.mensal}} ({{valor.mensal_extenso}}), com vencimento todo dia {{contrato.vencimento}} de cada mês.

4.2. Valor de implantação (cobrança única), quando houver: {{valor.implantacao}}.

4.3. O valor será reajustado a cada 12 (doze) meses pela variação do IPCA, ou por outro índice que venha a substituí-lo.

4.4. O atraso no pagamento sujeitará a CONTRATANTE a multa de 2% (dois por cento) e juros de 1% (um por cento) ao mês.

# 5. Prazo e rescisão

5.1. Este contrato vigora a partir de {{contrato.inicio}}, por {{contrato.prazo}}.

5.2. Qualquer das partes poderá rescindi-lo mediante aviso por escrito com 30 (trinta) dias de antecedência, sem multa, devendo ser pagos os serviços prestados até a data do término.

# 6. Disposições gerais

6.1. As partes reconhecem como válida a contratação por meio eletrônico, com aceite identificado por código enviado ao e-mail do representante da CONTRATANTE, nos termos da Medida Provisória nº 2.200-2/2001.

6.2. Fica eleito o foro da comarca de {{contratada.foro}} para dirimir quaisquer questões oriundas deste contrato.

{{contratada.cidade}}, {{data.hoje}}.

{{contrato.observacoes}}$tpl$);

-- Regras e montagem ----------------------------------------------------------------------------
CREATE FUNCTION adm_private.today_br() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date $$;

CREATE FUNCTION adm_private.user_name(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$ SELECT name FROM adm_private.users WHERE id = p_id $$;

CREATE FUNCTION adm_private.proposal_json(p adm_private.proposals, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', p.id, 'number', p.number, 'status', p.status,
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
     FROM adm_private.contracts c WHERE c.proposal_id = p.id), '[]'::jsonb)) ELSE '{}'::jsonb END
$$;

CREATE FUNCTION adm_private.contract_json(c adm_private.contracts, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
  'proposalId', c.proposal_id, 'proposalNumber', (SELECT number FROM adm_private.proposals WHERE id = c.proposal_id),
  'companyId', c.company_id, 'company', adm_private.company_name(c.company_id),
  'templateId', c.template_id, 'templateName', (SELECT name FROM adm_private.contract_templates WHERE id = c.template_id),
  'client', c.doc->'client', 'signer', c.doc->'signer', 'terms', c.doc->'terms',
  'sentAt', c.sent_at, 'viewedAt', c.viewed_at, 'signedAt', c.signed_at, 'signature', c.signature,
  'createdCompany', c.created_company, 'hash', c.body_hash,
  'token', CASE WHEN adm_private.has_module('contratos', true) THEN c.public_token END,
  'revision', c.revision, 'createdAt', c.created_at, 'createdBy', adm_private.user_name(c.created_by),
  'updatedAt', c.updated_at, 'updatedBy', adm_private.user_name(c.updated_by))
 || CASE WHEN p_full THEN jsonb_build_object('doc', c.doc, 'body', c.body) ELSE '{}'::jsonb END
$$;

-- Equipe: Propostas ------------------------------------------------------------------------
CREATE FUNCTION adm_api.proposals_list(p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('propostas');
 RETURN jsonb_build_object('canEdit', adm_private.has_module('propostas', true),
  'canContract', adm_private.has_module('contratos', true),
  'items', coalesce((SELECT jsonb_agg(adm_private.proposal_json(p, false) ORDER BY p.number DESC) FROM (
   SELECT * FROM adm_private.proposals WHERE coalesce(p_status, 'todas') = 'todas' OR status = p_status
   ORDER BY number DESC LIMIT 500) p), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.proposal_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE p adm_private.proposals;
BEGIN
 PERFORM adm_private.require_module('propostas');
 SELECT * INTO p FROM adm_private.proposals WHERE id = p_id;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada.'; END IF;
 RETURN adm_private.proposal_json(p, true) || jsonb_build_object('canEdit', adm_private.has_module('propostas', true),
  'canContract', adm_private.has_module('contratos', true));
END $$;

CREATE FUNCTION adm_private.lock_proposal(p_id uuid, p_revision integer) RETURNS adm_private.proposals
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE p adm_private.proposals;
BEGIN
 SELECT * INTO p FROM adm_private.proposals WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada.'; END IF;
 IF p.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta proposta foi alterada por outra pessoa (ou pelo cliente). Recarregue para ver a versão atual.';
 END IF;
 RETURN p;
END $$;

-- Cria (p_id nulo) ou altera um rascunho. p_doc e p_snapshot vêm validados e calculados pelo backend.
CREATE FUNCTION adm_api.proposal_save(p_id uuid, p_revision integer, p_client jsonb, p_company uuid, p_table uuid,
 p_valid_until date, p_doc jsonb, p_snapshot jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('propostas', true); p adm_private.proposals;
BEGIN
 IF p_company IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = p_company AND deleted_at IS NULL) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.proposals (client, company_id, pricing_table_id, valid_until, doc, snapshot, created_by, updated_by)
   VALUES (p_client, p_company, p_table, p_valid_until, p_doc, p_snapshot, who, who) RETURNING * INTO p;
   PERFORM adm_private.audit_log(who, 'proposal.create', 'proposal', p.id::text, jsonb_build_object('number', p.number));
  ELSE
   p := adm_private.lock_proposal(p_id, p_revision);
   IF p.status <> 'rascunho' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Só é possível alterar uma proposta em rascunho.'; END IF;
   UPDATE adm_private.proposals SET client = p_client, company_id = p_company, pricing_table_id = p_table, valid_until = p_valid_until,
    doc = p_doc, snapshot = p_snapshot, revision = revision + 1, updated_by = who, updated_at = now()
   WHERE id = p_id RETURNING * INTO p;
   PERFORM adm_private.audit_log(who, 'proposal.save', 'proposal', p.id::text, jsonb_build_object('number', p.number));
  END IF;
 EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados da proposta.';
 END;
 RETURN adm_private.proposal_json(p, true) || jsonb_build_object('canEdit', true, 'canContract', adm_private.has_module('contratos', true));
END $$;

-- Envia (congela os preços recalculados e cria o link) ou reenvia (mantém o link).
CREATE FUNCTION adm_api.proposal_send(p_id uuid, p_revision integer, p_snapshot jsonb, p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('propostas', true); p adm_private.proposals := adm_private.lock_proposal(p_id, p_revision);
BEGIN
 IF p.status <> 'rascunho' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta proposta já foi enviada.'; END IF;
 IF p.valid_until < adm_private.today_br() THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'A validade da proposta já passou. Ajuste a data.'; END IF;
 IF jsonb_array_length(coalesce(p_snapshot->'public'->'planos', '[]'::jsonb)) = 0 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha ao menos um plano para oferecer.';
 END IF;
 UPDATE adm_private.proposals SET status = 'enviada', snapshot = p_snapshot, public_token = p_token, sent_at = now(),
  viewed_at = NULL, view_count = 0, revision = revision + 1, updated_by = who, updated_at = now()
 WHERE id = p_id RETURNING * INTO p;
 PERFORM adm_private.audit_log(who, 'proposal.send', 'proposal', p.id::text, jsonb_build_object('number', p.number));
 RETURN adm_private.proposal_json(p, true) || jsonb_build_object('canEdit', true, 'canContract', adm_private.has_module('contratos', true));
END $$;

-- Volta para rascunho (o link deixa de funcionar) ou cancela.
CREATE FUNCTION adm_api.proposal_status(p_id uuid, p_revision integer, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('propostas', true); p adm_private.proposals := adm_private.lock_proposal(p_id, p_revision);
BEGIN
 IF p_status = 'rascunho' THEN
  IF p.status <> 'enviada' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Só uma proposta enviada (sem resposta do cliente) volta para rascunho.'; END IF;
 ELSIF p_status = 'cancelada' THEN
  IF p.status IN ('aceita', 'cancelada') THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta proposta não pode ser cancelada.'; END IF;
 ELSE
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Situação inválida.';
 END IF;
 UPDATE adm_private.proposals SET status = p_status, public_token = NULL, revision = revision + 1, updated_by = who, updated_at = now()
 WHERE id = p_id RETURNING * INTO p;
 PERFORM adm_private.audit_log(who, 'proposal.' || p_status, 'proposal', p.id::text, jsonb_build_object('number', p.number));
 RETURN adm_private.proposal_json(p, true) || jsonb_build_object('canEdit', true, 'canContract', adm_private.has_module('contratos', true));
END $$;

CREATE FUNCTION adm_api.proposal_duplicate(p_id uuid, p_valid_until date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('propostas', true); o adm_private.proposals; p adm_private.proposals;
BEGIN
 SELECT * INTO o FROM adm_private.proposals WHERE id = p_id;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada.'; END IF;
 INSERT INTO adm_private.proposals (client, company_id, pricing_table_id, valid_until, doc, snapshot, created_by, updated_by)
 VALUES (o.client, o.company_id, o.pricing_table_id, p_valid_until, o.doc, o.snapshot, who, who) RETURNING * INTO p;
 PERFORM adm_private.audit_log(who, 'proposal.duplicate', 'proposal', p.id::text, jsonb_build_object('number', p.number, 'from', o.number));
 RETURN adm_private.proposal_json(p, true) || jsonb_build_object('canEdit', true, 'canContract', adm_private.has_module('contratos', true));
END $$;

-- Equipe: Contratos -------------------------------------------------------------------------
CREATE FUNCTION adm_api.contracts_list(p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_module('contratos');
 RETURN jsonb_build_object('canEdit', adm_private.has_module('contratos', true),
  'items', coalesce((SELECT jsonb_agg(adm_private.contract_json(c, false) ORDER BY c.number DESC) FROM (
   SELECT * FROM adm_private.contracts WHERE coalesce(p_status, 'todos') = 'todos' OR status = p_status
   ORDER BY number DESC LIMIT 500) c), '[]'::jsonb));
END $$;

-- Contrato completo, com o modelo e os dados da contratada (para montar o texto).
CREATE FUNCTION adm_api.contract_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_id;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 RETURN adm_private.contract_json(c, true) || jsonb_build_object('canEdit', adm_private.has_module('contratos', true),
  'template', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'body', t.body, 'revision', t.revision) FROM adm_private.contract_templates t WHERE t.id = c.template_id),
  'settings', (SELECT doc FROM adm_private.contract_settings));
END $$;

CREATE FUNCTION adm_private.lock_contract(p_id uuid, p_revision integer) RETURNS adm_private.contracts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 SELECT * INTO c FROM adm_private.contracts WHERE id = p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado.'; END IF;
 IF c.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato foi alterado por outra pessoa (ou pelo cliente). Recarregue para ver a versão atual.';
 END IF;
 RETURN c;
END $$;

CREATE FUNCTION adm_api.contract_save(p_id uuid, p_revision integer, p_proposal uuid, p_company uuid, p_template uuid, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts; empresa uuid := p_company;
BEGIN
 IF p_template IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE id = p_template) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Modelo de contrato não encontrado.';
 END IF;
 IF empresa IS NOT NULL AND NOT EXISTS (SELECT 1 FROM adm_private.companies WHERE id = empresa AND deleted_at IS NULL) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Empresa não encontrada.';
 END IF;
 -- Mesmo CNPJ/CPF de uma empresa já cadastrada: liga o contrato a ela.
 IF empresa IS NULL AND nullif(p_doc->'client'->>'document', '') IS NOT NULL THEN
  SELECT id INTO empresa FROM adm_private.companies WHERE document = p_doc->'client'->>'document' AND deleted_at IS NULL AND kind <> 'estrangeira';
 END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.contracts (proposal_id, company_id, template_id, doc, created_by, updated_by)
   VALUES (p_proposal, empresa, p_template, p_doc, who, who) RETURNING * INTO c;
   PERFORM adm_private.audit_log(who, 'contract.create', 'contract', c.id::text, jsonb_build_object('number', c.number));
  ELSE
   c := adm_private.lock_contract(p_id, p_revision);
   IF c.status <> 'rascunho' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Só é possível alterar um contrato em rascunho.'; END IF;
   UPDATE adm_private.contracts SET company_id = empresa, template_id = p_template, doc = p_doc,
    revision = revision + 1, updated_by = who, updated_at = now() WHERE id = p_id RETURNING * INTO c;
   PERFORM adm_private.audit_log(who, 'contract.save', 'contract', c.id::text, jsonb_build_object('number', c.number));
  END IF;
 EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados do contrato.';
 END;
 RETURN adm_api.contract_get(c.id);
END $$;

-- Envia para aceite: o texto montado pelo backend fica congelado, com o hash.
CREATE FUNCTION adm_api.contract_send(p_id uuid, p_revision integer, p_body text, p_hash text, p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts := adm_private.lock_contract(p_id, p_revision);
BEGIN
 IF c.status <> 'rascunho' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato já foi enviado.'; END IF;
 IF c.template_id IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha o modelo do contrato.'; END IF;
 UPDATE adm_private.contracts SET status = 'enviado', body = p_body, body_hash = p_hash, public_token = p_token, sent_at = now(),
  viewed_at = NULL, code_hash = NULL, code_expires = NULL, code_attempts = 0, revision = revision + 1, updated_by = who, updated_at = now()
 WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'contract.send', 'contract', c.id::text, jsonb_build_object('number', c.number, 'hash', p_hash));
 RETURN adm_api.contract_get(c.id);
END $$;

CREATE FUNCTION adm_api.contract_status(p_id uuid, p_revision integer, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); c adm_private.contracts := adm_private.lock_contract(p_id, p_revision);
BEGIN
 IF c.status IN ('assinado', 'cancelado') THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não pode mais ser alterado.'; END IF;
 IF p_status = 'rascunho' AND c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'O contrato já está em rascunho.'; END IF;
 IF p_status NOT IN ('rascunho', 'cancelado') THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Situação inválida.'; END IF;
 UPDATE adm_private.contracts SET status = p_status, public_token = NULL, code_hash = NULL, code_expires = NULL,
  body = CASE WHEN p_status = 'rascunho' THEN NULL ELSE body END, body_hash = CASE WHEN p_status = 'rascunho' THEN NULL ELSE body_hash END,
  revision = revision + 1, updated_by = who, updated_at = now() WHERE id = p_id RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'contract.' || p_status, 'contract', c.id::text, jsonb_build_object('number', c.number));
 RETURN adm_api.contract_get(c.id);
END $$;

-- Modelos e dados da contratada ---------------------------------------------------------------
CREATE FUNCTION adm_api.contract_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE s adm_private.contract_settings;
BEGIN
 PERFORM adm_private.require_module('contratos');
 SELECT * INTO s FROM adm_private.contract_settings;
 RETURN jsonb_build_object('canEdit', adm_private.has_module('contratos', true),
  'settings', jsonb_build_object('doc', s.doc, 'revision', s.revision, 'updatedAt', s.updated_at, 'updatedBy', adm_private.user_name(s.updated_by)),
  'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'body', t.body, 'active', t.active,
    'revision', t.revision, 'updatedAt', t.updated_at, 'updatedBy', adm_private.user_name(t.updated_by),
    'used', (SELECT count(*) FROM adm_private.contracts WHERE template_id = t.id)) ORDER BY t.active DESC, lower(t.name))
   FROM adm_private.contract_templates t), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.contract_settings_save(p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); s adm_private.contract_settings;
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

CREATE FUNCTION adm_api.contract_template_save(p_id uuid, p_revision integer, p_name text, p_body text, p_active boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('contratos', true); t adm_private.contract_templates;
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

-- Cliente (páginas públicas, via backend) ----------------------------------------------------
CREATE FUNCTION adm_api.pub_proposal(p_token text, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE p adm_private.proposals;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO p FROM adm_private.proposals WHERE public_token = p_token AND p_token IS NOT NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada. O link pode ter sido substituído; peça um novo à Fintria.'; END IF;
 IF p_view AND p.status = 'enviada' THEN
  UPDATE adm_private.proposals SET viewed_at = coalesce(viewed_at, now()), view_count = view_count + 1 WHERE id = p.id;
 END IF;
 RETURN jsonb_build_object('number', p.number, 'status', p.status,
  'expired', p.status = 'enviada' AND p.valid_until < adm_private.today_br(),
  'client', jsonb_build_object('name', p.client->>'legalName', 'tradeName', p.client->>'tradeName', 'contactName', p.client->>'contactName', 'email', p.client->>'email'),
  'validUntil', p.valid_until, 'sentAt', p.sent_at, 'intro', p.doc->>'intro', 'conditions', p.doc->>'conditions',
  'offer', p.snapshot->'public', 'decidedAt', p.decided_at,
  'decision', CASE WHEN p.decision IS NULL THEN NULL ELSE jsonb_build_object('accepted', p.status = 'aceita', 'planId', p.decision->>'planId',
   'planName', p.decision->>'planName', 'name', p.decision->>'name') END,
  'from', (SELECT jsonb_build_object('name', name, 'email', email) FROM adm_private.users WHERE id = p.created_by));
END $$;

CREATE FUNCTION adm_api.pub_proposal_decide(p_token text, p_accept boolean, p_plan text, p_name text, p_email text,
 p_reason text, p_ip text, p_user_agent text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE p adm_private.proposals; plano jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO p FROM adm_private.proposals WHERE public_token = p_token AND p_token IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Proposta não encontrada.'; END IF;
 IF p.status <> 'enviada' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta proposta já foi respondida.'; END IF;
 IF p.valid_until < adm_private.today_br() THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'A validade desta proposta terminou. Peça uma nova à Fintria.'; END IF;
 IF p_accept THEN
  SELECT x INTO plano FROM jsonb_array_elements(p.snapshot->'public'->'planos') x WHERE x->>'id' = p_plan;
  IF plano IS NULL THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Escolha um dos planos da proposta.'; END IF;
 END IF;
 UPDATE adm_private.proposals SET status = CASE WHEN p_accept THEN 'aceita' ELSE 'recusada' END, decided_at = now(),
  decision = jsonb_build_object('planId', plano->>'id', 'planName', plano->>'nome', 'price', plano->'preco', 'name', p_name, 'email', p_email,
   'reason', coalesce(p_reason, ''), 'ip', p_ip, 'userAgent', p_user_agent, 'at', now()),
  revision = revision + 1, updated_at = now()
 WHERE id = p.id RETURNING * INTO p;
 PERFORM adm_private.audit_log(NULL, CASE WHEN p_accept THEN 'proposal.accept' ELSE 'proposal.decline' END, 'proposal', p.id::text,
  jsonb_build_object('number', p.number, 'plan', plano->>'id', 'ip', p_ip));
 IF p.created_by IS NOT NULL THEN
  PERFORM adm_private.notify(p.created_by, CASE WHEN p_accept THEN 'proposta.aceita' ELSE 'proposta.recusada' END, jsonb_build_object(
   'proposalId', p.id, 'number', p.number, 'client', p.client->>'legalName', 'plan', plano->>'nome', 'price', plano->'preco',
   'name', p_name, 'reason', coalesce(p_reason, '')));
 END IF;
 RETURN jsonb_build_object('status', p.status);
END $$;

CREATE FUNCTION adm_private.contract_by_token(p_token text) RETURNS adm_private.contracts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts;
BEGIN
 PERFORM adm_private.require_integration();
 SELECT * INTO c FROM adm_private.contracts WHERE public_token = p_token AND p_token IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Contrato não encontrado. O link pode ter sido substituído; peça um novo à Fintria.'; END IF;
 RETURN c;
END $$;

CREATE FUNCTION adm_api.pub_contract(p_token text, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token);
BEGIN
 IF p_view AND c.status = 'enviado' AND c.viewed_at IS NULL THEN UPDATE adm_private.contracts SET viewed_at = now() WHERE id = c.id; END IF;
 RETURN jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status, 'body', c.body, 'hash', c.body_hash,
  'client', c.doc->'client', 'signer', c.doc->'signer', 'terms', c.doc->'terms', 'sentAt', c.sent_at, 'signedAt', c.signed_at,
  'signature', c.signature, 'companyId', c.company_id, 'codeSentAt', CASE WHEN c.code_expires > now() THEN c.code_sent_at END,
  'contractor', (SELECT doc->>'legalName' FROM adm_private.contract_settings));
END $$;

-- Guarda o hash de um código novo. Até 5 códigos por hora.
CREATE FUNCTION adm_api.pub_contract_code(p_token text, p_code_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token);
BEGIN
 IF c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não está aguardando aceite.'; END IF;
 IF c.code_window_start IS NULL OR c.code_window_start < now() - interval '1 hour' THEN
  c.code_window_start := now(); c.code_window_count := 0;
 END IF;
 IF c.code_window_count >= 5 THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Muitos códigos pedidos. Aguarde uma hora e tente de novo.'; END IF;
 IF c.code_sent_at > now() - interval '30 seconds' THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Aguarde alguns segundos antes de pedir outro código.'; END IF;
 UPDATE adm_private.contracts SET code_hash = p_code_hash, code_expires = now() + interval '10 minutes', code_attempts = 0,
  code_sent_at = now(), code_window_start = c.code_window_start, code_window_count = c.code_window_count + 1 WHERE id = c.id;
 RETURN jsonb_build_object('number', c.number, 'signer', c.doc->'signer', 'client', c.doc->'client'->>'legalName',
  'contractor', (SELECT doc->>'legalName' FROM adm_private.contract_settings));
END $$;

-- Aceite. Código errado devolve {ok:false} (sem erro) para que a tentativa fique contada.
-- p_company: dados da empresa montados pelo backend a partir do próprio contrato.
CREATE FUNCTION adm_api.pub_contract_sign(p_token text, p_code_hash text, p_hash text, p_name text, p_cpf text,
 p_ip text, p_user_agent text, p_company jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token); e adm_private.companies; t jsonb := c.doc->'terms';
 inicio date; mes date; fim date; nova boolean := false; quem uuid;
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
 fim := CASE WHEN coalesce((t->>'termMonths')::integer, 0) > 0 THEN (inicio + make_interval(months => (t->>'termMonths')::integer))::date - 1 END;
 quem := c.created_by;
 -- Empresa: a ligada ao contrato, a do mesmo CNPJ/CPF ou uma nova.
 IF c.company_id IS NOT NULL THEN SELECT * INTO e FROM adm_private.companies WHERE id = c.company_id AND deleted_at IS NULL; END IF;
 IF e.id IS NULL AND nullif(p_company->>'document', '') IS NOT NULL THEN
  SELECT * INTO e FROM adm_private.companies WHERE document = p_company->>'document' AND deleted_at IS NULL AND kind <> 'estrangeira';
 END IF;
 IF e.id IS NULL THEN
  e := adm_private.company_write(NULL, p_company, quem);
  nova := true;
  PERFORM adm_private.audit_log(NULL, 'company.create', 'company', e.id::text, jsonb_build_object('contract', c.number));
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
   'name', p_name, 'newCompany', nova));
 END IF;
 RETURN jsonb_build_object('ok', true, 'signedAt', c.signed_at);
END $$;

GRANT EXECUTE ON FUNCTION adm_api.proposals_list(text), adm_api.proposal_get(uuid),
 adm_api.proposal_save(uuid, integer, jsonb, uuid, uuid, date, jsonb, jsonb), adm_api.proposal_send(uuid, integer, jsonb, text),
 adm_api.proposal_status(uuid, integer, text), adm_api.proposal_duplicate(uuid, date),
 adm_api.contracts_list(text), adm_api.contract_get(uuid), adm_api.contract_save(uuid, integer, uuid, uuid, uuid, jsonb),
 adm_api.contract_send(uuid, integer, text, text, text), adm_api.contract_status(uuid, integer, text),
 adm_api.contract_setup(), adm_api.contract_settings_save(integer, jsonb), adm_api.contract_template_save(uuid, integer, text, text, boolean)
 TO adm_authenticated;
GRANT EXECUTE ON FUNCTION adm_api.pub_proposal(text, boolean), adm_api.pub_proposal_decide(text, boolean, text, text, text, text, text, text),
 adm_api.pub_contract(text, boolean), adm_api.pub_contract_code(text, text),
 adm_api.pub_contract_sign(text, text, text, text, text, text, text, jsonb)
 TO adm_identity_gateway;

INSERT INTO adm_private.schema_migrations (version) VALUES ('010_propostas');
NOTIFY pgrst, 'reload schema';
COMMIT;
