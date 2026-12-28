-- 048: trilha da Fintria (onboarding fora do sistema: manual, PLR, políticas...).
-- Um documento só, editado pelo administrador na Central de Soluções. Cada item vale para todos ou
-- para certos perfis de acesso e pode ter perguntas para o quiz. O progresso continua em
-- adm_private.help_steps (045), com o passo "fintria-<id do item>".
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.onboarding_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 doc jsonb NOT NULL DEFAULT '{"itens":[]}'::jsonb CHECK (jsonb_typeof(doc) = 'object'),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE adm_private.onboarding_config ENABLE ROW LEVEL SECURITY;
INSERT INTO adm_private.onboarding_config DEFAULT VALUES;

-- Itens da trilha. O administrador recebe todos, com a lista de perfis; os demais, só os do seu perfil
-- (lista "perfis" vazia = todos).
CREATE FUNCTION adm_api.onboarding_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor(); u adm_private.users; c adm_private.onboarding_config;
BEGIN
 SELECT * INTO u FROM adm_private.users WHERE id = who;
 SELECT * INTO c FROM adm_private.onboarding_config;
 IF u.is_admin THEN
  RETURN jsonb_build_object('doc', c.doc, 'revision', c.revision, 'updatedAt', c.updated_at, 'profileId', u.access_profile_id,
   'profiles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY lower(p.name)) FROM adm_private.access_profiles p), '[]'::jsonb));
 END IF;
 RETURN jsonb_build_object('profileId', u.access_profile_id, 'doc', jsonb_build_object('itens', coalesce((
  SELECT jsonb_agg(i ORDER BY n) FROM jsonb_array_elements(c.doc->'itens') WITH ORDINALITY x(i, n)
  WHERE jsonb_array_length(coalesce(i->'perfis', '[]'::jsonb)) = 0 OR i->'perfis' ? coalesce(u.access_profile_id::text, '')), '[]'::jsonb)));
END $$;

-- Grava o documento inteiro (o navegador e o servidor já validam cada campo; aqui, a forma e o tamanho).
CREATE FUNCTION adm_api.onboarding_config_save(p_revision integer, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); item jsonb;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' OR jsonb_typeof(p_doc->'itens') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_doc->'itens') > 50 OR octet_length(p_doc::text) > 200000 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Trilha da Fintria inválida (até 50 itens).';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_doc->'itens') LOOP
  IF jsonb_typeof(item) <> 'object' OR coalesce(item->>'id', '') !~ '^[a-z0-9]{1,12}$'
   OR length(btrim(coalesce(item->>'titulo', ''))) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(coalesce(item->'perfis', '[]'::jsonb)) <> 'array'
   OR jsonb_typeof(coalesce(item->'perguntas', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(item->'perguntas', '[]'::jsonb)) > 5 THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Item da trilha da Fintria inválido.';
  END IF;
 END LOOP;
 IF (SELECT count(DISTINCT i->>'id') FROM jsonb_array_elements(p_doc->'itens') i) <> jsonb_array_length(p_doc->'itens') THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Itens repetidos na trilha da Fintria.';
 END IF;
 UPDATE adm_private.onboarding_config SET doc = p_doc, revision = revision + 1, updated_by = who, updated_at = now()
  WHERE revision = p_revision;
 IF NOT FOUND THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE = 'A trilha da Fintria foi alterada por outra pessoa. Recarregue a página.';
 END IF;
 PERFORM adm_private.audit_log(who, 'onboarding_save', 'onboarding_config', NULL);
 RETURN adm_api.onboarding_config_get();
END $$;

REVOKE ALL ON FUNCTION adm_api.onboarding_config_get(), adm_api.onboarding_config_save(integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.onboarding_config_get(), adm_api.onboarding_config_save(integer, jsonb) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('048_trilha_fintria');
NOTIFY pgrst, 'reload schema';
COMMIT;
