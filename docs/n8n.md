# Integração com o n8n

O n8n faz estes trabalhos para o Fintria Admin, e os fluxos já estão prontos para importar na
pasta [`n8n/`](../n8n):

| Arquivo | O que faz |
|---|---|
| `1-avisos-e-mensagens.json` | recebe do sistema os avisos da equipe (tarefa atribuída ou reaberta, e-mail de cliente, proposta aceita ou recusada, contrato assinado, implantação pendente, item do checklist de implantação atribuído, atividade do CRM, lead novo pelo formulário) e as mensagens para o cliente (link da proposta, link do contrato, código para assinar, cópia do contrato assinado, aditivo de reajuste) e manda os e-mails |
| `2-resumo-diario.json` | nos dias úteis, às 7h30, pede ao sistema o resumo de cada pessoa (atrasadas, tarefas do dia, checklist vencido, e-mails pendentes) e manda o e-mail |
| `3-caixa-de-recebimento.json` | lê os e-mails da caixa escolhida (pode ser a caixa geral, que recebe cópia das outras), identifica a empresa pelo endereço `docs+<chave>@` ou pelo **remetente**, salva os anexos na pasta da empresa no Google Drive e registra o e-mail como **comunicação pendente**; o que não é de cliente é ignorado |
| `4-reenviar-avisos.json` | opcional: a cada 15 minutos manda os avisos que ficaram na fila (por exemplo, depois de o n8n ficar fora do ar) |
| `5-lembretes-de-tempo.json` | nos dias úteis, a cada 15 minutos das 7h às 21h45, pede ao sistema os lembretes de tempo: o sistema envia na hora os avisos no navegador (Web Push) e devolve os e-mails de "fechar o dia" de quem pediu por e-mail, que o fluxo manda por e-mail |
| `6-formulario-de-contato.json` | recebe o formulário de contato do site (webhook) e cria o **lead** no CRM, na etapa "Novo"; avisa os administradores e quem edita o CRM |
| `7-pasta-do-cliente.json` | de hora em hora (8h às 18h, dias úteis) pede ao sistema as empresas com **ficha de handoff enviada** e sem pasta no Drive, cria a pasta do cliente (ex.: `C - Padaria Ltda`) dentro de `pastaClientes` com as subpastas de `subpastas` e grava o link na empresa; os anexos que chegam por e-mail vão para a subpasta `subpastaRecebidos` |

Tudo o que passa entre o n8n e o sistema é **assinado** com a chave `N8N_SECRET`. Sem assinatura
válida, os dois lados recusam a mensagem. Os arquivos **não têm chaves nem senhas**: elas ficam
nas credenciais do n8n.

Os fluxos foram testados no **n8n 2.50** (importados e executados contra o sistema; como o
ambiente de teste não tem conta Google, os nós do Gmail e do Drive do fluxo 3 foram trocados por
equivalentes locais com os mesmos campos; o envio usa um servidor SMTP de teste). Em versões 1.x antigas o nó Crypto não tem credencial: atualize o n8n antes.

Os e-mails saem pelo nó **Send Email (SMTP)**, em **HTML**, com o **remetente certo para cada
assunto** (tabela "Remetentes" no passo 2). O visual segue a marca: faixa no azul primário `#081E3F` com a logo branca,
botões no azul secundário `#215DC1` e fundo claro. A logo é a imagem
`assets/img/fintria-logo-email.png` do próprio sistema (`<sistema>/assets/img/fintria-logo-email.png`),
porque o Gmail não mostra SVG; se a imagem for bloqueada pelo leitor, aparece o texto "Fintria".

## 1. Variáveis na Vercel 🔐

| Variável | Valor |
|---|---|
| `N8N_SECRET` | gere com `openssl rand -hex 32`. A mesma chave vai para a credencial do n8n (passo 2) |
| `N8N_WEBHOOK_URL` | endereço de produção do webhook do fluxo 1 (passo 3), ex.: `https://n8n.fintria.com.br/webhook/fintria-avisos` |
| `INBOX_ADDRESS` | endereço base da caixa de recebimento, ex.: `docs@fintria.com.br` |

Refaça o deploy depois de cadastrar. Sem essas variáveis o sistema funciona normalmente:
os avisos ficam na fila por até 3 dias e a tela de E-mails recebidos (Tarefas › Empresas) mostra que a caixa ainda não
está configurada.

**Endereço de cada empresa**: cada empresa recebe uma chave criada a partir do nome
(ex.: `padaria-pao-quente`), e o endereço fica `docs+padaria-pao-quente@fintria.com.br`. Ele
aparece em Tarefas › Empresas › (empresa) › E-mails, onde gestores podem trocar a chave.
O Gmail/Google Workspace entrega `docs+qualquer-coisa@` na caixa `docs@` sem configuração extra.

## 2. Credenciais no n8n 🔐

Em **Credentials › Add credential**, crie:

| Credencial (tipo no n8n) | Nome sugerido | O que preencher | Usada em |
|---|---|---|---|
| **Crypto** | `Fintria (N8N_SECRET)` | *HMAC Secret*: a mesma chave do `N8N_SECRET` | todos os fluxos |
| **SMTP** | `SMTP de envio` | *Host* `smtp.gmail.com`, *Port* `465`, *SSL/TLS* ligado, *User*: a conta Google que envia, *Password*: uma **senha de app** dessa conta (não a senha normal) | fluxos 1, 2 e 5 (Send Email) |
| **Gmail OAuth2** | `Gmail caixa` | entrar com a conta da caixa que o fluxo 3 vai ler (a `docs@` ou a caixa geral que recebe cópia das outras) | fluxo 3 (ler) |
| **Google Drive OAuth2** | `Drive Fintria` | entrar com uma conta que pode gravar nas pastas das empresas | fluxo 3 (anexos) |

### Remetentes

Cada assunto sai de um endereço, definido no nó **Configuração** dos fluxos 1, 2 e 5 (formato
`Nome <endereço>`; dá para trocar sem mexer no resto do fluxo):

| Campo | Padrão | Usado em |
|---|---|---|
| `remetenteEquipe` | `Fintria Admin <admin@fintria.com.br>` | avisos à equipe, resumo diário e lembretes de tempo (tudo do sistema interno) |
| `remetenteSistema` | `Fintria <no-reply@fintria.com.br>` | código para assinar o contrato (vai ao cliente e não espera resposta) |
| `remetenteComercial` | `Fintria Comercial <comercial@fintria.com.br>` | link da proposta |
| `remetenteContratos` | `Fintria Comercial <comercial@fintria.com.br>` | contrato para assinar e cópia do contrato assinado (troque por `legal@` se criar esse endereço) |
| `remetenteFinanceiro` | `Fintria Financeiro <financeiro@fintria.com.br>` | aditivo de reajuste |
| `remetenteRotinas` | `Fintria BPO <bpo@fintria.com.br>` | relatório mensal ao cliente (demais assuntos da operação) |
| `remetenteDocumentos` | `Fintria Documentos <docs@fintria.com.br>` | pedido de documento ao cliente e lembretes (a resposta vai para `docs+chave@`) |

As respostas do cliente vão para o próprio remetente (ou para `responderPara`, se preenchido).
No pedido de documento, a resposta vai para a caixa de recebimento da empresa
(`docs+chave@…`): quando o cliente responde com anexo, a equipe é avisada para conferir e marcar
"Já recebi" (o anexo pode não ser o documento, por exemplo o logotipo da assinatura).

**Para o Gmail aceitar esses remetentes:**

1. Escolha a conta que envia (de preferência uma conta do sistema, não a pessoal). Ative a
   verificação em duas etapas nela e crie uma **senha de app** em
   *Conta do Google › Segurança › Senhas de app* (no Workspace, o administrador precisa permitir).
2. Nessa conta, em **Gmail › Configurações › Contas › Enviar e-mail como**, adicione cada
   endereço da tabela (`admin@`, `no-reply@`, `comercial@`, `financeiro@`, `bpo@`, `docs@`…). Se o endereço for alias da
   própria conta, a confirmação é imediata; se for de outra caixa ou grupo, chega um e-mail de
   confirmação nele. **Grupo que não aceita e-mail de fora:** a confirmação vem de um endereço
   do Google (externo) e é recusada. Libere "Externo" em *Quem pode postar* só até confirmar, com
   você como participante recebendo cada e-mail, e depois desfaça.
3. Se um endereço **não** estiver em "Enviar e-mail como", o Gmail troca o remetente pela própria
   conta, sem erro: confira o primeiro e-mail de cada assunto.

Alternativa sem senha de app: o **SMTP relay** do Google Workspace (*Admin › Apps › Google
Workspace › Gmail › Roteamento › Serviço de redirecionamento SMTP*), que aceita qualquer
remetente do domínio. Na credencial SMTP, use *Host* `smtp-relay.gmail.com`, porta 465 e o
usuário e a senha de app de uma conta do domínio (ou autorização pelo IP da VPS).

**Como o fluxo 3 identifica a empresa** (nessa ordem):

1. pelo endereço `docs+<chave>@` (o cliente mandou para o endereço da empresa);
2. pelo **remetente**: e-mail de um contato ou do contador cadastrado na ficha da empresa
   (Empresas › ficha › Contatos e Contador);
3. pelo **domínio** de um contato (ex.: contato `ana@padaria.com.br` faz qualquer
   `@padaria.com.br` cair na Padaria). Domínios de e-mail gratuito (Gmail, Hotmail, Outlook,
   Yahoo, UOL, BOL, iCloud…) e o domínio da própria equipe não contam: neles, só o endereço exato.

Remetente que é de mais de uma empresa (ex.: o mesmo contador) entra **sem empresa**, para um
gestor escolher. E-mail enviado para o `INBOX_ADDRESS` sem chave e de remetente desconhecido
também entra sem empresa. **Todo o resto é ignorado** e não gera aviso: newsletters, e-mails
pessoais, e-mails da própria equipe (salvo quando encaminhados para `docs+<chave>@`) e os avisos
do próprio sistema. O gatilho do Gmail ainda pula o que a própria conta enviou (`-from:me`).

Por isso o fluxo 3 pode ler a caixa geral da Fintria: o que importa é manter os **e-mails dos
contatos** de cada cliente na ficha da empresa. Ele não marca nada como lido (a não ser que
`marcarComoLido` seja `sim`) e lê também os e-mails que você já abriu.

Use uma conta de envio diferente da `docs@`: assim as respostas dos clientes aos avisos não
voltam para a caixa de recebimento (ou preencha `responderPara` com outro endereço).

## 3. Importar e ligar

Para cada arquivo da pasta `n8n/`:

1. **Workflows › Create › Import from File** (ou, num fluxo vazio, menu **⋯ › Import from File**)
   e escolha o arquivo.
2. Os nós com aviso vermelho pedem credencial: abra cada um e escolha a do passo 2 (a nota no
   próprio nó diz qual).
3. Abra o nó **Configuração** e ajuste:
   - `sistema`: endereço do Fintria Admin (padrão `https://admin.fintria.com.br`);
   - `remetenteEquipe`, `remetenteSistema`, `remetenteComercial`, `remetenteContratos`, `remetenteFinanceiro` e `remetenteRotinas`
     (fluxos 1, 2 e 5): remetente de cada assunto (ver "Remetentes" acima);
   - `responderPara` (fluxos 1, 2 e 5): opcional, endereço que recebe as respostas (ex.:
     `contato@fintria.com.br`). Vazio = as respostas vão para a própria conta de envio;
   - `pastaRecebidos` (só no fluxo 3): ID da pasta do Drive para anexos de e-mails **sem
     empresa** ou de empresas sem pasta cadastrada. O ID é o final do endereço da pasta:
     `https://drive.google.com/drive/folders/`**`ESTE-TRECHO`**. Vazio = raiz do Drive;
   - `pastaClientes` (só no fluxo 7): ID da pasta do Drive onde nascem as pastas dos clientes
     (ex.: a pasta "NAS"). Vazio = raiz do Drive. `subpastas`: nomes separados por `;`;
     `subpastaRecebidos`: qual delas recebe os anexos dos e-mails (padrão `10 - Recebidos por e-mail`);
   - `marcarComoLido` (só no fluxo 3): `sim` marca como lido no Gmail os e-mails registrados.
     Padrão `não` (bom para uma caixa que alguém também lê); os ignorados nunca são marcados.
4. Salve e clique em **Publish** (ou ative o fluxo, conforme a versão).

Depois de publicar o fluxo 1, abra o nó **Sistema chama**, copie a **Production URL** e
cadastre em `N8N_WEBHOOK_URL` na Vercel (refaça o deploy).

Para os anexos irem para a pasta certa: empresas com a ficha de handoff enviada ganham a pasta
pelo fluxo 7 (anexos na subpasta "10 - Recebidos por e-mail"); nas demais, preencha o **link da pasta no Drive** na ficha de cada
empresa (Empresas › ficha › aba "Faturamento e links" › "Pasta no Google Drive"). O horário do resumo fica no primeiro nó do fluxo 2
(`30 7 * * 1-5` = 7h30 de segunda a sexta, horário de Brasília).

## 4. Testar

- **Fluxo 1**: no sistema, passe uma tarefa para outra pessoa, ou numa proposta enviada clique
  **Enviar por e-mail**. O e-mail chega em segundos. Em **Executions** do n8n só aparecem as
  execuções com erro: as que deram certo não são guardadas, porque passam por ali os códigos de
  assinatura.
- **Fluxo 2**: abra o fluxo e clique **Execute workflow**: o resumo sai na hora para quem tem
  algo pendente.
- **Fluxo 3**: de um e-mail cadastrado como contato de uma empresa, mande um e-mail com anexo para
  a caixa lida (ou para `docs+<chave>@fintria.com.br`). Em até 1 minuto ele aparece em
  Tarefas › Empresas › E-mails recebidos, com o anexo salvo na pasta da empresa. Uma newsletter na mesma caixa
  não aparece.
- **Fluxo 5**: abra o fluxo e clique **Execute workflow**. A resposta do nó "Lembretes: enviar"
  mostra quantos lembretes saíram (`reminders`, `pushed`) e se os avisos no navegador estão
  configurados (`pushReady`). Para ver um aviso chegar, use **Minha conta › Lembretes de tempo ›
  Enviar aviso de teste**.
- Assinatura recusada (401) = a chave da credencial Crypto é diferente do `N8N_SECRET`, ou o
  relógio do servidor do n8n está errado.

Para mudar o texto de um e-mail, edite o nó **Montar e-mail** (fluxo 1) ou **Montar e-mails**
(fluxo 2): cada tipo de mensagem é um bloco `case` com o título e os parágrafos. Quem mantém o
sistema pode mudar em `scripts/n8n-fluxos.js` e gerar os arquivos de novo
(`node scripts/n8n-fluxos.js`).

## 5. Referência técnica

### Assinatura

Cabeçalho `X-Fintria-Signature: t=<segundos desde 1970>,v1=<assinatura>`, em que a assinatura é
**HMAC-SHA256 em hexadecimal** de `<t>.<corpo JSON exato>` com a chave. Vale por 5 minutos.
As chamadas do n8n ao sistema são `POST <sistema>/api/n8n` com um JSON que tem `action`
(`{"action":"ping"}` responde `{"ok":true, ...}`); nos fluxos, cada chamada é o trio de nós
*montar → assinar → enviar*.

### Avisos e mensagens (sistema → n8n)

O corpo de cada aviso:

```json
{
  "id": 123,
  "type": "tarefa.atribuida",
  "createdAt": "2026-12-11T12:00:00Z",
  "recipient": { "id": "…", "name": "Ana Souza", "email": "ana@…" },
  "data": { "companyId": "…", "company": "Padaria Pão Quente", "task": "Agendar pagamentos", "priority": "alta", "oneOff": false, "date": "2026-12-12", "by": "Wellington" },
  "link": "https://admin.fintria.com.br/#/m/tarefas/empresa/…"
}
```

| `type` | Quando | `data` |
|---|---|---|
| `tarefa.atribuida` | alguém passa uma tarefa (rotina ou avulsa) para a pessoa | `company`, `task`, `priority`, `oneOff`, `date`, `by` |
| `tarefa.reaberta` | uma tarefa concluída é reaberta (vai para o responsável da tarefa ou da empresa) | `company`, `task`, `date`, `reason`, `by` |
| `comunicacao.recebida` | chegou e-mail no endereço da empresa (vai para o responsável principal; sem empresa, para os administradores) | `company`, `from`, `fromName`, `subject`, `receivedAt`, `attachments` (quantidade) |
| `proposta.aceita` | o cliente escolheu um plano no link da proposta (vai para quem criou a proposta) | `proposalId`, `number`, `client`, `plan`, `price`, `name` (quem aceitou) |
| `proposta.recusada` | o cliente recusou a proposta | `proposalId`, `number`, `client`, `name`, `reason` |
| `contrato.assinado` | o cliente assinou o contrato (vai para quem criou o contrato) | `contractId`, `number`, `companyId`, `company`, `monthly` (mensalidade ou valor do projeto), `startDate`, `billing` (`mensal` ou `projeto`), `endDate` (fim do prazo, se houver), `name`, `newCompany` (empresa criada agora) |
| `implantacao.pendente` | contrato assinado (ou implantação preparada à mão) com rotinas e checklist esperando responsáveis; vai para o responsável principal da empresa e quem criou o contrato | `companyId`, `company`, `plan`, `startDate`, `added` (rotinas novas), `leaving` (rotinas de serviços que saíram do plano), `change` (troca de plano), `contractNumber` |
| `checklist.atribuido` | um item do checklist de implantação foi passado para a pessoa | `companyId`, `company`, `item`, `description`, `due` (prazo), `by` |
| `crm.atividade` | uma atividade de lead com data foi passada para a pessoa (já está na Agenda dela) | `leadId`, `lead`, `kind`, `description`, `due`, `by` |
| `crm.lead` | chegou um lead pelo formulário de contato (vai para os administradores e quem edita o CRM) | `leadId`, `lead`, `contactName`, `email`, `phone`, `notes` (mensagem) |
| `documento.recebido` | chegou e-mail com anexo da empresa que tem pedido de documento em aberto: conferir e marcar "Já recebi" (vai para quem pediu e o responsável da tarefa; o pedido não fecha sozinho) | `companyId`, `company`, `item`, `task`, `date`, `from`, `subject`, `attachments`, `receivedAt` |
| `documento.sem_resposta` | saiu o último lembrete (4º) e o documento não chegou | `companyId`, `company`, `item`, `task`, `date`, `requestedAt`, `reminders` |
| `relatorio.mensal` | primeiro dia útil do mês (até o dia 7): relatórios do mês anterior a revisar (vai para o responsável principal de cada empresa ativa sem relatório enviado, uma vez por mês) | `month` (AAAA-MM), `companies` (nomes), `count` |

Itens de checklist vencidos entram no resumo diário (não geram aviso na hora).

O sistema tenta de novo quando o n8n não responde 2xx (até 8 vezes, com intervalos crescentes).
Avisos com mais de 3 dias são descartados. Quem desligou "Avisos na hora" em Minha conta não
recebe. Ninguém recebe aviso do que ele mesmo fez. Use o `id` para não mandar o mesmo e-mail
duas vezes, se quiser.

### Mensagens para o cliente (Propostas e Contratos)

Chegam no **mesmo webhook**, com a mesma assinatura, mas vão para o **cliente** e não passam
pela fila: o sistema espera a resposta do n8n e, se não vier 2xx, mostra o erro na hora (sem
novas tentativas). Por isso o fluxo responde **depois** de mandar o e-mail; nos avisos da
equipe, responde antes (o sistema espera só 5 segundos e tentaria de novo, duplicando o e-mail).

| `type` | Quando | `data` | `link` |
|---|---|---|---|
| `cliente.codigo` | o cliente pede o código para assinar o contrato | `code` (6 números), `number`, `client`, `contractor` (razão social da Fintria), `validMinutes` (30) | — |
| `cliente.proposta` | a equipe clica "Enviar por e-mail" na proposta | `number`, `client`, `validUntil`, `from` (quem fez a proposta) | link da proposta |
| `cliente.contrato` | a equipe clica "Enviar por e-mail" no contrato | `number`, `client`, `contractor`, `from` | link para assinar |
| `cliente.contrato_assinado` | logo após o cliente assinar (ou "Reenviar cópia ao cliente" no contrato) | `number`, `client`, `contractor`, `signedAt`, `name`, `cpf` (mascarado), `email`, `ip`, `hash` (do texto), `evidenceHash` (do registro), `text` (contrato) | página do contrato com o registro |
| `cliente.documento` | a equipe pede um documento na tarefa ("Pedir documento ao cliente") e, depois, a cada 2 dias úteis (a partir das 9h, até 4 lembretes) até a equipe marcar "Já recebi" ou cancelar | `company`, `item`, `message`, `task`, `reminder` (0 = pedido; 1 a 4 = lembrete), `requestedAt`, `inbox` (caixa da empresa, vai no "responder para"), `from` (quem pediu) | — |
| `cliente.relatorio` | o responsável clica "Enviar ao cliente" no relatório do mês | `company`, `month` (AAAA-MM), `from` (responsável principal), `done`, `total`, `pending` (documentos aguardando) | página do relatório (com "Baixar PDF") |
| `cliente.reajuste` | a equipe registra o reajuste anual com "Enviar o aditivo por e-mail" (ou reenvia pelo contrato) | `number`, `client`, `contractor`, `dueOn` (data-base), `startsOn` (mês do novo valor), `index` (IPCA em %), `previous`, `amount` (nova mensalidade), `text` (aditivo), `hash` | — |

O código é a prova de identidade do aceite: o fluxo não guarda as execuções que deram certo
(*Save successful executions* = não). Não copie o código para planilhas ou outros sistemas.

### Resumo diário (`digest`)

Cada pessoa vem com:

```json
{
  "id": "…", "name": "Ana Souza", "email": "ana@…",
  "overdue":  [{ "company": "Padaria Pão Quente", "task": "Agendar pagamentos", "date": "2026-12-09", "priority": "alta" }],
  "today":    [{ "company": "…", "task": "…", "date": "2026-12-11", "priority": "media" }],
  "checklist":[{ "company": "…", "item": "Certificado digital", "due": "2026-12-08" }],
  "communications": [{ "company": "…", "count": 2 }],
  "totals": { "overdue": 1, "today": 1, "checklist": 1, "communications": 2 }
}
```

A resposta também traz `date` e `link` (tela de Tarefas). Só vêm pessoas com algo a fazer e que
não desligaram o "Resumo diário" (para incluir todas, mande `"includeEmpty": true`). Para
testar outro dia: `"date": "2026-12-15"`.

### Caixa de recebimento (`lookup` e `communication`)

- `{"action":"lookup", "to": [...destinatários], "from": "..."}` →
  `{ "found": true, "companyId": "…", "company": "…", "driveUrl": "…", "blocked": false, "key": "…" }`.
  Também vêm `how` (`endereco`, `remetente`, `dominio` ou `caixa`) e `ambiguous` (remetente de
  mais de uma empresa). A empresa sai da chave em `docs+chave@` (o fluxo olha Para, Cc e o
  cabeçalho Delivered-To) ou do remetente. E-mail que não é de cliente nem foi para o
  `INBOX_ADDRESS` volta `"blocked": true` com `ignored` dizendo o motivo, e o fluxo passa reto.
- `{"action":"communication", to, from, fromName, subject, text, receivedAt, messageId,
  attachments: [{ name, url, size, mimeType }]}` → `status`: `registrada`, `repetida` (o mesmo
  `messageId` já tinha entrado; reprocessar não duplica), `bloqueada` ou `ignorada` (não é de
  cliente nem foi enviado para a caixa).

E-mails sem empresa identificada (remetente de várias empresas, ou enviados à caixa sem chave)
entram **sem empresa**: aparecem em Tarefas ›
Empresas › E-mails recebidos para um gestor definir a empresa. Os anexos precisam ser links `https` (do Drive);
textos muito longos são cortados; até 50 anexos.

### Lembretes de tempo (`reminders`)

O fluxo 5 chama `{ "action": "reminders" }` a cada 15 minutos. O sistema confere se é dia útil
(fins de semana e feriados da configuração de Tarefas), escolhe quem deve receber cada lembrete
e registra o envio para não repetir:

| Lembrete | Quando | Quantas vezes |
|---|---|---|
| Sem cronômetro | no expediente da pessoa, se ela entrou no sistema hoje e nada está sendo contado há X minutos (padrão 30) | até 2 por dia, com 90 min de intervalo |
| Cronômetro longo | cronômetro ligado sem pausa há mais de N horas (padrão 3) | 1 por cronômetro |
| Fechar o dia | até 2 h depois do fim do expediente, com menos de 90% da jornada registrada | 1 por dia |

Os avisos no navegador saem direto do sistema (Web Push, chaves `VAPID_*` na Vercel). A resposta
traz `emails`: `[{ to, name, date, registered, daily, link }]` (segundos), um por pessoa que ligou
"Fechar o dia (por e-mail)" em Minha conta; o nó **Montar e-mails** transforma em mensagem.

### Formulário de contato (`lead`)

O fluxo 6 recebe um POST no webhook `fintria-contato` com estes campos (JSON ou formulário):
`empresa`, `nome`, `email`, `telefone`, `segmento`, `mensagem`. Ele chama o sistema com
`{ "action": "lead", "lead": { name, contactName, email, phone, segment, notes } }`, e o
sistema cria o lead com origem "Formulário de contato". O mesmo e-mail repetido em menos de
1 hora não cria outro lead (responde `duplicate: true`).

Proteção contra robôs (o webhook é público):
- **Campo armadilha:** ponha no formulário do site um campo `website` escondido (por CSS, não
  com `type="hidden"`), por exemplo
  `<input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">`.
  Pessoas não veem e deixam vazio; robô costuma preencher. Preenchido, o envio é ignorado.
- **Limites no sistema:** o mesmo e-mail ou telefone cria no máximo 3 leads em 24 horas; acima de
  20 leads do formulário na última hora, o lead entra no funil **sem e-mail para a equipe** (o
  histórico do lead diz isso).
- Se ainda chegar spam, ligue no nó a autenticação por cabeçalho (Header Auth) ou ponha um captcha.

Para ligar: importe e publique o fluxo 6 e aponte o formulário do site para a **Production
URL** do nó **Formulário recebido**.

### Outras chamadas

- `{"action":"flush"}`: envia agora os avisos que ficaram na fila (por exemplo, depois de o n8n
  ficar fora do ar). Pode rodar num Schedule a cada 15 minutos, se quiser garantia extra; o
  sistema já reenvia a cada gravação e no resumo diário.
- `{"action":"lookup", "key": "padaria"}`: procura pela chave em vez do endereço.
