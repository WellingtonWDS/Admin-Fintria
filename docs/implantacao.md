# Implantação — passo a passo

Mesma arquitetura do CJS-Escala, com **banco, PostgREST, chaves e usuários próprios**. Nada do
CJS-Escala é alterado. Os passos marcados com 🔐 usam segredos: gere-os na hora e guarde-os
num cofre de senhas, nunca no repositório nem em chats.

```
Navegador ──HTTPS + cookie──▶ Vercel (admin.fintria.com.br: páginas e /api/*)
                                   │ JWT de 60 s
                                   ▼
            Caddy (api.fintria.com.br/admin) ──▶ PostgREST "postgrest-admin" ──▶ PostgreSQL: banco fintria_admin
```

## 1. Gerar os segredos 🔐

Quatro valores aleatórios, cada um diferente:

```bash
openssl rand -hex 32     # AUTH_SESSION_SECRET (Vercel)
openssl rand -hex 32     # DB_JWT_SECRET (Vercel) = PGRST_JWT_SECRET (PostgREST)
openssl rand -hex 24     # senha do papel adm_authenticator (PostgREST → PostgreSQL)
openssl rand -base64 32  # VAULT_KEY (Vercel): chave do cofre de senhas (Fase 5)
```

## 2. Banco de dados na VPS

Use o mesmo servidor PostgreSQL do CJS-Escala, mas um **banco novo**. Os papéis deste sistema
começam com `adm_` e não colidem com os `cjs_*`.

Se o PostgreSQL roda em Docker, troque `psql ...` por `docker exec -i <container-do-postgres> psql ...`
(no `\password`, use `docker exec -it`). Os arquivos são enviados com `<`, então funcionam nos dois casos.

```bash
psql -U postgres -c "CREATE DATABASE fintria_admin;"
psql -U postgres -d fintria_admin -v ON_ERROR_STOP=1 < database/migrations/001_base.sql
psql -U postgres -d fintria_admin -v ON_ERROR_STOP=1 < database/migrations/002_precificacao.sql
```

Defina a senha do `adm_authenticator` 🔐 (o `\password` pede a senha sem mostrá-la):

```bash
psql -U postgres -d fintria_admin -c "\password adm_authenticator"
```

Faça backup deste banco junto com os demais (por exemplo, incluir `fintria_admin` no `pg_dump` diário).

## 3. PostgREST dedicado

Uma instância nova, na mesma rede Docker do PostgreSQL. **Não** altere o PostgREST do CJS-Escala.
Exemplo para o `docker-compose.yml` da VPS (ajuste o nome da rede e do host do banco):

```yaml
  postgrest-admin:
    image: postgrest/postgrest:v14.15
    restart: unless-stopped
    environment:
      PGRST_DB_URI: postgres://adm_authenticator:${ADM_AUTHENTICATOR_PASSWORD}@postgres:5432/fintria_admin
      PGRST_DB_SCHEMAS: adm_api
      PGRST_DB_ANON_ROLE: adm_anonymous
      PGRST_DB_PRE_REQUEST: adm_api.check_session
      PGRST_JWT_SECRET: ${ADM_PGRST_JWT_SECRET}
      PGRST_JWT_AUD: fintria-admin-postgrest
      PGRST_DB_POOL: 5
    networks: [rede-do-postgres]
```

As duas variáveis `${...}` ficam no `.env` da VPS 🔐, não no compose. Não publique a porta 3000:
só o Caddy acessa.

## 4. Caddy: `api.fintria.com.br/admin`

Dentro do bloco já existente de `api.fintria.com.br`, ao lado do `/escala`:

```caddy
handle_path /admin/* {
	reverse_proxy postgrest-admin:3000
}
```

Recarregue o Caddy e confira: sem sessão, a resposta precisa ser **401**.

```bash
curl -i -X POST https://api.fintria.com.br/admin/rpc/check_session -H 'Content-Type: application/json' -d '{}'
```

## 5. Primeiro administrador

No seu computador, com o repositório baixado (`npm install` uma vez), gere o hash da senha. A
senha é digitada sem aparecer e nunca vai para o banco, só o hash:

```bash
node scripts/hash-password.mjs
```

Na VPS, crie o admin (aspas simples em volta do hash, porque ele tem `$`):

```bash
psql -U postgres -d fintria_admin -v ON_ERROR_STOP=1 \
  -v email='seu-email@fintria.com.br' -v name='Seu Nome' \
  -v hash='COLE_O_HASH_AQUI' < database/bootstrap-admin.sql
```

No primeiro acesso o sistema pede para trocar a senha. O mesmo comando serve para recuperar o
acesso de um admin que esqueceu a senha.

## 6. Vercel

1. **Add New → Project**, importe `WellingtonWDS/Admin-Fintria`. Em *Framework Preset*, deixe
   **Other**: o `vercel.json` já define o build (`npm run build`) e a pasta `dist`.
2. Em **Settings → Environment Variables** (Production) 🔐:

   | Variável | Valor |
   |---|---|
   | `AUTH_SESSION_SECRET` | primeiro valor do passo 1 |
   | `DB_API_URL` | `https://api.fintria.com.br/admin` |
   | `DB_JWT_SECRET` | o mesmo `PGRST_JWT_SECRET` do passo 3 |
   | `APP_ORIGIN` | `https://admin.fintria.com.br` |
   | `VAULT_KEY` | quarto valor do passo 1 (cofre de senhas do módulo Apoio) |

3. **Settings → Domains**: adicione `admin.fintria.com.br`. No DNS do domínio, crie o registro
   que a Vercel indicar (normalmente `CNAME admin → cname.vercel-dns.com`).
4. Refaça o deploy depois de cadastrar as variáveis.

### Chave do cofre de senhas (`VAULT_KEY`) 🔐

As senhas salvas no módulo Apoio são criptografadas na Vercel (AES-256-GCM) antes de ir para o
banco; o banco guarda só o texto cifrado. A chave fica **só** na Vercel.

- Gere com `openssl rand -base64 32` (32 bytes em base64) e cadastre como `VAULT_KEY`
  (Production). Refaça o deploy.
- **Guarde uma cópia em local seguro** (fora do repositório e do banco). Sem a chave, as senhas
  salvas não podem ser recuperadas — nem por backup do banco.
- Sem `VAULT_KEY`, o resto do sistema funciona e o módulo avisa que o cofre não está configurado.
- **Trocar a chave**: cadastre a nova em `VAULT_KEY` e a antiga em `VAULT_KEY_PREVIOUS`. As senhas
  antigas continuam abrindo; cada senha alterada passa a usar a chave nova. Só remova
  `VAULT_KEY_PREVIOUS` quando todas tiverem sido regravadas.

As funções rodam na região `arn1`, a mesma do CJS-Escala, para ficarem perto da VPS. Se a VPS
estiver em outro lugar, ajuste `regions` no `vercel.json`.

## 7. Conferência final

- `https://admin.fintria.com.br` abre a tela de login.
- Entrar com o admin pede a troca da senha; depois aparecem Início, Precificação, os demais módulos ("em breve") e Usuários.
- Cadastre um usuário de teste com só um módulo, entre com ele em outra janela anônima e confira
  que ele vê só esse módulo e não vê Usuários. Depois desative-o: a sessão dele cai na hora.

## Migrações

| Arquivo | Entrega | O que faz |
| --- | --- | --- |
| `001_base.sql` | Estrutura base | Papéis, usuários, sessões, módulos, auditoria |
| `002_precificacao.sql` | Precificação | Custo da hora, tabelas de preço e histórico; libera o módulo no menu. Sem variáveis novas na Vercel |
| `003_empresas.sql` | Fase 1 — Empresas e equipe | Cadastro de empresas, mensalidade com vigência, vínculos com a equipe e dados de colaborador; módulo Empresas no menu. Sem variáveis novas na Vercel |
| `004_tarefas.sql` | Fase 2 — Tarefas e checklists | Configuração (regras, feriados, tarefas padrão, checklist padrão), rotinas por empresa, registro das ocorrências e checklist de implantação; libera o módulo Tarefas. Sem variáveis novas na Vercel |
| `005_tempo.sql` | Fase 3 — Tempo e painel | Cronômetro por empresa (sessões, pausas, encerramento automático de sessões esquecidas), lançamento manual e ajustes auditados, configuração do cronômetro e números do painel. Sem variáveis novas na Vercel |
| `006_rentabilidade.sql` | Fase 4 — Rentabilidade | Gasto da operação por mês (do Custo da hora ou informado), receitas avulsas, tempo previsto por empresa e dados para receita × gasto, capacidade, tendência e simulador; libera o módulo Rentabilidade (para não administradores, liberar em Usuários). Sem variáveis novas na Vercel |
| `007_apoio.sql` | Fase 5 — Apoio e relatórios | Senhas salvas (só o texto cifrado), anotações, atas de reunião e links por empresa ou gerais; histórico de acessos às senhas; reaberturas para os relatórios de Tarefas; libera o módulo Apoio (para não administradores, liberar em Usuários). **Variável nova na Vercel: `VAULT_KEY`** (ver passo 6) |

Cada migração nova é aplicada na VPS com três comandos (baixar do GitHub, copiar para o
container do PostgreSQL e executar). Exemplo com a 002 — nas próximas, troque só o nome do arquivo:

```bash
curl -fsSL https://raw.githubusercontent.com/WellingtonWDS/admin-fintria/main/database/migrations/002_precificacao.sql -o /tmp/002_precificacao.sql
```

```bash
docker cp /tmp/002_precificacao.sql postgres_apps:/tmp/002_precificacao.sql
```

```bash
docker exec postgres_apps psql -U postgres -d fintria_admin -v ON_ERROR_STOP=1 -f /tmp/002_precificacao.sql
```

Aplique na ordem e uma vez só. Para ver o que já foi aplicado:

```bash
docker exec postgres_apps psql -U postgres -d fintria_admin -c "SELECT * FROM adm_private.schema_migrations ORDER BY version;"
```

Se o repositório virar privado, o `curl` acima deixa de funcionar sem token: envie o arquivo com
`scp` ou cole o conteúdo num arquivo em `/tmp` da VPS.

Depois da 002 o módulo vem com valores zerados e uma tabela-modelo: lance os custos reais pela tela
(ou pelo botão **Importar**, com um arquivo JSON exportado). Valores reais **não** ficam no repositório.
