-- 041: perfis de acesso.
-- Um perfil é um conjunto de módulos (ver ou editar). Ao escolher o perfil para um usuário, os
-- módulos dele passam a ser os do perfil; ao alterar o perfil, todos os usuários com ele são
-- atualizados. Usuário sem perfil = "Personalizado" (módulos escolhidos um a um, como antes).
-- Administrador continua acessando tudo, com ou sem perfil.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

CREATE TABLE adm_private.access_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
 modules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(modules) = 'array'),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES adm_private.users ON DELETE SET NULL
);
CREATE UNIQUE INDEX access_profiles_name ON adm_private.access_profiles (lower(btrim(name)));
ALTER TABLE adm_private.access_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE adm_private.users ADD COLUMN access_profile_id uuid REFERENCES adm_private.access_profiles ON DELETE SET NULL;
CREATE INDEX users_access_profile ON adm_private.users (access_profile_id) WHERE access_profile_id IS NOT NULL;

-- Perfis iniciais (podem ser alterados ou excluídos depois).
INSERT INTO adm_private.access_profiles (name, description, modules)
SELECT p.name, p.description, coalesce((SELECT jsonb_agg(jsonb_build_object('key', m.key, 'access', x.access) ORDER BY m.position, m.key)
  FROM jsonb_each_text(p.mods) x(key, access) JOIN adm_private.modules m ON m.key = x.key), '[]'::jsonb)
FROM (VALUES
 ('Comercial', 'Vendas: CRM, propostas e contratos.',
  '{"crm":"write","propostas":"write","contratos":"write","precificacao":"read","empresas":"read","agenda":"write"}'::jsonb),
 ('Operação', 'Rotina do BPO: tarefas das empresas, agenda e cofre de acessos.',
  '{"tarefas":"write","empresas":"read","agenda":"write","apoio":"write"}'::jsonb),
 ('Gerência', 'Todos os módulos, com edição (sem administrar usuários).',
  (SELECT jsonb_object_agg(key, 'write') FROM adm_private.modules)),
 ('Sucesso do Cliente', 'Relacionamento com os clientes: empresas, tarefas e agenda; vê contratos, propostas e CRM.',
  '{"empresas":"write","tarefas":"write","agenda":"write","contratos":"read","propostas":"read","crm":"read","apoio":"read"}'::jsonb)
) p(name, description, mods);

CREATE FUNCTION adm_private.access_profile_json(p adm_private.access_profiles) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'modules', p.modules, 'revision', p.revision,
  'updatedAt', p.updated_at, 'users', (SELECT count(*) FROM adm_private.users u WHERE u.access_profile_id = p.id AND u.active))
$$;

-- Igual à versão da migração 003, mais o perfil de acesso.
CREATE OR REPLACE FUNCTION adm_private.user_json(u adm_private.users) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
 SELECT jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'isAdmin', u.is_admin, 'active', u.active,
  'mustChangePassword', u.must_change_password, 'revision', u.revision, 'createdAt', u.created_at,
  'updatedAt', u.updated_at, 'modules', adm_private.user_modules_json(u.id), 'profileId', u.access_profile_id,
  'lastLoginAt', (SELECT max(created_at) FROM adm_private.sessions WHERE user_id = u.id),
  'team', (SELECT jsonb_build_object('role', t.role, 'scope', t.scope, 'phone', t.phone, 'salary', t.salary,
    'monthlyHours', t.monthly_hours, 'countsHours', t.counts_hours,
    'companies', (SELECT count(*) FROM adm_private.company_members m JOIN adm_private.companies c ON c.id = m.company_id
      WHERE m.user_id = u.id AND c.deleted_at IS NULL))
   FROM adm_private.team_profiles t WHERE t.user_id = u.id))
$$;

CREATE FUNCTION adm_api.access_profiles_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
BEGIN
 PERFORM adm_private.require_admin();
 RETURN coalesce((SELECT jsonb_agg(adm_private.access_profile_json(p) ORDER BY lower(p.name)) FROM adm_private.access_profiles p), '[]'::jsonb);
END $$;

-- Cria (p_id nulo) ou altera um perfil; os usuários com ele recebem os novos módulos.
CREATE FUNCTION adm_api.access_profile_save(p_id uuid, p_revision integer, p_name text, p_description text, p_modules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); p adm_private.access_profiles; item jsonb; mods jsonb; u uuid; n integer := 0;
BEGIN
 IF p_modules IS NULL OR jsonb_typeof(p_modules) <> 'array' OR jsonb_array_length(p_modules) > 100 THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Lista de módulos inválida.';
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_modules) LOOP
  IF jsonb_typeof(item) <> 'object' OR NOT EXISTS (SELECT 1 FROM adm_private.modules WHERE key = item->>'key')
   OR item->>'access' IS NULL OR item->>'access' NOT IN ('read', 'write') THEN
   RAISE SQLSTATE 'PT400' USING MESSAGE = 'Módulo ou nível de acesso inválido.';
  END IF;
 END LOOP;
 IF (SELECT count(DISTINCT e->>'key') FROM jsonb_array_elements(p_modules) e) <> jsonb_array_length(p_modules) THEN
  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Módulo repetido na lista.';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'access', e->>'access') ORDER BY m.position, m.key), '[]'::jsonb) INTO mods
 FROM jsonb_array_elements(p_modules) e JOIN adm_private.modules m ON m.key = e->>'key';
 BEGIN
  IF p_id IS NULL THEN
   INSERT INTO adm_private.access_profiles (name, description, modules, updated_by)
   VALUES (btrim(p_name), btrim(coalesce(p_description, '')), mods, who) RETURNING * INTO p;
  ELSE
   SELECT * INTO p FROM adm_private.access_profiles WHERE id = p_id FOR UPDATE;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Perfil não encontrado.'; END IF;
   IF p_revision IS DISTINCT FROM p.revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'Este perfil foi alterado por outra pessoa. Recarregue e tente de novo.';
   END IF;
   UPDATE adm_private.access_profiles SET name = btrim(p_name), description = btrim(coalesce(p_description, '')), modules = mods,
    revision = revision + 1, updated_at = now(), updated_by = who WHERE id = p_id RETURNING * INTO p;
  END IF;
 EXCEPTION
  WHEN unique_violation THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Já existe um perfil com este nome.';
  WHEN check_violation OR not_null_violation THEN RAISE SQLSTATE 'PT400' USING MESSAGE = 'Informe o nome (até 80 caracteres) e a descrição (até 300).';
 END;
 FOR u IN SELECT id FROM adm_private.users WHERE access_profile_id = p.id FOR UPDATE LOOP
  PERFORM adm_private.replace_modules(u, mods, who);
  UPDATE adm_private.users SET revision = revision + 1, updated_at = now() WHERE id = u;
  n := n + 1;
 END LOOP;
 PERFORM adm_private.audit_log(who, CASE WHEN p_id IS NULL THEN 'profile.create' ELSE 'profile.update' END, 'access_profile', p.id::text,
  jsonb_build_object('name', p.name, 'modules', mods, 'users', n));
 RETURN adm_private.access_profile_json(p);
END $$;

-- Exclui o perfil; quem o usava fica "Personalizado", com os mesmos módulos de antes.
CREATE FUNCTION adm_api.access_profile_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); p adm_private.access_profiles;
BEGIN
 DELETE FROM adm_private.access_profiles WHERE id = p_id RETURNING * INTO p;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Perfil não encontrado.'; END IF;
 PERFORM adm_private.audit_log(who, 'profile.delete', 'access_profile', p.id::text, jsonb_build_object('name', p.name));
END $$;

-- Define o perfil do usuário (nulo = Personalizado, mantém os módulos atuais).
CREATE FUNCTION adm_api.user_set_profile(p_user uuid, p_profile uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, adm_private AS $$
DECLARE who uuid := adm_private.require_admin(); p adm_private.access_profiles; u adm_private.users;
BEGIN
 IF p_profile IS NOT NULL THEN
  SELECT * INTO p FROM adm_private.access_profiles WHERE id = p_profile;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Perfil não encontrado.'; END IF;
 END IF;
 UPDATE adm_private.users SET access_profile_id = p_profile WHERE id = p_user RETURNING * INTO u;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404' USING MESSAGE = 'Usuário não encontrado.'; END IF;
 IF p_profile IS NOT NULL THEN PERFORM adm_private.replace_modules(u.id, p.modules, who); END IF;
 PERFORM adm_private.audit_log(who, 'user.profile', 'user', u.id::text, jsonb_build_object('profile', p.name, 'modules', adm_private.user_modules_json(u.id)));
 RETURN adm_private.user_json(u);
END $$;

REVOKE ALL ON FUNCTION adm_api.access_profiles_list(), adm_api.access_profile_save(uuid, integer, text, text, jsonb),
 adm_api.access_profile_delete(uuid), adm_api.user_set_profile(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_api.access_profiles_list(), adm_api.access_profile_save(uuid, integer, text, text, jsonb),
 adm_api.access_profile_delete(uuid), adm_api.user_set_profile(uuid, uuid) TO adm_authenticated;

INSERT INTO adm_private.schema_migrations (version) VALUES ('041_perfis_de_acesso');
NOTIFY pgrst, 'reload schema';
COMMIT;
