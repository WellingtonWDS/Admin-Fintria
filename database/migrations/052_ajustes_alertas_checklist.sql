-- 052: ajustes da revisão da 051.
-- Alertas: só se dá como normalizado o que foi possível conferir agora (fora do horário de um fluxo
-- não se sabe se ele parou: o alerta fica aberto em vez de "normalizar" à noite e reabrir de manhã).
-- Checklist: quem é responsável por um item de outro setor salva o item mantendo o setor dele.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

-- Igual à versão da 051, aceitando manter o setor atual do item.
CREATE OR REPLACE FUNCTION adm_api.checklist_save(p_company uuid, p_id uuid, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_task_company(p_company, true); i adm_private.checklist_items; s jsonb := adm_private.task_scope();
 v_setor uuid; atual uuid;
BEGIN
 BEGIN
  v_setor := nullif(p_doc->>'setor', '')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Setor inválido.';
 END;
 IF p_id IS NOT NULL THEN
  PERFORM adm_private.require_checklist_item(p_company, p_id);
  SELECT sector_id INTO atual FROM adm_private.checklist_items WHERE id = p_id;
 END IF;
 -- Outro setor só se for o que o item já tem (o responsável edita o item sem tirá-lo do setor dele).
 IF NOT (s->>'all')::boolean AND v_setor IS NOT NULL AND v_setor::text IS DISTINCT FROM s->>'sector' AND v_setor IS DISTINCT FROM atual THEN
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'Você só pode cadastrar itens do seu setor (ou de todos os setores).';
 END IF;
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.checklist_items (company_id, name, description, assignee_id, due_date, link_url, position, created_by, sector_id)
   VALUES (p_company, btrim(p_doc->>'nome'), coalesce(p_doc->>'descricao', ''), (p_doc->>'responsavel')::uuid, (p_doc->>'prazo')::date,
    coalesce(p_doc->>'link', ''), coalesce((SELECT max(position) + 1 FROM adm_private.checklist_items WHERE company_id = p_company), 1), who, v_setor)
   RETURNING * INTO i;
  ELSE
   UPDATE adm_private.checklist_items SET name = btrim(p_doc->>'nome'), description = coalesce(p_doc->>'descricao', ''),
    assignee_id = (p_doc->>'responsavel')::uuid, due_date = (p_doc->>'prazo')::date, link_url = coalesce(p_doc->>'link', ''),
    sector_id = v_setor, updated_at = now()
   WHERE id = p_id AND company_id = p_company RETURNING * INTO i;
  END IF;
 EXCEPTION
  WHEN foreign_key_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Responsável ou setor inexistente.';
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR invalid_datetime_format THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Confira os dados do item.';
 END;
 PERFORM adm_private.audit_log(who, CASE WHEN p_id IS NULL THEN 'checklist.create' ELSE 'checklist.update' END, 'company', p_company::text, jsonb_build_object('item', i.id, 'name', i.name));
 RETURN adm_private.checklist_json(i);
END $$;

DROP FUNCTION adm_api.system_alerts_sync(jsonb);

-- p_open: [{key, title}] dos problemas de agora; p_checked: chaves conferidas agora (calculados pelo
-- servidor a partir de system_health). Problema novo: abre e avisa os administradores; problema
-- conferido que sumiu: fecha e avisa que voltou. O que não deu para conferir fica como está.
CREATE FUNCTION adm_api.system_alerts_sync(p_open jsonb, p_checked text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE a record; n integer := 0;
BEGIN
 PERFORM adm_private.require_admin();
 IF p_open IS NULL OR jsonb_typeof(p_open) <> 'array' OR jsonb_array_length(p_open) > 20 OR cardinality(p_checked) > 40 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Alertas inválidos.';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('adm.system_alerts'));
 FOR a IN DELETE FROM adm_private.system_alerts s WHERE s.key = ANY (coalesce(p_checked, '{}'))
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_open) x WHERE x->>'key' = s.key) RETURNING * LOOP
  INSERT INTO adm_private.user_notifications (user_id, kind, payload)
  SELECT u.id, 'sistema.normalizado', jsonb_build_object('key', a.key, 'title', a.title, 'since', a.opened_at) FROM adm_private.users u WHERE u.active AND u.is_admin;
 END LOOP;
 FOR a IN INSERT INTO adm_private.system_alerts (key, title)
   SELECT x->>'key', left(x->>'title', 200) FROM jsonb_array_elements(p_open) x ON CONFLICT (key) DO NOTHING RETURNING * LOOP
  INSERT INTO adm_private.user_notifications (user_id, kind, payload)
  SELECT u.id, 'sistema.alerta', jsonb_build_object('key', a.key, 'title', a.title) FROM adm_private.users u WHERE u.active AND u.is_admin;
  n := n + 1;
 END LOOP;
 RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION adm_api.system_alerts_sync(jsonb, text[]) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('052_ajustes_alertas_checklist');
NOTIFY pgrst, 'reload schema';
COMMIT;
