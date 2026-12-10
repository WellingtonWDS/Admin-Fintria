-- Cria (ou reativa) o primeiro administrador. Executar como administrador do PostgreSQL:
--   node scripts/hash-password.mjs            (gera o hash bcrypt da senha, sem mostrá-la)
--   psql -v ON_ERROR_STOP=1 -d fintria_admin \
--     -v email='voce@fintria.com.br' -v name='Seu Nome' -v hash='$2a$12$...' \
--     < database/bootstrap-admin.sql
-- A senha nunca é enviada ao banco: só o hash. No primeiro acesso o sistema pede a troca.
BEGIN;
SET LOCAL ROLE adm_owner;
INSERT INTO adm_private.users (email, name, password_hash, is_admin, active, must_change_password)
VALUES (lower(btrim(:'email')), btrim(:'name'), :'hash', true, true, true)
ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash,
 is_admin = true, active = true, must_change_password = true,
 revision = adm_private.users.revision + 1, updated_at = now();
INSERT INTO adm_private.audit (actor_id, action, target_type, target_id, details)
SELECT id, 'user.bootstrap_admin', 'user', id::text, jsonb_build_object('email', email)
FROM adm_private.users WHERE email = lower(btrim(:'email'));
COMMIT;
