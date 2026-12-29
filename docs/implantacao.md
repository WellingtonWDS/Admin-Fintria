# Implantação — passo a passo

Sistema com **banco, PostgREST, chaves e usuários próprios**. Nada dos outros sistemas da VPS
é alterado. Os passos marcados com 🔐 usam segredos: gere-os na hora e guarde-os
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

Use o servidor PostgreSQL que já roda na VPS, mas um **banco novo**. Os papéis deste sistema
começam com `adm_` e não colidem com os de outros sistemas.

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

Uma instância nova, na mesma rede Docker do PostgreSQL. **Não** altere o PostgREST de outros sistemas.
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
   | `VAULT_KEY` | quarto valor do passo 1 (cofre de senhas do módulo Apoio e conexões com o Google) |
   | `GOOGLE_CLIENT_ID` | ID do cliente OAuth do Google Cloud (ver "Google Agenda" abaixo) |
   | `GOOGLE_CLIENT_SECRET` | chave secreta do mesmo cliente OAuth |
   | `N8N_SECRET` | chave compartilhada com o n8n: `openssl rand -hex 32` (ver "n8n" abaixo) |
   | `N8N_WEBHOOK_URL` | Production URL do webhook do fluxo `n8n/1-avisos-e-mensagens.json` (https) |
   | `INBOX_ADDRESS` | caixa de recebimento, ex.: `docs@fintria.com.br` |
   | `VAPID_PUBLIC_KEY` | chave pública dos avisos no navegador (gerada na VPS, ver "Lembretes de tempo" abaixo) |
   | `VAPID_PRIVATE_KEY` | chave privada gerada junto com a pública |
   | `NOTION_TOKEN` | chave da integração do Notion, só leitura (opcional, ver "Base de Conhecimento" abaixo) |
   | `CONTAAZUL_CLIENT_ID` | identificador do aplicativo de produção no Conta Azul (opcional, ver "Conta Azul" abaixo) |
   | `CONTAAZUL_CLIENT_SECRET` | chave secreta do mesmo aplicativo |
   | `VAPID_SUBJECT` | contato do remetente dos avisos, ex.: `mailto:contato@fintria.com.br` |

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

### Google Agenda (`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`) 🔐

Cada pessoa conecta o próprio Google Agenda pela tela Agenda. Para isso, o sistema precisa de um
projeto no Google Cloud (feito uma vez, por quem administra a conta Google da Fintria):

1. Em [console.cloud.google.com](https://console.cloud.google.com), crie um projeto
   (ex.: "Fintria Admin").
2. **APIs e serviços → Biblioteca**: procure **Google Calendar API** e clique em **Ativar**.
3. **Google Auth Platform** (antes chamada "Tela de consentimento OAuth") → **Primeiros passos**:
   - Nome do app: `Fintria Admin`; e-mail de suporte: o seu.
   - **Público**: escolha **Interno** se todos usam contas do Google Workspace da Fintria
     (`@fintria.com.br`). Não precisa de verificação do Google e a conexão não expira.
   - Se alguém usa conta pessoal (`@gmail.com`), escolha **Externo** e depois clique em
     **Publicar app** (status "Em produção"). Enquanto estiver "Em teste", o Google desconecta
     todos a cada 7 dias. Sem a verificação do Google, cada pessoa vê o aviso "o Google não
     verificou este app" ao conectar: clique em **Avançado → Acessar Fintria Admin**. Isso é
     esperado para uso interno.
4. **Acesso a dados → Adicionar ou remover escopos**: marque `.../auth/calendar.events`
   (ver e editar eventos em todas as agendas), `openid` e `.../auth/userinfo.email`. Salve.
5. **Clientes → Criar cliente**: tipo **Aplicativo da Web**, nome `Fintria Admin`. Em
   **URIs de redirecionamento autorizados**, adicione exatamente
   `https://admin.fintria.com.br/api/google`. Para testar localmente, adicione também
   `http://127.0.0.1:4173/api/google`.
6. Copie o **ID do cliente** e a **Chave secreta do cliente** para a Vercel (`GOOGLE_CLIENT_ID` e
   `GOOGLE_CLIENT_SECRET`, Production) e refaça o deploy. A chave secreta não deve ir para
   nenhum outro lugar.
7. Cada pessoa abre **Agenda → Conectar Google Agenda** e autoriza.

Como funciona:
- O acesso que o Google devolve (token de renovação) é criptografado na Vercel com a mesma
  `VAULT_KEY` do cofre de senhas, e só então guardado no banco. Por isso a `VAULT_KEY` também é
  necessária para a conexão com o Google.
- Compromissos criados no sistema vão para o Google Agenda de cada pessoa que participa e está
  conectada; alterações e exclusões feitas no sistema são repassadas. Mudanças feitas direto no
  Google não voltam para o sistema.
- Os eventos do Google de cada pessoa aparecem na agenda dela, só para ela, e só para leitura.
- "Desconectar" revoga o acesso no Google. Também dá para revogar em
  [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- Sem as variáveis do Google, a Agenda funciona normalmente, mas sem a conexão. O administrador
  vê um aviso.

### n8n: avisos, resumo diário e caixa de recebimento (`N8N_SECRET`, `N8N_WEBHOOK_URL`, `INBOX_ADDRESS`) 🔐

O sistema manda avisos e mensagens por e-mail (tarefas, e-mails de clientes, propostas,
contratos e o código de assinatura) e recebe os e-mails dos clientes através do n8n. Os fluxos
estão prontos para importar na pasta [`n8n/`](../n8n); o passo a passo está em
[`docs/n8n.md`](n8n.md).

Resumo:
1. Gere a chave com `openssl rand -hex 32` e cadastre como `N8N_SECRET` na Vercel e na
   credencial **Crypto** do n8n.
2. Crie no n8n as credenciais Gmail (uma para a conta de envio e outra para a caixa que o fluxo 3 lê) e Google Drive.
3. Importe os 7 arquivos de `n8n/`, escolha as credenciais, ajuste o nó **Configuração** e publique.
4. Cadastre a Production URL do webhook do fluxo 1 como `N8N_WEBHOOK_URL`, cadastre
   `INBOX_ADDRESS` (ex.: `docs@fintria.com.br`) e refaça o deploy.

Sem essas variáveis, o resto do sistema funciona: os avisos esperam na fila por até 3 dias e a
tela de E-mails recebidos (Tarefas › Empresas) mostra que a caixa ainda não está configurada.

### Lembretes de tempo: avisos no navegador (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) 🔐

O sistema avisa no computador ou no celular quando o cronômetro está desligado no expediente,
ligado há muito tempo ou na hora de fechar o dia (Web Push, sem serviço pago). Quem decide e
envia é o próprio sistema; quem chama a cada 15 minutos é o fluxo `n8n/5-lembretes-de-tempo.json`.

1. Gere as chaves **na VPS** (usa um container temporário do Node, que some ao terminar; não
   precisa instalar nada nem ter o projeto lá):

   ```bash
   docker run --rm node:22-alpine node -e '
   const {generateKeyPairSync}=require("crypto");
   const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
   const p=publicKey.export({format:"jwk"}),k=privateKey.export({format:"jwk"});
   console.log("VAPID_PUBLIC_KEY="+Buffer.concat([Buffer.from([4]),Buffer.from(p.x,"base64url"),Buffer.from(p.y,"base64url")]).toString("base64url"));
   console.log("VAPID_PRIVATE_KEY="+k.d);'
   ```

   Ele mostra `VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`: cadastre as duas na Vercel, mais
   `VAPID_SUBJECT` com um e-mail de contato (`mailto:...`). Gere **uma vez só**: se trocar as
   chaves, todos precisam ativar os avisos de novo. (Quem tiver o projeto num computador com
   Node pode usar `npm run vapid`, que faz o mesmo.)
2. Refaça o deploy.
3. No n8n, importe `n8n/5-lembretes-de-tempo.json`, escolha as credenciais (Crypto e Gmail de
   envio), ajuste o nó **Configuração** e publique (passo a passo em [`docs/n8n.md`](n8n.md)).
4. Cada pessoa ativa os avisos em **Minha conta › Lembretes de tempo** (ou no convite do painel
   "Meu tempo"), em cada aparelho. No iPhone/iPad os avisos só funcionam com o Fintria
   instalado na Tela de Início (Compartilhar › Adicionar à Tela de Início, iOS 16.4 ou mais novo).

Sem as chaves VAPID, o resto funciona e a tela da conta avisa que os avisos não estão
configurados; o lembrete por e-mail continua funcionando pelo fluxo 5.

Toda a API é **uma só função** da Vercel (`api/index.js`): o plano Hobby aceita no máximo 12, e o
`vercel.json` reescreve cada `/api/<rota>` para ela. Rotas novas entram só em `server/routes.js`;
não crie outros arquivos em `api/`.

A função roda na região `arn1`, para ficar perto da VPS. Se a VPS
estiver em outro lugar, ajuste `regions` no `vercel.json`.

### Base de Conhecimento no Notion (`NOTION_TOKEN`) 🔐

Opcional: sem a chave, a busca da Central de Soluções fica desativada. O link "Ver procedimento" das tarefas
funciona com ou sem ela.

1. Em <https://www.notion.so/profile/integrations>, crie uma integração **interna** chamada
   "Fintria Admin", na área de trabalho da Fintria.
2. Em **Capacidades**, deixe marcado só **Ler conteúdo**. Desmarque inserir e atualizar
   conteúdo, comentários e informações de usuários.
3. Copie a **chave secreta da integração** (começa com `ntn_`) para a Vercel, na variável
   `NOTION_TOKEN` (Production), e refaça o deploy. Não cole a chave em chats nem no repositório.
4. No Notion, abra **🏛️ Fintria – Base de Conhecimento** (a oficial) → **⋯** → **Conexões** →
   adicione "Fintria Admin". A integração enxerga só essa página e o que está dentro dela.
5. Confira: no sistema, em **Central de Soluções › Base de Conhecimento**, busque por
   "pró-labore".

A busca é pelo título das páginas. Só aparecem páginas de conteúdo, não linhas de bancos de dados.
Para tirar o acesso, remova a conexão no Notion ou apague a chave na Vercel.

### Conta Azul: mensalidades da Fintria (`CONTAAZUL_CLIENT_ID` e `CONTAAZUL_CLIENT_SECRET`) 🔐

Opcional. Precisa da migração 049 e do cofre (`VAULT_KEY`). Só o administrador usa.

1. No Portal do Desenvolvedor do Conta Azul (<https://developers-portal.contaazul.com>), crie um
   aplicativo de **produção** com o endereço de redirecionamento exatamente
   `https://admin.fintria.com.br/api/contaazul`. O aplicativo de desenvolvimento (com
   `https://contaazul.com`) não serve para o sistema: ele só traz dados fictícios.
2. Copie o **client_id** e o **client_secret** do aplicativo de produção para a Vercel
   (`CONTAAZUL_CLIENT_ID` e `CONTAAZUL_CLIENT_SECRET`, Production) e refaça o deploy. Não cole o
   client_secret em chats nem no repositório.
3. No sistema: **Contratos › Conta Azul › Conectar ao Conta Azul** e entre com o usuário do
   Conta Azul da Fintria (o do ERP, não o do Portal do Desenvolvedor).
4. No Conta Azul, cadastre o serviço da mensalidade (ex.: "BPO Financeiro"), se ainda não
   existir. Depois, na mesma aba do sistema, escolha o serviço, a forma de pagamento e, se quiser,
   a conta bancária e a categoria, e salve.
5. Num contrato mensal assinado, use **Lançar no Conta Azul**: confira o resumo e confirme. O
   sistema procura o cliente pelo CNPJ/CPF (ou cadastra) e cria o contrato recorrente com a
   mensalidade em vigor, o dia de vencimento e a vigência do contrato.

As contas a receber são atualizadas a cada 3 horas, em dia útil, pelo fluxo 5 (Lembretes de tempo),
sem reimportar nada; e na hora pelo botão **Atualizar agora**. O acesso ao Conta Azul fica cifrado
no banco e é renovado sozinho; se for revogado, a aba mostra o erro e pede para conectar de novo.
Reajuste, cancelamento e baixa de pagamento continuam sendo feitos no próprio Conta Azul (a aba
avisa quando a mensalidade do sistema ficou diferente da lançada).

### Aplicativo de tempo para Windows (Fintria Tempo)

Não precisa de nada na VPS nem na Vercel além da migração 024. O instalador é gerado pelo GitHub
Actions quando uma tag `tempo-v*` é criada, e a assinatura de código e a atualização automática
são opcionais (segredos no GitHub). O passo a passo está em
[`aplicativo-tempo.md`](aplicativo-tempo.md).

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
| `008_agenda.sql` | Fase 6 — Agenda e Google Agenda | Compromissos gerais ou por empresa (com participantes e opção de particular), conexão de cada pessoa com o Google Agenda (acesso guardado cifrado) e controle do envio ao Google; libera o módulo Agenda (para não administradores, liberar em Usuários). **Variáveis novas na Vercel: `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`** (ver passo 6, "Google Agenda") |
| `009_n8n.sql` | Fase 7 — n8n: avisos e caixa de recebimento | Endereço de recebimento por empresa (`docs+chave@…`), comunicações recebidas por e-mail com anexos no Drive, remetentes bloqueados (por empresa ou para todas), fila de avisos (tarefa atribuída, reaberta, comunicação recebida), preferências de aviso de cada pessoa e dados do resumo diário. **Variáveis novas na Vercel: `N8N_SECRET`, `N8N_WEBHOOK_URL` e `INBOX_ADDRESS`** (ver passo 6, "n8n" e `docs/n8n.md`) |
| `010_propostas.sql` | Fase 8 — Propostas e Contratos | Propostas com diagnóstico, planos e preços congelados no envio, link para o cliente escolher o plano ou recusar; contratos com modelos, dados da contratada, link para assinar com código por e-mail (n8n), registro do aceite (nome, CPF, e-mail, IP, navegador, data/hora e hash do texto); assinatura cria ou ativa a empresa com a mensalidade. Página pública `cliente.html`. **Sem variáveis novas**: o código e os e-mails ao cliente usam `N8N_SECRET` e `N8N_WEBHOOK_URL` (ver `docs/n8n.md`, "Mensagens para o cliente") |
| `011_tempo_facil.sql` | Fase 9a — Tempo mais fácil | Lançamento rápido "Quanto levou?" ao concluir uma tarefa (termina agora, ligado à tarefa, sem sobrepor outros registros) e resumo de horas de hoje e da semana com a jornada de referência (carga mensal ÷ 25), da pessoa e, para gestores, da equipe. Só funções novas, sem tabelas. Sem variáveis novas na Vercel |
| `012_fechar_dia.sql` | Fase 9b — Fechar o dia | Dia da pessoa para a tela "Fechar o dia" (registros, compromissos da Agenda com empresa e tarefas concluídas, com o horário da conclusão) e lançamento de vários períodos de uma vez, tudo ou nada, sem sobrepor e com a tarefa ligada. Só funções novas, sem tabelas. Sem variáveis novas na Vercel |
| `013_lembretes.sql` | Fase 9c — Lembretes de tempo | Aparelhos inscritos para avisos no navegador (Web Push), preferências de lembrete de cada pessoa (expediente, sem cronômetro, cronômetro longo, fechar o dia no aparelho ou por e-mail) e registro dos lembretes enviados (não repete). **Variáveis novas na Vercel: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT`** (ver passo 6, "Lembretes de tempo") e **fluxo novo no n8n: `n8n/5-lembretes-de-tempo.json`** |
| `014_remetente_cliente.sql` | Caixa de recebimento pelo remetente | O fluxo 3 pode ler a caixa geral: a empresa sai do endereço `docs+chave@`, do e-mail de um contato ou do contador da ficha, ou do domínio de um contato; o resto (newsletters, e-mails da equipe, avisos do sistema) é ignorado. Só funções. **Aplicar antes de o deploy da Vercel chegar** (o sistema novo chama as funções novas) e reimportar `n8n/3-caixa-de-recebimento.json` |
| `015_tempo_servico.sql` | Tempo real por serviço | Catálogo de serviços das tabelas ativas para ligar tarefas padrão e rotinas a um serviço, e dados de tempo por empresa, tarefa e mês para o relatório Precificação › Tempo real e a sugestão "medido" no editor de tabelas. Só funções, sem tabelas. **Aplicar antes de o deploy da Vercel chegar** (as telas de Tarefas passam a pedir o catálogo). Sem variáveis novas na Vercel |
| `016_modelo_contrato_bpo.sql` | Modelo de contrato do BPO | Novo modelo "BPO Financeiro — Condições Gerais e Anexo de Serviço" (ver `docs/contrato-modelo.md`). Desativa o modelo da migração 010 só se ele nunca foi editado. Só dados, sem tabelas nem funções; pode ser aplicada a qualquer momento. Sem variáveis novas na Vercel |
| `017_modelo_contrato_projeto.sql` | Modelo de contrato de projeto | Novo modelo "Projeto (ex.: Precificação) — Condições Gerais e Anexo de Projeto" (ver `docs/contrato-modelo.md`). Usa os campos novos `{{projeto.valor}}` e `{{projeto.prazo}}`, que chegam com o deploy da Vercel. Só dados; aplicar depois do deploy. Sem variáveis novas na Vercel |
| `018_contratos_projeto_reajuste.sql` | Contratos: projeto e reajuste anual (Fase 10) | Tabela de reajustes (`contract_adjustments`) e funções da lista de reajustes e projetos terminando, do registro do reajuste e do aviso. A assinatura passa a tratar contrato de projeto: parcelas (e implantação) viram receita avulsa, sem mensalidade. Modelo "Reajuste anual (aditivo)" e parcelas no modelo de projeto (se nunca foi editado). **Aplicar antes de o deploy da Vercel chegar** (as telas novas chamam as funções novas). Reimportar `n8n/1-avisos-e-mensagens.json` (mensagem `cliente.reajuste`). Sem variáveis novas na Vercel |
| `019_registro_assinatura.sql` | Registro de assinatura dos contratos | Trilha de eventos só de inclusão (envio, link aberto, código enviado, código errado, aceite, cópia enviada), evidências do aceite congeladas com o próprio SHA-256 e cópia do contrato assinado enviada ao cliente. Corrige a assinatura de empresa já cadastrada com início anterior ao "cliente desde". **Aplicar antes de o deploy da Vercel chegar**. Reimportar `n8n/1-avisos-e-mensagens.json` (mensagem `cliente.contrato_assinado`). Sem variáveis novas na Vercel |
| `020_duas_etapas.sql` | Fase 11 — Verificação em duas etapas | Código do aplicativo autenticador no login, códigos de recuperação, exigência ligada pelo administrador em Usuários (vale para administradores e para quem tem o módulo Apoio) e redefinição por pessoa. **Aplicar antes de o deploy da Vercel chegar** (muda o login e as permissões). Precisa da `VAULT_KEY` na Vercel (já usada pelo cofre de senhas): o segredo de cada pessoa é guardado cifrado com ela. Sem variáveis novas |
| `021_revisao_planos.sql` | Fase 12 — Cliente acima do plano | Dados da aba Rentabilidade › Revisar planos (tempo por serviço de cada empresa para quem tem o módulo Rentabilidade). Só uma função nova; nenhuma tabela muda. Aplicar antes de o deploy da Vercel chegar (sem ela, só a aba nova dá erro). Sem variáveis novas |
| `022_implantacao.sql` | Fase 13 — Implantação automática ao assinar | Ao assinar um contrato, a empresa recebe as rotinas dos serviços do plano (tarefas padrão ligadas a um serviço) e o checklist com prazo; aba Tarefas › empresa › Implantação para escolher os responsáveis; troca de plano pergunta sobre as rotinas que saem; avisos `implantacao.pendente` e `checklist.atribuido`. Aplicar antes de o deploy da Vercel chegar. **Reimportar `n8n/1-avisos-e-mensagens.json`** (os dois avisos novos). Sem variáveis novas |
| `023_implantacao_projeto.sql` | Correção da Fase 13 | Contrato de projeto não prepara implantação (não é troca de plano: não marca rotinas do BPO como saindo nem refaz prazos do checklist). Só troca a função do gatilho. Aplicar logo depois da 022. Sem variáveis novas |
| `024_aparelhos.sql` | Fase 14a — Acesso do aplicativo de tempo | Chave por computador (o banco guarda só o SHA-256), sessões abertas pelo aplicativo, envio dos períodos registrados sem internet (só a parte livre entra, sem repetir) e lembretes de tempo entregues ao aplicativo. Rota nova `/api/device`; `/api/time` e `/api/tasks` também aceitam `Authorization: Bearer`. Computadores conectados em Minha conta; trocar a senha desconecta todos. Aplicar antes de o deploy da Vercel chegar. Sem variáveis novas |
| `025_aparelhos_duas_etapas.sql` | Correção da Fase 14a | Redefinir (Admin) ou desligar a verificação em duas etapas também desconecta os computadores com o aplicativo de tempo. Só um gatilho novo. Aplicar logo depois da 024. Sem variáveis novas |
| `026_senha_provisoria.sql` | Correção de segurança | Com a senha provisória, o banco só aceita ver a própria conta, trocar a senha e sair (antes só a tela bloqueava). Sem variáveis novas |
| `027_codigo_30min.sql` | Código do aceite vale 30 minutos | O código de confirmação para assinar o contrato passa a valer 30 minutos (antes, 10), contados do pedido do cliente. Só a função `pub_contract_code`. Pode ser aplicada a qualquer momento; reimportar `n8n/1-avisos-e-mensagens.json` (o texto do e-mail diz "30 minutos"). Sem variáveis novas na Vercel |
| `028_modelo_pessoa_fisica.sql` | Modelos para pessoa física | Dois modelos de contrato para cliente com CPF (consumidor): "BPO Financeiro — Pessoa física (consumidor)" e "Projeto — Pessoa física (consumidor)" (ver `docs/contrato-modelo.md`). Só dados. O sistema passa a escolher e exigir esses modelos para cliente pessoa física, então aplique junto com o deploy da Vercel. Sem variáveis novas |
| `029_modelos_revistos.sql` | Modelos de contrato revistos | Cláusulas por extenso ("CLÁUSULA PRIMEIRA"), atendimento, documentos e acessos, sistema de gestão e outros acréscimos nos 5 modelos (ver `docs/contrato-modelo.md`). Só atualiza os modelos nunca editados na tela; os editados geram um aviso (NOTICE) na aplicação. Só dados; pode ser aplicada a qualquer momento. Sem variáveis novas |
| `030_parcelas_por_etapa.sql` | Parcelas de projeto por etapa | Parcela de projeto pode vencer na assinatura, após a aceitação de uma etapa ou numa data. As de etapa viram receita avulsa quando a equipe marca a etapa como aceita. Nova tabela de parcelas lançadas (preenchida para os projetos já assinados), funções novas, nova versão da assinatura e da lista de reajustes, e cláusula 8.2 dos modelos de projeto (se nunca editados). **Aplicar antes de o deploy da Vercel chegar**. Reimportar `n8n/1-avisos-e-mensagens.json` (texto do aviso de contrato assinado). Sem variáveis novas |
| `031_crm.sql` | Fase 15 — CRM | Módulo CRM: leads, funil por etapas, atividades (com data, entram na Agenda e avisam o responsável), histórico, ligação lead → proposta (proposta enviada leva o lead para "Proposta enviada"; aceita, para "Ganho") e lead pelo formulário de contato. **Aplicar antes de o deploy da Vercel chegar**. Reimportar `n8n/1-avisos-e-mensagens.json` (avisos do CRM) e importar o fluxo novo `n8n/6-formulario-de-contato.json` (ver `docs/n8n.md`, "Formulário de contato"). Liberar o módulo CRM para quem faz o comercial em Usuários. Sem variáveis novas |
| `032_limite_formulario.sql` | Limite do formulário de contato | Contra envio em massa por robôs: o mesmo e-mail ou telefone cria no máximo 3 leads em 24 horas, e acima de 20 leads do formulário por hora o lead entra sem e-mail para a equipe. Só funções e um índice. Reimportar `n8n/6-formulario-de-contato.json` (campo armadilha `website`; ver `docs/n8n.md`). Sem variáveis novas |
| `033_aparelho_confiavel.sql` | Código da verificação a cada 7 dias | Com a verificação em duas etapas, o código é pedido no primeiro login de cada aparelho (navegador) e depois só a cada 7 dias nele. Ativar de novo ou redefinir a verificação volta a pedir em todos os aparelhos. Tabela e funções novas. **Aplicar antes de o deploy da Vercel chegar**. Sem variáveis novas |
| `034_esquecer_aparelhos.sql` | Aparelhos lembrados: escolha e esquecer | Na tela do código, a caixa "Não pedir o código neste aparelho por 7 dias" (desmarcar em computador compartilhado). Em Minha conta, quantos aparelhos estão lembrados e "Esquecer aparelhos". Trocar a senha (a própria ou a provisória do administrador) também esquece. Só funções e um gatilho. **Aplicar antes de o deploy da Vercel chegar**. Sem variáveis novas |
| `035_documentos_e_relatorio.sql` | Pedidos de documento ao cliente e relatório mensal ao cliente | Na tarefa, "Pedir documento ao cliente" (e-mail + texto para WhatsApp); lembretes automáticos pelo fluxo 5 (já chama `reminders` a cada 15 min); e-mail com anexo da empresa avisa a equipe (ver 036). Em Tarefas › Relatórios › "Relatório ao cliente". **Aplicar antes de o deploy da Vercel chegar** (a lista de tarefas passa a ler os pedidos). **Reimportar o fluxo 1** (modelos novos e campo `remetenteRotinas` no nó Configuração; remetente: ver 036). Fluxos 2 e 5 mudaram só no "responder para": reimportar é opcional. Sem variáveis novas |
| `036_ajustes_auditoria_f16.sql` | Ajustes da auditoria da Fase 16 | E-mail com anexo não fecha mais o pedido de documento: a tarefa mostra "Conferir anexo" e a equipe fecha com "Já recebi" (os lembretes continuam até lá). O link do relatório ao cliente é gravado antes de o e-mail sair. Remetente padrão da cobrança e do relatório: `Fintria BPO <bpo@fintria.com.br>` (campo `remetenteRotinas` do fluxo 1; cadastrar `bpo@` em "Enviar e-mail como"). **Aplicar depois da 035 e antes de o deploy da Vercel chegar**. **Reimportar o fluxo 1** (texto do aviso "Chegou anexo" e remetente novo). Sem variáveis novas |
| `037_capacidade.sql` | Capacidade da equipe (Fase 17) | Tabela de férias e ausências e funções `capacity_data`, `absence_save` e `absence_delete`. Tela em Rentabilidade › "Capacidade" (lê a carga mensal do perfil de equipe em Usuários). **Aplicar antes de o deploy da Vercel chegar** (a aba nova chama a função). Sem variáveis novas nem fluxos do n8n |
| `038_ficha_handoff.sql` | Ficha de handoff e pasta do cliente (Fase 19) | Ficha no topo de Tarefas › empresa › Implantação; ao enviar, contatos na empresa, check-in D+7 na Agenda, aviso à equipe e e-mail de boas-vindas. **Aplicar antes de o deploy da Vercel chegar**. **Reimportar os fluxos 1** (boas-vindas e aviso à equipe) **e 3** (anexos na subpasta) e **importar o fluxo 7** (`n8n/7-pasta-do-cliente.json`: credenciais Crypto e Google Drive, `pastaClientes` no nó Configuração). Desligar o fluxo antigo "Onboarding de novo cliente" (Google Formulários/Notion) para não criar a pasta duas vezes. Sem variáveis novas |
| `039_ajustes_handoff.sql` | Ajustes da ficha de handoff | Ficha sugere plano e valor só do contrato mensal, com a mensalidade em vigor (já reajustada); pasta do terceiro setor com prefixo `A`. Reimporte o fluxo 7 (agora roda de hora em hora, das 8h às 18h em dias úteis). |
| `040_notificacoes.sql` | Notificações no sistema | Sino ao lado do nome na barra lateral (e no topo, no celular), com contador vermelho das não lidas, e a tela Notificações para abrir e marcar como lida (sem exclusão). Recebe todo aviso que o sistema gera para a pessoa, mesmo com os avisos por e-mail desligados. Nada a configurar. |
| `041_perfis_de_acesso.sql` | Perfis de acesso | Usuários › Perfis de acesso: Comercial, Operação, Gerência e Sucesso do Cliente já criados (dá para editar, excluir e criar outros). No cadastro do usuário, escolha o perfil; alterar o perfil atualiza todos os usuários com ele. Usuários atuais ficam como Personalizado, com os mesmos módulos. |
| `042_modulos_e_perfis.sql` | Telas nos módulos certos para os perfis | Ficha de handoff passa a ser preenchida no contrato assinado (Contratos), por quem edita Contratos; a Implantação só consulta. Capacidade da equipe sai da Rentabilidade e vai para Tarefas › Tempo (gestores). Valores de fechamento (preços, mensalidades, parcelas, reajustes, valor do lead) só para quem edita Propostas/Contratos/CRM. Dados da contratada e modelos de contrato: só o administrador. Todos os usuários e perfis ganham Tarefas com edição. Quem só vê a Precificação vê só o resultado do Custo da hora (resumido no servidor). **Aplicar junto com o deploy da Vercel.** Nada a configurar. |
| `043_setores_das_tarefas.sql` | Setor das tarefas | Cada rotina e tarefa padrão tem um setor (um perfil de acesso, ou "Todos os setores"); quem não é administrador nem gestor vê só as do seu setor, as de todos os setores e as que estão com ele. As tarefas de hoje vão para o setor Operação. **Antes de aplicar, coloque cada pessoa no perfil certo em Usuários** (quem está como Personalizado não tem setor). Tarefas internas: cadastre a Fintria como empresa. |
| `044_setor_no_tempo.sql` | Setor no registro de tempo | Cronômetro, "Quanto levou?", "Fechar o dia" e o aplicativo sem internet só aceitam tarefas que a pessoa pode ver (do seu setor, de todos os setores ou com ela como responsável). No aplicativo sem internet, o tempo de uma tarefa de outro setor fica só na empresa. |
| `045_trilha_ajuda.sql` | Trilha da Central de Soluções | O progresso da trilha para iniciantes (Central de Soluções › Trilha) passa a ficar guardado na conta de cada pessoa, igual em qualquer aparelho. **Aplicar junto com o deploy da Vercel.** Nada a configurar. |
| `046_anexo_projeto_pessoa_fisica.sql` | Anexo do projeto pessoa física | O modelo "Projeto — Pessoa física (consumidor)" passa a usar o anexo de Precificação, no lugar do anexo de organização financeira pessoal. Só se o modelo nunca foi editado na tela (senão, aviso NOTICE). Só dados; pode ser aplicada a qualquer momento |
| `047_saude_do_sistema.sql` | Saúde do sistema | Administração › Saúde do sistema (só administrador): migrações que faltam aplicar na VPS, com os comandos prontos; fila de avisos parada; e quando cada fluxo do n8n rodou pela última vez, com alerta se parou no horário em que deveria rodar. Os fluxos passam a registrar cada execução sozinhos (não precisa reimportar). **Aplicar junto com o deploy da Vercel.** Nada a configurar. A partir daqui, toda migração nova também entra em `server/migracoes.js` (o teste confere). |
| `048_trilha_fintria.sql` | Trilha da Fintria | Central de Soluções › Trilha da Fintria (só administrador): cadastro do que todo funcionário deve fazer fora do sistema (manual, PLR, políticas), por perfil de acesso e com perguntas opcionais para o quiz. Os itens entram na trilha, no quiz e no certificado. **Aplicar junto com o deploy da Vercel.** Depois, cadastre os itens na tela (a lista começa vazia). |
| `049_conta_azul.sql` | Mensalidades no Conta Azul | Contratos › Conta Azul (só administrador): conectar a conta do Conta Azul da Fintria, escolher serviço e forma de pagamento, lançar a mensalidade de cada contrato mensal assinado ("Lançar no Conta Azul", com conferência antes) e ver quem está em dia ou atrasado. **Aplicar junto com o deploy da Vercel.** Configuração na seção "Conta Azul" acima. |
| `050_conta_azul_reserva.sql` | Conta Azul sem lançamento duplicado | O lançamento é reservado antes de chamar o Conta Azul: um segundo clique (outra aba ou outro administrador) não cria um contrato em dobro. Se um lançamento for interrompido, o contrato mostra "não terminou" para conferir no Conta Azul e liberar. A atualização que falha espera 3 horas para tentar de novo. **Aplicar depois da 049, junto com o deploy da Vercel.** |
| `051_setor_checklist_e_alertas.sql` | Setor no checklist e alertas no sino | Itens do checklist de implantação ganham setor (o item copiado do checklist padrão herda o setor de lá; quem não vê todos os setores vê os do seu, os de todos e os que estão com ele). Pedidos de documento seguem o setor da tarefa. Fluxo do n8n parado ou fila de avisos travada viram aviso no sino dos administradores, uma vez por problema, e outro quando volta ao normal. **Aplicar junto com o deploy da Vercel.** |
| `052_ajustes_alertas_checklist.sql` | Ajustes da 051 | O aviso "Normalizado" só sai quando dá para conferir o fluxo (fora do horário dele o alerta fica aberto, sem avisar à noite e reabrir de manhã). Quem é responsável por um item do checklist de outro setor salva o item mantendo o setor dele. **Aplicar junto com o deploy da Vercel.** |

**Remetente do pedido de documento (sem migração):** o pedido de documento e os lembretes saem de `Fintria Documentos <docs@fintria.com.br>` (campo novo `remetenteDocumentos` no nó Configuração); o relatório mensal ao cliente continua em `bpo@` (`remetenteRotinas`). **Reimportar o fluxo 1** e cadastrar `docs@` em "Enviar e-mail como" na conta do SMTP.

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
