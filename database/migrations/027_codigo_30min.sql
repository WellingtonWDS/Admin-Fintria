-- Código de confirmação do aceite do contrato: passa a valer 30 minutos (antes, 10).
-- O prazo conta a partir do pedido do cliente na página do contrato, não do envio do link.
-- Demais regras iguais (5 códigos por hora, 30 segundos entre pedidos, 5 tentativas por código).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Versão da migração 010, só com o prazo alterado.
CREATE OR REPLACE FUNCTION adm_api.pub_contract_code(p_token text, p_code_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE c adm_private.contracts := adm_private.contract_by_token(p_token);
BEGIN
 IF c.status <> 'enviado' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este contrato não está aguardando aceite.'; END IF;
 IF c.code_window_start IS NULL OR c.code_window_start < now() - interval '1 hour' THEN
  c.code_window_start := now(); c.code_window_count := 0;
 END IF;
 IF c.code_window_count >= 5 THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Muitos códigos pedidos. Aguarde uma hora e tente de novo.'; END IF;
 IF c.code_sent_at > now() - interval '30 seconds' THEN RAISE SQLSTATE 'PT429' USING MESSAGE = 'Aguarde alguns segundos antes de pedir outro código.'; END IF;
 UPDATE adm_private.contracts SET code_hash = p_code_hash, code_expires = now() + interval '30 minutes', code_attempts = 0,
  code_sent_at = now(), code_window_start = c.code_window_start, code_window_count = c.code_window_count + 1 WHERE id = c.id;
 RETURN jsonb_build_object('number', c.number, 'signer', c.doc->'signer', 'client', c.doc->'client'->>'legalName',
  'contractor', (SELECT doc->>'legalName' FROM adm_private.contract_settings));
END $$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('027_codigo_30min');
NOTIFY pgrst, 'reload schema';
COMMIT;
