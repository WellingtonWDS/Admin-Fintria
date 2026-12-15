# Fintria Admin — instruções do projeto

- Idioma: interface, mensagens de erro, comentários e documentação em português do Brasil, linguagem simples.
- Razão social da empresa: **Fintria - Finanças Inteligentes Ltda**. Nunca escrever outro nome nem supor variações (em código, testes, documentos, modelos, e-mails ou mensagens). Na dúvida sobre um dado da empresa, perguntar ao responsável.
- Base: banco e papéis próprios (`adm_*`). O servidor PostgreSQL da VPS é compartilhado com outros sistemas: não reutilizar nem alterar chaves, papéis ou bancos deles.
- Frontend sem framework: módulos ES nativos. Dados do usuário entram no DOM sempre como texto (`h()` em `assets/js/dom.js`), nunca via `innerHTML`.
- Backend: handlers `Request → Response` em `server/`, registrados em `server/routes.js` (rota em `API_PATHS`). Na Vercel há uma só função, `api/index.js` (o plano Hobby aceita no máximo 12): o `vercel.json` reescreve `/api/<rota>` para ela. Não criar outros arquivos em `api/`. Gravações passam por `readWrite()` (POST, mesma origem, JSON, limite de tamanho).
- Banco: nada de acesso direto a tabelas. Toda operação é uma função `adm_api.*` SECURITY DEFINER com `search_path` fixo que chama `adm_private.require_actor()`, `require_admin()` ou `require_module(chave, escrita)`. Erros para o usuário: `RAISE SQLSTATE 'PT4xx' USING MESSAGE = '...'`.
- Migrações: numeradas, aplicadas manualmente na VPS, **nunca editar uma já publicada** — sempre criar a próxima e registrar em `adm_private.schema_migrations`.
- Permissões por módulo: catálogo em `adm_private.modules`; liberação em `adm_private.user_modules` (`read`/`write`). Admin acessa tudo.
- Antes de entregar: `npm run check` (unitários, build e integração com PostgreSQL 17 + PostgREST 14.15 em Docker). Se o Docker não estiver ativo no ambiente: `sudo dockerd &`.
- Atualizar `docs/implantacao.md` quando a entrega exigir algo novo na VPS ou na Vercel.
- Publicação: enquanto o sistema está em desenvolvimento, alterações conferidas (`npm run check`) vão direto para a `main` (autorizado pelo responsável), sem pull request. Se a entrega tiver migração nova, avisar para aplicá-la na VPS.
- Ao entregar migração nova, mandar ao responsável os três comandos da VPS (curl do raw do GitHub → `docker cp` para `postgres_apps` → `docker exec postgres_apps psql -d fintria_admin -v ON_ERROR_STOP=1 -f`), como em `docs/implantacao.md`.
- Seguir `docs/roadmap.md` (fases e escopo) e marcar a fase como feita ao concluir.
