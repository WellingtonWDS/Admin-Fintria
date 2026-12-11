# Integração com o n8n (Fase 7)

O n8n faz três trabalhos para o Fintria Admin:

1. **Avisos**: recebe do sistema os avisos de tarefa atribuída, tarefa reaberta e comunicação
   recebida, e manda o e-mail para a pessoa.
2. **Resumo diário**: todo dia pela manhã, pede ao sistema o resumo de cada pessoa (atrasadas,
   tarefas do dia, itens de checklist vencidos e comunicações pendentes) e manda o e-mail.
3. **Caixa de recebimento**: lê os e-mails que chegam em `docs+<chave>@fintria.com.br`, salva os
   anexos no Google Drive e registra o e-mail como **comunicação pendente** da empresa.

Tudo o que passa entre os dois é **assinado** com a chave `N8N_SECRET`. Sem assinatura válida,
o sistema recusa a chamada.

## 1. Variáveis na Vercel 🔐

| Variável | Valor |
|---|---|
| `N8N_SECRET` | gere com `openssl rand -hex 32`. A mesma chave vai para o n8n (passo 2) |
| `N8N_WEBHOOK_URL` | endereço do webhook do fluxo "Avisos" no n8n (https), ex.: `https://n8n.fintria.com.br/webhook/fintria-avisos` |
| `INBOX_ADDRESS` | endereço base da caixa de recebimento, ex.: `docs@fintria.com.br` |

Refaça o deploy depois de cadastrar. Sem essas variáveis o sistema funciona normalmente:
os avisos ficam na fila por até 3 dias e a tela de Comunicações mostra que a caixa ainda não
está configurada.

**Endereço de cada empresa**: cada empresa recebe uma chave criada a partir do nome
(ex.: `padaria-pao-quente`), e o endereço fica `docs+padaria-pao-quente@fintria.com.br`. Ele
aparece em Tarefas › ambiente da empresa › Comunicações, onde gestores podem trocar a chave.
O Gmail/Google Workspace entrega `docs+qualquer-coisa@` na caixa `docs@` sem configuração extra.

## 2. A chave no n8n

Guarde a mesma `N8N_SECRET` no n8n. Duas opções:

- **Variável de ambiente do n8n** (recomendado): no contêiner do n8n, defina
  `FINTRIA_SECRET=<a chave>` e `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, reinicie e use
  `{{ $env.FINTRIA_SECRET }}` nos nós abaixo.
- Ou cole a chave direto no campo *Secret* dos nós **Crypto**. Ela fica gravada no fluxo: não
  exporte nem compartilhe esse fluxo.

## 3. Como assinar e conferir

Cabeçalho: `X-Fintria-Signature: t=<segundos desde 1970>,v1=<assinatura>`, em que a assinatura é
**HMAC-SHA256 em hexadecimal** de `<t>.<corpo JSON exato>` com a chave. Vale por 5 minutos.

### Chamar o sistema (n8n → sistema)

Todas as chamadas são `POST https://admin.fintria.com.br/api/n8n` com um JSON que tem `action`.
Monte assim (um bloco de 3 nós, reaproveitado nos fluxos):

1. **Edit Fields (Set)**, dois campos texto:
   - `t` = `{{ Math.floor(Date.now() / 1000) }}`
   - `body` = `{{ JSON.stringify({ action: "ping" }) }}` (troque pelo JSON de cada chamada)
2. **Crypto**: *Action* **Hmac**, *Type* **SHA256**, *Encoding* **hex**,
   *Value* `{{ $json.t }}.{{ $json.body }}`, *Secret* a chave, *Property Name* `sig`.
3. **HTTP Request**: *Method* POST, URL `https://admin.fintria.com.br/api/n8n`;
   *Send Headers*: `X-Fintria-Signature` = `t={{ $json.t }},v1={{ $json.sig }}`;
   *Send Body*: *Body Content Type* **Raw**, *Content Type* `application/json`,
   *Body* `{{ $json.body }}`.

Teste com `{"action":"ping"}`: a resposta é `{"ok":true, ...}`. Resposta 401 = chave ou relógio
errado.

### Conferir o que o sistema manda (sistema → n8n)

No fluxo "Avisos", depois do **Webhook**:

1. **Crypto**: Hmac SHA256 hex, *Value*
   `{{ $json.headers["x-fintria-signature"].split(",")[0].slice(2) }}.{{ JSON.stringify($json.body) }}`,
   *Property Name* `sig`.
2. **If**: `{{ $json.headers["x-fintria-signature"].split(",")[1].slice(3) }}` é igual a
   `{{ $json.sig }}` **e** `{{ Math.abs(Date.now()/1000 - Number($json.headers["x-fintria-signature"].split(",")[0].slice(2))) }}`
   é menor que 300. Se não, pare o fluxo (responda 401).

## 4. Fluxo "Avisos"

**Webhook** (POST, caminho `fintria-avisos`, *Respond* "Immediately") → conferir assinatura →
**Switch** em `{{ $json.body.type }}` → um **Send Email** (ou Gmail) por tipo, para
`{{ $json.body.recipient.email }}`.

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
| `contrato.assinado` | o cliente assinou o contrato (vai para quem criou o contrato) | `contractId`, `number`, `companyId`, `company`, `monthly`, `startDate`, `name`, `newCompany` (empresa criada agora) |

Itens de checklist vencidos entram no resumo diário (não geram aviso na hora).

O sistema tenta de novo quando o n8n não responde 2xx (até 8 vezes, com intervalos crescentes).
Avisos com mais de 3 dias são descartados. Quem desligou "Avisos na hora" em Minha conta não
recebe. Ninguém recebe aviso do que ele mesmo fez. Use o `id` para não mandar o mesmo e-mail
duas vezes, se quiser.

### Mensagens para o cliente (Propostas e Contratos)

Chegam no **mesmo webhook**, com a mesma assinatura, mas vão para o **cliente** e não passam
pela fila: o sistema espera a resposta do n8n e, se não vier 2xx, mostra o erro na hora (sem
novas tentativas). Por isso o fluxo deve responder **depois** de mandar o e-mail (ou
"Immediately", aceitando o risco de o e-mail falhar sem ninguém saber). Coloque mais três saídas
no **Switch**:

| `type` | Quando | `data` | `link` |
|---|---|---|---|
| `cliente.codigo` | o cliente pede o código para assinar o contrato | `code` (6 números), `number`, `client`, `contractor` (razão social da Fintria), `validMinutes` (10) | — |
| `cliente.proposta` | a equipe clica "Enviar por e-mail" na proposta | `number`, `client`, `validUntil`, `from` (quem fez a proposta) | link da proposta |
| `cliente.contrato` | a equipe clica "Enviar por e-mail" no contrato | `number`, `client`, `contractor`, `from` | link para assinar |

Sugestão para o e-mail do código: assunto "Seu código para assinar o contrato nº {{number}}",
texto com o código em destaque, a validade de 10 minutos e o aviso "se não foi você, ignore
este e-mail". **Não grave o código** em planilhas ou logs do n8n (desligue "Save successful
executions" nesse fluxo ou apague o campo), porque ele é a prova de identidade do aceite.

## 5. Fluxo "Resumo diário"

**Schedule Trigger** (dias úteis, 7h30, fuso America/Sao_Paulo) → bloco de assinatura com
`body` = `{{ JSON.stringify({ action: "digest" }) }}` → **HTTP Request** → **Split Out** no campo
`people` → **Send Email** para `{{ $json.email }}`.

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

Dica para o e-mail: um nó **Code** que monta o HTML com as listas, ou um **Send Email** com
expressões como `{{ $json.overdue.map(i => "• " + i.company + ": " + i.task).join("<br>") }}`.

## 6. Fluxo "Caixa de recebimento"

1. **Gmail Trigger** (ou **Email Trigger (IMAP)**) na caixa `docs@fintria.com.br`, com
   *Download Attachments* ligado.
2. Bloco de assinatura com
   `body` = `{{ JSON.stringify({ action: "lookup", to: $json.to.text ?? $json.to, from: $json.from.text ?? $json.from }) }}`
   → **HTTP Request**. Resposta:
   `{ "found": true, "companyId": "…", "company": "…", "driveUrl": "…", "blocked": false, "key": "…" }`.
3. **If** `blocked` é verdadeiro → pare (é propaganda ou remetente bloqueado).
4. Anexos: **Google Drive → Upload** de cada anexo. Pasta: a pasta da empresa (`driveUrl`
   vem do cadastro da empresa; extraia o ID depois de `/folders/`), ou uma pasta "Recebidos"
   quando `found` for falso. Guarde de cada arquivo o `webViewLink`, o nome e o tamanho.
5. Bloco de assinatura com `body` =

   ```
   {{ JSON.stringify({
     action: "communication",
     to: <destinatários>,
     from: <remetente>,
     fromName: <nome do remetente>,
     subject: <assunto>,
     text: <texto do e-mail>,
     receivedAt: <data do e-mail>,
     messageId: <Message-ID do e-mail>,
     attachments: <lista de { name, url: webViewLink, size, mimeType }>
   }) }}
   ```

   → **HTTP Request**. Resposta `status`: `registrada` (nova), `repetida` (o mesmo `messageId`
   já tinha entrado, sem problema reprocessar) ou `bloqueada`.

E-mails com endereço sem chave conhecida entram **sem empresa**: aparecem em Tarefas ›
Comunicações para um gestor definir a empresa. Os anexos precisam ser links `https` (do Drive);
textos muito longos são cortados; até 50 anexos.

## 7. Outras chamadas

- `{"action":"flush"}`: envia agora os avisos que ficaram na fila (por exemplo, depois de o n8n
  ficar fora do ar). Pode rodar num Schedule a cada 15 minutos, se quiser garantia extra; o
  sistema já reenvia a cada gravação e no resumo diário.
- `{"action":"lookup", "key": "padaria"}`: procura pela chave em vez do endereço.
