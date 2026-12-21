-- 045: progresso da trilha para iniciantes da Central de Soluções, guardado por pessoa
-- (antes ficava só no navegador). Cada linha é um passo marcado como feito.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.help_steps (
 user_id uuid NOT NULL REFERENCES adm_private.users ON DELETE CASCADE,
 step text NOT NULL CHECK (step ~ '^[a-z0-9-]{1,40}$'),
 done_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id, step)
);
ALTER TABLE adm_private.help_steps ENABLE ROW LEVEL SECURITY;

-- Passos feitos pela própria pessoa.
CREATE FUNCTION adm_api.help_steps() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT coalesce(jsonb_agg(step ORDER BY step), '[]'::jsonb) FROM adm_private.help_steps WHERE user_id = adm_private.require_actor()
$$;

-- Marca ou desmarca um passo da própria pessoa. Devolve os passos feitos.
CREATE FUNCTION adm_api.help_step_set(p_step text, p_done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_actor();
BEGIN
 IF p_step IS NULL OR p_step !~ '^[a-z0-9-]{1,40}$' OR p_done IS NULL THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Passo da trilha inválido.';
 END IF;
 IF p_done THEN
  IF (SELECT count(*) FROM adm_private.help_steps WHERE user_id = who) >= 100 THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Passos demais na trilha.';
  END IF;
  INSERT INTO adm_private.help_steps (user_id, step) VALUES (who, p_step) ON CONFLICT DO NOTHING;
 ELSE
  DELETE FROM adm_private.help_steps WHERE user_id = who AND step = p_step;
 END IF;
 RETURN adm_api.help_steps();
END $$;

REVOKE ALL ON FUNCTION adm_api.help_steps(), adm_api.help_step_set(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.help_steps(), adm_api.help_step_set(text, boolean) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('045_trilha_ajuda');
NOTIFY pgrst, 'reload schema';
COMMIT;
