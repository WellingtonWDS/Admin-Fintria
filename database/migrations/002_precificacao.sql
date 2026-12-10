-- Módulo Precificação: custo da hora (custos e capacidade) e tabelas de preço por nicho
-- (planos, serviços, faturamento por regime, critérios de complexidade e extras).
-- Executar depois da 001:
--   psql -v ON_ERROR_STOP=1 -d fintria_admin < database/migrations/002_precificacao.sql
-- Os documentos são JSON validados pelo backend (assets/js/shared/precificacao.js) antes de
-- chegarem aqui; o banco guarda, controla revisões e mantém o histórico de cada versão.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Custos e capacidade da Fintria: um único documento.
CREATE TABLE adm_private.pricing_costs (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 262144),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Tabelas de preço (uma por nicho, por exemplo "BPO — Entidades e Associações").
CREATE TABLE adm_private.pricing_tables (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
 active boolean NOT NULL DEFAULT true,
 doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND octet_length(doc::text) <= 524288),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pricing_tables_name ON adm_private.pricing_tables (lower(name));

-- Histórico: cada versão salva fica guardada (gravado só pelo gatilho).
CREATE TABLE adm_private.pricing_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 entity text NOT NULL CHECK (entity IN ('costs', 'table')),
 entity_id text NOT NULL,
 revision integer NOT NULL,
 name text,
 active boolean,
 doc jsonb NOT NULL,
 changed_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (entity, entity_id, revision)
);
ALTER TABLE adm_private.pricing_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.pricing_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE adm_private.pricing_history ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION adm_private.pricing_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 IF TG_TABLE_NAME = 'pricing_costs' THEN
  INSERT INTO adm_private.pricing_history (entity, entity_id, revision, doc, changed_by)
  VALUES ('costs', 'costs', NEW.revision, NEW.doc, NEW.updated_by);
 ELSE
  INSERT INTO adm_private.pricing_history (entity, entity_id, revision, name, active, doc, changed_by)
  VALUES ('table', NEW.id::text, NEW.revision, NEW.name, NEW.active, NEW.doc, NEW.updated_by);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pricing_costs_record AFTER INSERT OR UPDATE ON adm_private.pricing_costs
 FOR EACH ROW EXECUTE FUNCTION adm_private.pricing_record();
CREATE TRIGGER pricing_tables_record AFTER INSERT OR UPDATE ON adm_private.pricing_tables
 FOR EACH ROW EXECUTE FUNCTION adm_private.pricing_record();

-- Leitura: quem tem Precificação ou Propostas (as propostas usam os preços).
CREATE FUNCTION adm_private.require_pricing_read() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF NOT (adm_private.has_module('precificacao') OR adm_private.has_module('propostas')) THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Módulo não liberado para você.';
 END IF;
 RETURN who;
END $$;

CREATE FUNCTION adm_private.pricing_table_summary(t adm_private.pricing_tables) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', t.id, 'name', t.name, 'active', t.active, 'revision', t.revision,
  'updatedAt', t.updated_at, 'updatedBy', (SELECT name FROM adm_private.users WHERE id = t.updated_by),
  'plans', coalesce((SELECT jsonb_agg(p->>'nome') FROM jsonb_array_elements(t.doc->'planos') p), '[]'::jsonb))
$$;

-- API -------------------------------------------------------------------------------
CREATE FUNCTION adm_api.pricing_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.pricing_costs;
BEGIN
 PERFORM adm_private.require_pricing_read();
 SELECT * INTO c FROM adm_private.pricing_costs;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('precificacao', true),
  'costs', jsonb_build_object('doc', c.doc, 'revision', c.revision, 'updatedAt', c.updated_at,
    'updatedBy', (SELECT name FROM adm_private.users WHERE id = c.updated_by)),
  'tables', coalesce((SELECT jsonb_agg(adm_private.pricing_table_summary(t) ORDER BY t.active DESC, lower(t.name))
    FROM adm_private.pricing_tables t), '[]'::jsonb));
END $$;

CREATE FUNCTION adm_api.pricing_get_table(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE t adm_private.pricing_tables;
BEGIN
 PERFORM adm_private.require_pricing_read();
 SELECT * INTO t FROM adm_private.pricing_tables WHERE id = p_id;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tabela de preço não encontrada.'; END IF;
 RETURN adm_private.pricing_table_summary(t) || jsonb_build_object('doc', t.doc);
END $$;

CREATE FUNCTION adm_api.pricing_save_costs(p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('precificacao', true); c adm_private.pricing_costs;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' OR octet_length(p_doc::text) > 262144 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Custos inválidos.';
 END IF;
 SELECT * INTO c FROM adm_private.pricing_costs FOR UPDATE;
 IF c.revision IS DISTINCT FROM p_revision THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'Os custos foram alterados por outra pessoa. Recarregue a página para ver a versão atual.';
 END IF;
 UPDATE adm_private.pricing_costs SET doc = p_doc, revision = revision + 1, updated_by = who, updated_at = now()
 RETURNING * INTO c;
 PERFORM adm_private.audit_log(who, 'pricing.costs_save', 'pricing_costs', 'costs', jsonb_build_object('revision', c.revision));
 RETURN jsonb_build_object('revision', c.revision, 'updatedAt', c.updated_at);
END $$;

-- p_id nulo cria uma tabela nova; senão atualiza conferindo a revisão.
CREATE FUNCTION adm_api.pricing_save_table(p_id uuid, p_revision integer, p_name text, p_active boolean, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_module('precificacao', true); t adm_private.pricing_tables;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' OR octet_length(p_doc::text) > 524288 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Tabela de preço inválida.';
 END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.pricing_tables (name, active, doc, updated_by)
   VALUES (btrim(p_name), coalesce(p_active, true), p_doc, who) RETURNING * INTO t;
   PERFORM adm_private.audit_log(who, 'pricing.table_create', 'pricing_table', t.id::text, jsonb_build_object('name', t.name));
  ELSE
   SELECT * INTO t FROM adm_private.pricing_tables WHERE id = p_id FOR UPDATE;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Tabela de preço não encontrada.'; END IF;
   IF t.revision IS DISTINCT FROM p_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'Esta tabela foi alterada por outra pessoa. Recarregue para ver a versão atual.';
   END IF;
   UPDATE adm_private.pricing_tables SET name = btrim(p_name), active = coalesce(p_active, true), doc = p_doc,
    revision = revision + 1, updated_by = who, updated_at = now() WHERE id = p_id RETURNING * INTO t;
   PERFORM adm_private.audit_log(who, 'pricing.table_save', 'pricing_table', t.id::text, jsonb_build_object('name', t.name, 'revision', t.revision));
  END IF;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe uma tabela de preço com este nome.';
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira o nome da tabela (até 120 caracteres).';
 END;
 RETURN adm_private.pricing_table_summary(t) || jsonb_build_object('doc', t.doc);
END $$;

CREATE FUNCTION adm_api.pricing_history(p_entity text, p_entity_id text) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_pricing_read();
 RETURN QUERY SELECT jsonb_build_object('revision', h.revision, 'changedAt', h.changed_at,
   'changedBy', (SELECT name FROM adm_private.users WHERE id = h.changed_by), 'name', h.name)
  FROM adm_private.pricing_history h WHERE h.entity = p_entity AND h.entity_id = p_entity_id
  ORDER BY h.revision DESC LIMIT 50;
END $$;

-- Ponto de partida: custos zerados e uma tabela modelo com os três planos.
-- Os valores reais da Fintria são cadastrados pela tela (ou importados de um arquivo JSON),
-- para não ficarem gravados no repositório.
INSERT INTO adm_private.pricing_costs (doc) VALUES ('{
 "versao": 1,
 "itens": [
  {"id": "aluguel", "descricao": "Aluguel", "categoria": "estrutura", "valor": 0},
  {"id": "energia", "descricao": "Energia", "categoria": "estrutura", "valor": 0},
  {"id": "agua", "descricao": "Água", "categoria": "estrutura", "valor": 0},
  {"id": "internet", "descricao": "Internet", "categoria": "estrutura", "valor": 0},
  {"id": "telefone", "descricao": "Telefone", "categoria": "estrutura", "valor": 0},
  {"id": "software", "descricao": "Softwares e sistemas", "categoria": "estrutura", "valor": 0},
  {"id": "equipamentos", "descricao": "Equipamentos (depreciação)", "categoria": "estrutura", "valor": 0},
  {"id": "moveis", "descricao": "Móveis (depreciação)", "categoria": "estrutura", "valor": 0},
  {"id": "prolabore", "descricao": "Pró-labore", "categoria": "pessoal", "valor": 0},
  {"id": "funcionarios", "descricao": "Funcionários", "categoria": "pessoal", "valor": 0},
  {"id": "encargos", "descricao": "Encargos (FGTS e outros)", "categoria": "pessoal", "valor": 0},
  {"id": "alimentacao", "descricao": "Alimentação", "categoria": "pessoal", "valor": 0},
  {"id": "transporte", "descricao": "Transporte", "categoria": "pessoal", "valor": 0},
  {"id": "marketing", "descricao": "Marketing", "categoria": "comercial", "valor": 0},
  {"id": "networking", "descricao": "Networking", "categoria": "comercial", "valor": 0}
 ],
 "reservaPct": 10, "horasDia": 8, "diasSemana": 5, "feriadosAno": 10, "feriasDiasUteis": 22,
 "pessoas": 1, "faturavelPct": 80, "margemSegurancaPct": 20, "margemLucroPct": 70, "impostoPct": 6
}'::jsonb);

INSERT INTO adm_private.pricing_tables (name, doc) VALUES ('BPO Financeiro — modelo', '{
 "versao": 1,
 "arredondarPara": 10,
 "servicos": [
  {"id": "pagar", "nome": "Contas a pagar"},
  {"id": "receber", "nome": "Contas a receber"},
  {"id": "conciliacao", "nome": "Conciliação bancária"},
  {"id": "fluxo", "nome": "Fluxo de caixa"},
  {"id": "documentos", "nome": "Gestão de documentos"},
  {"id": "nfs", "nome": "Emissão de nota fiscal de serviço"},
  {"id": "boletos", "nome": "Emissão de boletos"},
  {"id": "dre", "nome": "DRE gerencial"},
  {"id": "reuniao", "nome": "Reunião mensal de resultados"},
  {"id": "indicadores", "nome": "Indicadores financeiros"}
 ],
 "planos": [
  {"id": "essencial", "nome": "Essencial", "recomendado": false, "valorFixo": 0, "servicos": [
   {"servicoId": "pagar", "minutos": 0}, {"servicoId": "receber", "minutos": 0},
   {"servicoId": "conciliacao", "minutos": 0}, {"servicoId": "fluxo", "minutos": 0}, {"servicoId": "documentos", "minutos": 0}]},
  {"id": "estrategico", "nome": "Estratégico", "recomendado": true, "valorFixo": 0, "servicos": [
   {"servicoId": "pagar", "minutos": 0}, {"servicoId": "receber", "minutos": 0},
   {"servicoId": "conciliacao", "minutos": 0}, {"servicoId": "fluxo", "minutos": 0}, {"servicoId": "documentos", "minutos": 0},
   {"servicoId": "nfs", "minutos": 0}, {"servicoId": "boletos", "minutos": 0}, {"servicoId": "dre", "minutos": 0}]},
  {"id": "executivo", "nome": "Executivo", "recomendado": false, "valorFixo": 0, "servicos": [
   {"servicoId": "pagar", "minutos": 0}, {"servicoId": "receber", "minutos": 0},
   {"servicoId": "conciliacao", "minutos": 0}, {"servicoId": "fluxo", "minutos": 0}, {"servicoId": "documentos", "minutos": 0},
   {"servicoId": "nfs", "minutos": 0}, {"servicoId": "boletos", "minutos": 0}, {"servicoId": "dre", "minutos": 0},
   {"servicoId": "reuniao", "minutos": 0}, {"servicoId": "indicadores", "minutos": 0}]}
 ],
 "regimes": [
  {"id": "simples", "nome": "Simples Nacional", "faixas": [{"ate": null, "minutos": 0, "valor": 0}]},
  {"id": "presumido", "nome": "Lucro Presumido", "faixas": [{"ate": null, "minutos": 0, "valor": 0}]},
  {"id": "real", "nome": "Lucro Real", "faixas": [{"ate": null, "minutos": 0, "valor": 0}]},
  {"id": "imunes", "nome": "Imunes ou isentas", "faixas": [{"ate": null, "minutos": 0, "valor": 0}]}
 ],
 "criterios": [],
 "extras": []
}'::jsonb);

UPDATE adm_private.modules SET available = true WHERE key = 'precificacao';

GRANT EXECUTE ON FUNCTION adm_api.pricing_overview(), adm_api.pricing_get_table(uuid),
 adm_api.pricing_save_costs(integer, jsonb), adm_api.pricing_save_table(uuid, integer, text, boolean, jsonb),
 adm_api.pricing_history(text, text) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('002_precificacao');
NOTIFY pgrst, 'reload schema';
COMMIT;
