-- 039: ajustes da ficha de handoff (Fase 19).
-- 1) Sugestões da ficha vêm só de contrato mensal (não de projeto) e o valor é a mensalidade em vigor (já reajustada).
-- 2) Prefixo da pasta do terceiro setor passa a ser A (Associações/Entidades).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE OR REPLACE FUNCTION adm_api.handoff_get(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, false); c adm_private.companies; k adm_private.contracts;
 h adm_private.company_handoffs; ct jsonb;
BEGIN
 SELECT * INTO c FROM adm_private.companies WHERE id = p_company;
 SELECT x.* INTO k FROM adm_private.contracts x WHERE x.company_id = p_company AND x.status = 'assinado'
  AND adm_private.contract_billing(x) = 'mensal' ORDER BY x.signed_at DESC NULLS LAST LIMIT 1;
 SELECT * INTO h FROM adm_private.company_handoffs WHERE company_id = p_company;
 SELECT x INTO ct FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'contacts') = 'array' THEN c.details->'contacts' ELSE '[]'::jsonb END) x
 ORDER BY coalesce((x->>'main')::boolean, false) DESC LIMIT 1;
 RETURN jsonb_build_object(
  'canEdit', adm_private.has_module('tarefas', true),
  'handoff', adm_private.handoff_json(h),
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
    'valorMensal', CASE WHEN k.id IS NOT NULL THEN adm_private.contract_current_fee(k, adm_private.today_br())
      ELSE (SELECT f.amount FROM adm_private.company_fees f WHERE f.company_id = c.id ORDER BY f.starts_on DESC LIMIT 1) END)),
  'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name)) FROM adm_private.users u WHERE u.active), '[]'::jsonb));
END $$;

-- n8n: empresas com ficha enviada e sem pasta no Drive (até 10; cada uma até 5 tentativas).
CREATE OR REPLACE FUNCTION adm_api.int_drive_jobs() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE r jsonb;
BEGIN
 PERFORM adm_private.require_integration();
 WITH alvo AS (
  SELECT h.company_id FROM adm_private.company_handoffs h JOIN adm_private.companies c ON c.id = h.company_id AND c.deleted_at IS NULL
  WHERE h.status = 'enviada' AND h.drive_at IS NULL AND h.drive_tries < 5 AND c.drive_url = ''
  ORDER BY h.submitted_at LIMIT 10 FOR UPDATE OF h SKIP LOCKED),
 marcadas AS (UPDATE adm_private.company_handoffs h SET drive_tries = h.drive_tries + 1 FROM alvo WHERE h.company_id = alvo.company_id RETURNING h.*)
 SELECT coalesce(jsonb_agg(jsonb_build_object('companyId', m.company_id,
   'folderName', left(CASE WHEN m.doc->>'porte' = 'mei' THEN 'M' ELSE CASE m.doc->>'segmento' WHEN 'comercio' THEN 'C' WHEN 'servico' THEN 'S'
     WHEN 'industria' THEN 'I' WHEN 'terceiro' THEN 'A' ELSE 'X' END END || ' - ' || c.legal_name, 200))), '[]'::jsonb)
 INTO r FROM marcadas m JOIN adm_private.companies c ON c.id = m.company_id;
 RETURN r;
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('039_ajustes_handoff');
NOTIFY pgrst, 'reload schema';
COMMIT;
