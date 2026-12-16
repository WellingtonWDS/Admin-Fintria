-- Correção da Fase 13 (migração 022): contrato de projeto não prepara implantação.
-- O projeto (terms.billing = 'projeto', migração 018) não muda a mensalidade nem o plano da
-- empresa; tratá-lo como troca de plano marcaria as rotinas do BPO como "saindo", substituiria
-- a implantação pendente e refaria os prazos do checklist. Agora o gatilho só age em contratos
-- mensais.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE OR REPLACE FUNCTION adm_private.contract_onboarding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE t jsonb := NEW.doc->'terms';
BEGIN
 IF adm_private.contract_billing(NEW) = 'projeto' THEN RETURN NEW; END IF;
 BEGIN
  PERFORM adm_private.onboarding_start(NEW.company_id, NEW.id, nullif(t->>'tableId', '')::uuid, nullif(t->>'planId', ''),
   (t->>'startDate')::date, NEW.created_by);
 EXCEPTION WHEN OTHERS THEN
  PERFORM adm_private.audit_log(NULL, 'onboarding.error', 'contract', NEW.id::text, jsonb_build_object('error', SQLERRM));
 END;
 RETURN NEW;
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('023_implantacao_projeto');
NOTIFY pgrst, 'reload schema';
COMMIT;
