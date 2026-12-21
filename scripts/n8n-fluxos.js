// Gera os fluxos do n8n (pasta n8n/) para importar em Workflows › Import from File.
// Uso: node scripts/n8n-fluxos.js
// Os fluxos não levam chaves nem credenciais: depois de importar, escolha as credenciais em
// cada nó marcado (Crypto, SMTP, Gmail, Google Drive). Passo a passo em docs/n8n.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const PASTA = new URL("../n8n/", import.meta.url);
const SISTEMA = "https://admin.fintria.com.br";
// Remetente de cada assunto ("Nome <endereço>"). Cada endereço precisa estar em "Enviar e-mail
// como" na conta da credencial SMTP (ver docs/n8n.md). Editáveis no nó Configuração.
const REMETENTES = [
  ["remetenteEquipe", "Fintria Admin <admin@fintria.com.br>"], // avisos à equipe, resumo diário, lembretes de tempo
  ["remetenteSistema", "Fintria <no-reply@fintria.com.br>"], // código para assinar (cliente, sem resposta)
  ["remetenteComercial", "Fintria Comercial <comercial@fintria.com.br>"], // proposta
  ["remetenteContratos", "Fintria Comercial <comercial@fintria.com.br>"], // contrato para assinar e cópia assinada
  ["remetenteFinanceiro", "Fintria Financeiro <financeiro@fintria.com.br>"], // reajuste
  ["remetenteRotinas", "Fintria BPO <bpo@fintria.com.br>"], // relatório mensal ao cliente (operação)
  ["remetenteDocumentos", "Fintria Documentos <docs@fintria.com.br>"], // pedido de documento e lembretes
];

// IDs estáveis (o n8n aceita qualquer texto único por nó).
const uid = (s) => {
  const x = createHash("sha256").update(s).digest("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
};

function fluxo(nome, nos, ligacoes, extras = {}) {
  const connections = {};
  for (const [de, saidas] of Object.entries(ligacoes)) {
    connections[de] = { main: saidas.map((alvos) => (alvos || []).map((node) => ({ node, type: "main", index: 0 }))) };
  }
  return {
    name: nome,
    nodes: nos,
    connections,
    active: false,
    settings: { executionOrder: "v1", timezone: "America/Sao_Paulo", saveManualExecutions: true, ...extras.settings },
    pinData: {},
    meta: { templateCredsSetupCompleted: false },
    tags: [],
  };
}

const no = (fluxoNome, name, type, typeVersion, position, parameters, extra = {}) => ({
  id: uid(`${fluxoNome}/${name}`),
  name,
  type,
  typeVersion,
  position,
  parameters,
  ...extra,
});

const configuracao = (f, pos, campos, manter = false) =>
  no(
    f,
    "Configuração",
    "n8n-nodes-base.set",
    3.4,
    pos,
    {
      assignments: {
        assignments: campos.map(([name, value]) => ({ id: uid(`${f}/cfg/${name}`), name, value, type: "string" })),
      },
      includeOtherFields: manter,
      options: manter ? { stripBinary: false } : {},
    },
    { notes: "Ajuste aqui: endereço do sistema, remetentes de cada assunto, responder para e (na caixa) a pasta Recebidos no Drive e se marca como lido.", notesInFlow: true },
  );

// Bloco de 3 nós que chama o sistema: monta {t, body}, assina e envia.
function chamada(f, prefixo, x, y, corpoExpr) {
  const montar = `${prefixo}: montar`;
  const assinar = `${prefixo}: assinar`;
  const enviar = `${prefixo}: enviar`;
  return {
    nomes: [montar, assinar, enviar],
    nos: [
      no(f, montar, "n8n-nodes-base.set", 3.4, [x, y], {
        assignments: {
          assignments: [
            { id: uid(`${f}/${montar}/t`), name: "t", value: "={{ String(Math.floor(Date.now() / 1000)) }}", type: "string" },
            { id: uid(`${f}/${montar}/body`), name: "body", value: `={{ JSON.stringify(${corpoExpr}) }}`, type: "string" },
          ],
        },
        options: {},
      }),
      no(
        f,
        assinar,
        "n8n-nodes-base.crypto",
        2,
        [x + 220, y],
        { action: "hmac", type: "SHA256", value: "={{ $json.t }}.{{ $json.body }}", dataPropertyName: "sig", encoding: "hex" },
        { notes: "Credencial: Fintria (N8N_SECRET)", notesInFlow: true },
      ),
      no(f, enviar, "n8n-nodes-base.httpRequest", 4.2, [x + 440, y], {
        method: "POST",
        url: "={{ $('Configuração').first().json.sistema.replace(/\\/$/, '') }}/api/n8n",
        sendHeaders: true,
        headerParameters: { parameters: [{ name: "X-Fintria-Signature", value: "=t={{ $json.t }},v1={{ $json.sig }}" }] },
        sendBody: true,
        contentType: "raw",
        rawContentType: "application/json",
        body: "={{ $json.body }}",
        options: { timeout: 30000 },
      }),
    ],
    ligacoes: { [montar]: [[assinar]], [assinar]: [[enviar]] },
  };
}

// Send Email (SMTP), em HTML. O remetente vem de $json.de (escolhido pelo assunto) ou, se vazio,
// do remetenteEquipe da Configuração (resumo e lembretes). O Gmail só aceita um remetente cadastrado em "Enviar
// e-mail como" na conta da credencial; um endereço não cadastrado sai como a própria conta.
const enviarEmail = (f, name, pos) =>
  no(
    f,
    name,
    "n8n-nodes-base.emailSend",
    2.1,
    pos,
    {
      fromEmail: "={{ $json.de || $('Configuração').first().json.remetenteEquipe }}",
      toEmail: "={{ $json.para }}",
      subject: "={{ $json.assunto }}",
      emailFormat: "html",
      html: "={{ $json.html }}",
      options: {
        appendAttribution: false,
        // Pedido de documento: a resposta do cliente vai para a caixa da empresa (docs+chave@…).
        replyTo: "={{ $json.responder || $('Configuração').first().json.responderPara }}",
      },
    },
    {
      notes: "Credencial: SMTP de envio",
      notesInFlow: true,
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
    },
  );

const CAMPOS_ENVIO = [...REMETENTES, ["responderPara", ""]];

// Funções comuns dos e-mails (entram no início de cada nó Code).
const PECAS_EMAIL = String.raw`
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const COR = { primaria: '#081e3f', secundaria: '#215dc1', fundo: '#eef3fc', borda: '#d7e4f8', texto: '#1b2a41', suave: '#5b6b82' };
const LOGO = String($('Configuração').first().json.sistema || '').replace(/\/$/, '') + '/assets/img/fintria-logo-email.png';
const botao = (url, txt) => (url ? '<p style="margin:28px 0 8px"><a href="' + esc(url) + '" style="background:' + COR.secundaria + ';color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">' + esc(txt) + '</a></p>' : '');
const p = (html) => '<p style="margin:0 0 14px;line-height:1.55">' + html + '</p>';
const layout = (titulo, corpo, rodape) =>
  '<!doctype html><html lang="pt-BR"><body style="margin:0;background:' + COR.fundo + ';font-family:Arial,Helvetica,sans-serif;color:' + COR.texto + '">' +
  '<div style="max-width:560px;margin:0 auto;padding:24px 16px">' +
  '<div style="background:' + COR.primaria + ';border-radius:12px 12px 0 0;padding:20px 24px">' +
  '<img src="' + esc(LOGO) + '" width="160" height="18" alt="Fintria" style="display:block;border:0;color:#ffffff;font-size:18px;font-weight:700">' + '</div>' +
  '<div style="background:#ffffff;border:1px solid ' + COR.borda + ';border-top:0;border-radius:0 0 12px 12px;padding:24px">' +
  '<h1 style="font-size:19px;margin:0 0 16px;line-height:1.3;color:' + COR.primaria + '">' + esc(titulo) + '</h1>' + corpo + '</div>' +
  '<p style="font-size:12px;color:' + COR.suave + ';margin:16px 4px 0;line-height:1.5">' + (rodape || 'Mensagem automática do Fintria Admin.') + '</p>' +
  '</div></body></html>';
`;

// ===================================================================== 1. Avisos ===
function fluxoAvisos() {
  const f = "avisos";
  const codigo = String.raw`// Monta o e-mail de cada mensagem do sistema. Tipos novos? Acrescente um "case".
${PECAS_EMAIL}
const b = $json.body || {};
const d = b.data || {};
const r = b.recipient || {};
const ola = r.name ? 'Olá, ' + esc(String(r.name).split(' ')[0]) + '!' : 'Olá!';
const prioridade = { alta: 'alta', media: 'média', baixa: 'baixa' };
let destino = 'equipe';
let de = 'remetenteEquipe';
let titulo = '';
let corpo = '';
let rodape = '';
let responder = '';
switch (b.type) {
  case 'tarefa.atribuida':
    titulo = 'Nova tarefa: ' + (d.task || '') + (d.company ? ' (' + d.company + ')' : '');
    corpo = p(ola) + p((d.by ? esc(d.by) + ' passou' : 'Foi passada') + ' para você a tarefa <b>' + esc(d.task) + '</b>' + (d.company ? ' da empresa <b>' + esc(d.company) + '</b>' : '') + (d.oneOff ? ' (avulsa)' : '') + '.') +
      p('Data: <b>' + dataBr(d.date) + '</b>' + (d.priority ? ' · prioridade ' + esc(prioridade[d.priority] || d.priority) : '')) + botao(b.link, 'Abrir a tarefa');
    break;
  case 'tarefa.reaberta':
    titulo = 'Tarefa reaberta: ' + (d.task || '') + (d.company ? ' (' + d.company + ')' : '');
    corpo = p(ola) + p('A tarefa <b>' + esc(d.task) + '</b>' + (d.company ? ' da empresa <b>' + esc(d.company) + '</b>' : '') + ', de ' + dataBr(d.date) + ', foi reaberta' + (d.by ? ' por ' + esc(d.by) : '') + '.') +
      (d.reason ? p('Motivo: ' + esc(d.reason)) : '') + botao(b.link, 'Abrir a tarefa');
    break;
  case 'comunicacao.recebida':
    titulo = 'E-mail recebido' + (d.company ? ' de ' + d.company : ' (empresa não identificada)') + ': ' + (d.subject || '(sem assunto)');
    corpo = p(ola) + p('Chegou um e-mail' + (d.company ? ' da empresa <b>' + esc(d.company) + '</b>' : ' sem empresa identificada (defina a empresa no sistema)') + '.') +
      p('De: ' + esc(d.fromName ? d.fromName + ' <' + d.from + '>' : d.from) + '<br>Assunto: <b>' + esc(d.subject || '(sem assunto)') + '</b>' + (d.attachments ? '<br>Anexos: ' + esc(d.attachments) : '') + (d.receivedAt ? '<br>Recebido em ' + dataHora(d.receivedAt) : '')) +
      botao(b.link, 'Ver no sistema');
    break;
  case 'proposta.aceita':
    titulo = 'Proposta nº ' + d.number + ' aceita: ' + (d.client || '');
    corpo = p(ola) + p('<b>' + esc(d.name) + '</b> aceitou a proposta nº ' + esc(d.number) + ' de <b>' + esc(d.client) + '</b> e escolheu o plano <b>' + esc(d.plan) + '</b>, por ' + moeda(d.price) + ' ao mês.') +
      p('Próximo passo: criar o contrato a partir da proposta.') + botao(b.link, 'Abrir a proposta');
    break;
  case 'proposta.recusada':
    titulo = 'Proposta nº ' + d.number + ' recusada: ' + (d.client || '');
    corpo = p(ola) + p('<b>' + esc(d.name) + '</b> recusou a proposta nº ' + esc(d.number) + ' de <b>' + esc(d.client) + '</b>.') + (d.reason ? p('Motivo informado: ' + esc(d.reason)) : '') + botao(b.link, 'Abrir a proposta');
    break;
  case 'contrato.assinado':
    titulo = 'Contrato nº ' + d.number + ' assinado: ' + (d.company || '');
    corpo = p(ola) + p('<b>' + esc(d.name) + '</b> assinou o contrato nº ' + esc(d.number) + '.') +
      p((d.newCompany ? 'A empresa <b>' + esc(d.company) + '</b> foi criada como ativa' : 'A empresa <b>' + esc(d.company) + '</b> passou para ativa') +
        (d.billing === 'projeto'
          ? '. É um projeto de ' + moeda(d.monthly) + ', com início em ' + dataBr(d.startDate) + (d.endDate ? ' e fim em ' + dataBr(d.endDate) : '') + '. As parcelas na assinatura ou com data entraram como receitas avulsas na Rentabilidade; as ligadas a uma etapa entram quando a etapa for marcada como aceita no contrato.'
          : ', com mensalidade de ' + moeda(d.monthly) + ' a partir de ' + dataBr(d.startDate) + '.')) +
      p('Confira a ficha da empresa (equipe, rotinas e acessos).') + botao(b.link, 'Abrir o contrato');
    break;
  case 'implantacao.pendente':
    titulo = (d.change ? 'Troca de plano: ' : 'Implantação: ') + (d.company || '') + ' — escolha os responsáveis';
    corpo = p(ola) + p((d.contractNumber ? 'O contrato nº ' + esc(d.contractNumber) + ' foi assinado e a' : 'A') + ' empresa <b>' + esc(d.company) + '</b> está pronta para a ' + (d.change ? 'troca de plano' : 'implantação') + (d.plan ? ' (plano <b>' + esc(d.plan) + '</b>)' : '') + ', com início em ' + dataBr(d.startDate) + '.') +
      p((d.added ? esc(d.added) + ' rotina(s) dos serviços do plano entraram sem responsável. ' : '') + (d.leaving ? esc(d.leaving) + ' rotina(s) de serviços que saíram do plano esperam a sua decisão. ' : '') + 'Escolha os responsáveis das rotinas e do checklist de implantação e conclua.') +
      botao(b.link, 'Abrir a implantação');
    break;
  case 'checklist.atribuido':
    titulo = 'Implantação de ' + (d.company || '') + ': ' + (d.item || '');
    corpo = p(ola) + p((d.by ? esc(d.by) + ' passou' : 'Foi passado') + ' para você o item <b>' + esc(d.item) + '</b> do checklist de implantação da empresa <b>' + esc(d.company) + '</b>.') +
      (d.description ? p(esc(d.description)) : '') + (d.due ? p('Prazo: <b>' + dataBr(d.due) + '</b>') : '') + botao(b.link, 'Abrir o checklist');
    break;
  case 'crm.atividade':
    titulo = 'CRM: ' + ({ ligacao: 'ligação', reuniao: 'reunião', email: 'e-mail', retorno: 'retorno' }[d.kind] || 'atividade') + ' com ' + (d.lead || '') + (d.due ? ' em ' + dataBr(d.due) + ' ' + String(d.due).slice(11, 16) : '');
    corpo = p(ola) + p((d.by ? esc(d.by) + ' passou' : 'Foi passada') + ' para você uma atividade do lead <b>' + esc(d.lead) + '</b>' + (d.due ? ', em <b>' + dataBr(d.due) + ' às ' + esc(String(d.due).slice(11, 16)) + '</b> (já está na sua Agenda)' : '') + '.') +
      (d.description ? p(esc(d.description)) : '') + botao(b.link, 'Abrir o lead');
    break;
  case 'crm.lead':
    titulo = 'Novo lead pelo formulário: ' + (d.lead || '');
    corpo = p(ola) + p('Chegou um contato pelo formulário do site: <b>' + esc(d.lead) + '</b>.') +
      p((d.contactName ? 'Contato: ' + esc(d.contactName) + '<br>' : '') + (d.email ? 'E-mail: ' + esc(d.email) + '<br>' : '') + (d.phone ? 'Telefone: ' + esc(d.phone) : '')) +
      (d.notes ? p('Mensagem: ' + esc(d.notes)) : '') + p('Ele está na coluna "Novo" do funil. Defina o responsável e o próximo passo.') + botao(b.link, 'Abrir o lead');
    break;
  case 'documento.recebido':
    titulo = 'Chegou anexo: confira ' + (d.item || '') + ' (' + (d.company || '') + ')';
    corpo = p(ola) + p('Chegou e-mail com anexo da empresa <b>' + esc(d.company) + '</b>, que tem em aberto o pedido <b>' + esc(d.item) + '</b> da tarefa ' + esc(d.task) + ' (' + dataBr(d.date) + ').') +
      p('De: ' + esc(d.from) + '<br>Assunto: ' + esc(d.subject || '(sem assunto)') + '<br>Anexos: ' + esc(d.attachments)) +
      p('Confira se é o documento pedido. Se for, abra a tarefa e clique em "Já recebi" (os lembretes ao cliente param).') + botao(b.link, 'Abrir as tarefas da empresa');
    break;
  case 'documento.sem_resposta':
    titulo = 'Cliente sem resposta: ' + (d.item || '') + ' (' + (d.company || '') + ')';
    corpo = p(ola) + p('Mandamos o pedido <b>' + esc(d.item) + '</b> à empresa <b>' + esc(d.company) + '</b> em ' + dataBr(d.requestedAt) + ' e mais ' + esc(d.reminders) + ' lembretes, e o documento ainda não chegou.') +
      p('Os lembretes automáticos pararam. Fale com o cliente (no diálogo da tarefa há o texto pronto para WhatsApp).') + botao(b.link, 'Abrir as tarefas da empresa');
    break;
  case 'relatorio.mensal':
    titulo = 'Relatórios ao cliente de ' + String(d.month || '').split('-').reverse().join('/') + ': ' + d.count + ' a revisar';
    corpo = p(ola) + p('Chegou a hora de revisar e enviar o relatório do mês passado das suas empresas:') +
      '<ul style="margin:0 0 14px;padding-left:20px;line-height:1.6">' + (d.companies || []).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>' +
      p('Os números já vêm prontos; escreva os destaques do mês e envie.') + botao(b.link, 'Abrir os relatórios');
    break;
  case 'cliente.documento':
    destino = 'cliente';
    de = 'remetenteDocumentos';
    responder = d.inbox || '';
    titulo = (d.reminder ? 'Lembrete: ' : '') + 'Documento pendente — ' + (d.item || '');
    corpo = p(ola) + p(d.reminder
        ? 'Passando para lembrar do documento que pedimos em ' + dataBr(d.requestedAt) + ' para a <b>' + esc(d.company) + '</b>:'
        : 'Para seguirmos com as rotinas da <b>' + esc(d.company) + '</b>, precisamos do seguinte documento:') +
      '<p style="font-size:16px;font-weight:700;margin:16px 0;color:' + COR.primaria + '">' + esc(d.item) + '</p>' +
      (d.message ? '<div style="white-space:pre-wrap;line-height:1.55;margin:0 0 14px">' + esc(d.message) + '</div>' : '') +
      p('É só <b>responder a este e-mail com o arquivo anexo</b>' + (d.inbox ? ' (ou enviar para ' + esc(d.inbox) + ')' : '') + '. Assim que ele chegar, paramos os lembretes.') +
      p('Obrigado!<br>' + esc(d.from || 'Equipe Fintria'));
    rodape = 'Você recebeu este e-mail porque é o contato da empresa na Fintria.';
    break;
  case 'cliente.boasvindas':
    destino = 'cliente';
    de = 'remetenteDocumentos';
    responder = d.inbox || '';
    titulo = 'Bem-vindo à Fintria, ' + (d.company || '') + '! Seus próximos passos';
    corpo = p(ola) + p('É um prazer ter a <b>' + esc(d.company) + '</b> como cliente da Fintria. A partir de agora, nossa equipe cuida do financeiro para você focar no crescimento do seu negócio.') +
      '<h2 style="font-size:15px;margin:20px 0 8px;color:' + COR.primaria + '">Próximos passos</h2><ol style="margin:0 0 14px;padding-left:20px;line-height:1.6">' +
      '<li>Envie os documentos abaixo em até <b>5 dias úteis</b>.</li><li>Nossa equipe entra em contato em até <b>48 horas</b> para combinar os acessos aos sistemas.</li>' +
      (d.checkin ? '<li>Faremos uma conversa de acompanhamento em <b>' + dataBr(new Date(d.checkin).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })) + '</b>.</li>' : '') + '</ol>' +
      ((d.documents || []).length ? '<h2 style="font-size:15px;margin:20px 0 8px;color:' + COR.primaria + '">Documentos necessários</h2><ul style="margin:0 0 14px;padding-left:20px;line-height:1.6">' + d.documents.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
      p('É só <b>responder a este e-mail com os arquivos anexos</b>' + (d.inbox ? ' (ou enviar para ' + esc(d.inbox) + ')' : '') + '.') +
      p('Até breve!<br>' + esc(d.from || 'Equipe Fintria'));
    rodape = 'Você recebeu este e-mail porque é o contato da empresa na Fintria.';
    break;
  case 'handoff.enviada': {
    const h = d.doc || {};
    const linha = (rot, v) => (v ? '<b>' + esc(rot) + ':</b> ' + esc(v) + '<br>' : '');
    const bloco = (rot, v) => (v ? p('<b>' + esc(rot) + '</b><br><span style="white-space:pre-wrap">' + esc(v) + '</span>') : '');
    titulo = 'Novo cliente: ' + (d.company || '') + ' — ficha de handoff enviada';
    corpo = p(ola) + p((d.by ? esc(d.by) + ' enviou' : 'Chegou') + ' a ficha de handoff da empresa <b>' + esc(d.company) + '</b>. O onboarding já pode começar.') +
      p(linha('Pacote', h.pacote) + linha('Valor mensal', h.valorMensal ? moeda(h.valorMensal) : '') + linha('Vendedor', d.seller) +
        linha('Contato', [h.decisorNome, h.decisorCargo, h.decisorEmail, h.decisorTelefone].filter(Boolean).join(' · ')) +
        linha('Check-in D+7', d.checkin ? dataBr(d.checkin) + ' (já está na Agenda)' : '')) +
      bloco('Dores do cliente', h.dores) + bloco('Expectativas para os primeiros 90 dias', h.expectativas) + bloco('Compromissos da venda', h.compromissos) +
      botao(b.link, 'Abrir a implantação');
    break;
  }
  case 'cliente.relatorio':
    destino = 'cliente';
    de = 'remetenteRotinas';
    titulo = 'Relatório de ' + String(d.month || '').split('-').reverse().join('/') + ' — ' + (d.company || '');
    corpo = p(ola) + p('O relatório do mês da <b>' + esc(d.company) + '</b> está pronto: ' + esc(d.done) + ' de ' + esc(d.total) + ' atividades concluídas' + (d.pending ? ' e ' + esc(d.pending) + ' documento(s) aguardando envio' : '') + '.') +
      p('No link você vê os detalhes e os destaques do mês, e pode baixar em PDF.') + botao(b.link, 'Ver o relatório') +
      (d.from ? p('Qualquer dúvida, fale com ' + esc(d.from) + '.') : '');
    rodape = 'Você recebeu este e-mail porque é o contato da empresa na Fintria.';
    break;
  case 'cliente.codigo':
    destino = 'cliente';
    de = 'remetenteSistema';
    titulo = 'Seu código para assinar o contrato nº ' + d.number;
    corpo = p(ola) + p('Use o código abaixo para confirmar a assinatura do contrato nº ' + esc(d.number) + (d.contractor ? ' com <b>' + esc(d.contractor) + '</b>' : '') + '.') +
      '<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:20px 0;color:' + COR.primaria + '">' + esc(d.code) + '</p>' +
      p('Ele vale por ' + esc(d.validMinutes || 30) + ' minutos. Não passe este código para ninguém.');
    rodape = 'Se você não pediu este código, ignore este e-mail: nada será assinado sem ele.';
    break;
  case 'cliente.proposta':
    destino = 'cliente';
    de = 'remetenteComercial';
    titulo = 'Proposta comercial nº ' + d.number + ' da Fintria';
    corpo = p(ola) + p((d.from ? esc(d.from) + ' preparou' : 'Preparamos') + ' uma proposta de BPO financeiro para <b>' + esc(d.client) + '</b>.') +
      p('No link você vê os planos, escolhe o que preferir ou nos conta se não tiver interesse.' + (d.validUntil ? ' A proposta vale até <b>' + dataBr(d.validUntil) + '</b>.' : '')) + botao(b.link, 'Ver a proposta');
    rodape = 'Você recebeu este e-mail porque a Fintria preparou uma proposta para a sua empresa.';
    break;
  case 'cliente.contrato':
    destino = 'cliente';
    de = 'remetenteContratos';
    titulo = 'Contrato nº ' + d.number + ' para assinatura';
    corpo = p(ola) + p('O contrato nº ' + esc(d.number) + ' entre <b>' + esc(d.client) + '</b> e ' + esc(d.contractor || 'a Fintria') + ' está pronto.') +
      p('Leia o texto no link. Para assinar, informe seu nome e CPF e confirme com o código que enviaremos para este e-mail.') + botao(b.link, 'Ler e assinar o contrato');
    rodape = 'Você recebeu este e-mail porque foi indicado(a) como responsável pela assinatura.';
    break;
  case 'cliente.contrato_assinado':
    destino = 'cliente';
    de = 'remetenteContratos';
    titulo = 'Cópia do contrato nº ' + d.number + ' assinado';
    corpo = p(ola) + p('O contrato nº ' + esc(d.number) + ' entre <b>' + esc(d.client) + '</b> e ' + esc(d.contractor || 'a Fintria') + ' foi aceito em ' + dataHora(d.signedAt) + '. Guarde este e-mail: ele é a sua cópia.') +
      '<div style="font-size:13px;line-height:1.6;background:' + COR.fundo + ';border:1px solid ' + COR.borda + ';border-radius:8px;padding:14px;margin:0 0 14px">' +
      '<b>Registro do aceite</b><br>Aceito por: ' + esc(d.name) + (d.cpf ? ' (CPF ' + esc(d.cpf) + ')' : '') + '<br>E-mail confirmado: ' + esc(d.email) +
      '<br>Data e hora (Brasília): ' + dataHora(d.signedAt) + '<br>Endereço IP: ' + esc(d.ip) +
      '<br>Código de verificação do texto (SHA-256): <code style="word-break:break-all">' + esc(d.hash) + '</code>' +
      (d.evidenceHash ? '<br>Código de verificação do registro (SHA-256): <code style="word-break:break-all">' + esc(d.evidenceHash) + '</code>' : '') + '</div>' +
      botao(b.link, 'Ver o contrato e o registro completo') +
      p('Texto do contrato:') +
      '<div style="white-space:pre-wrap;font-size:13px;line-height:1.5;border:1px solid ' + COR.borda + ';border-radius:8px;padding:14px;margin:0 0 14px">' + esc(String(d.text || '').replace(/^#\s+/gm, '')) + '</div>';
    rodape = 'Você recebeu este e-mail porque aceitou eletronicamente este contrato. Se não foi você, responda a este e-mail imediatamente.';
    break;
  case 'cliente.reajuste':
    destino = 'cliente';
    de = 'remetenteFinanceiro';
    titulo = 'Reajuste anual do contrato nº ' + d.number;
    corpo = p(ola) + p('Conforme o contrato nº ' + esc(d.number) + ' entre <b>' + esc(d.client) + '</b> e ' + esc(d.contractor || 'a Fintria') + ', a mensalidade é reajustada a cada 12 meses pela variação do IPCA.') +
      p('Variação do IPCA no período: <b>' + esc(String(d.index).replace('.', ',')) + '%</b>.<br>Mensalidade: de ' + moeda(d.previous) + ' para <b>' + moeda(d.amount) + '</b>, a partir de ' + dataBr(d.startsOn) + '.') +
      p('Segue o aditivo de reajuste:') +
      '<div style="white-space:pre-wrap;font-size:13px;line-height:1.5;background:' + COR.fundo + ';border:1px solid ' + COR.borda + ';border-radius:8px;padding:14px;margin:0 0 14px">' + esc(String(d.text || '').replace(/^#\s+/gm, '')) + '</div>' +
      p('Em caso de dúvida, é só responder a este e-mail.');
    rodape = 'Você recebeu este e-mail porque é o contato de assinatura do contrato.';
    break;
  default:
    destino = 'ignorar';
}
if (!r.email) destino = 'ignorar';
const html = destino === 'ignorar' ? '' : layout(titulo, corpo, rodape);
const cfg = $('Configuração').first().json;
return { json: { destino, tipo: b.type || '', id: b.id ?? null, de: cfg[de] || cfg.remetenteEquipe || '', responder, para: r.name ? r.name.replace(/[<>",]/g, '') + ' <' + r.email + '>' : r.email, assunto: titulo, html } };
`;
  const assinaturaHeader = "String($json.headers['x-fintria-signature'] || '')";
  const nos = [
    no(f, "Sistema chama", "n8n-nodes-base.webhook", 2, [0, 300], { httpMethod: "POST", path: "fintria-avisos", responseMode: "responseNode", options: {} }, { webhookId: uid(`${f}/webhook`) }),
    no(
      f,
      "Calcular assinatura",
      "n8n-nodes-base.crypto",
      2,
      [220, 300],
      {
        action: "hmac",
        type: "SHA256",
        value: `={{ ${assinaturaHeader}.split(',')[0].trim().slice(2) }}.{{ JSON.stringify($json.body) }}`,
        dataPropertyName: "assinaturaEsperada",
        encoding: "hex",
      },
      { notes: "Credencial: Fintria (N8N_SECRET)", notesInFlow: true },
    ),
    no(f, "Assinatura confere?", "n8n-nodes-base.if", 2.2, [440, 300], {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
        conditions: [
          {
            id: uid(`${f}/if/assinatura`),
            leftValue: `={{ (${assinaturaHeader}.split(',')[1] || '').trim().slice(3) === $json.assinaturaEsperada && Math.abs(Date.now() / 1000 - Number(${assinaturaHeader}.split(',')[0].trim().slice(2))) <= 300 }}`,
            rightValue: "",
            operator: { type: "boolean", operation: "true", singleValue: true },
          },
        ],
        combinator: "and",
      },
      options: {},
    }),
    no(f, "Recusar (401)", "n8n-nodes-base.respondToWebhook", 1.1, [660, 480], { respondWith: "json", responseBody: '={ "ok": false, "error": "assinatura inválida" }', options: { responseCode: 401 } }),
    configuracao(f, [660, 200], [["sistema", SISTEMA], ...CAMPOS_ENVIO], true),
    no(f, "Montar e-mail", "n8n-nodes-base.code", 2, [880, 200], { mode: "runOnceForEachItem", language: "javaScript", jsCode: codigo }),
    no(f, "Para quem?", "n8n-nodes-base.switch", 3.2, [1100, 200], { mode: "expression", numberOutputs: 3, output: "={{ $json.destino === 'cliente' ? 0 : $json.destino === 'equipe' ? 1 : 2 }}" }, {
      notes: "Saída 1: cliente · 2: equipe · 3: tipo desconhecido",
      notesInFlow: true,
    }),
    // Cliente: envia e só depois responde (o sistema mostra o erro na hora se o e-mail falhar).
    enviarEmail(f, "E-mail ao cliente", [1340, 40]),
    no(f, "Responder: enviado", "n8n-nodes-base.respondToWebhook", 1.1, [1560, 40], { respondWith: "json", responseBody: '={ "ok": true }', options: {} }),
    // Equipe: responde logo (o sistema espera só 5 s e tenta de novo) e envia depois.
    no(f, "Responder: recebido", "n8n-nodes-base.respondToWebhook", 1.4, [1340, 220], { respondWith: "json", responseBody: '={ "ok": true }', enableResponseOutput: true, options: {} }),
    enviarEmail(f, "E-mail à equipe", [1560, 220]),
    no(f, "Responder: ignorado", "n8n-nodes-base.respondToWebhook", 1.1, [1340, 400], { respondWith: "json", responseBody: '={ "ok": true, "ignored": true }', options: {} }),
  ];
  return fluxo("Fintria — Avisos e mensagens", nos, {
    "Sistema chama": [["Calcular assinatura"]],
    "Calcular assinatura": [["Assinatura confere?"]],
    "Assinatura confere?": [["Configuração"], ["Recusar (401)"]],
    Configuração: [["Montar e-mail"]],
    "Montar e-mail": [["Para quem?"]],
    "Para quem?": [["E-mail ao cliente"], ["Responder: recebido"], ["Responder: ignorado"]],
    "E-mail ao cliente": [["Responder: enviado"]],
    "Responder: recebido": [["E-mail à equipe"]],
  }, {
    // O código de assinatura passa por aqui: execuções bem-sucedidas não ficam guardadas.
    settings: { saveDataSuccessExecution: "none" },
  });
}

// ============================================================== 2. Resumo diário ===
function fluxoResumo() {
  const f = "resumo";
  const c = chamada(f, "Pedir resumo", 440, 300, '{ action: "digest" }');
  const codigo = String.raw`// Um e-mail por pessoa com o que está atrasado, o que é para hoje, checklist vencido e e-mails pendentes.
${PECAS_EMAIL}
const r = $input.first().json;
const cfg = $('Configuração').first().json;
const link = /^https?:\/\//.test(r.link || '') ? r.link : cfg.sistema.replace(/\/$/, '') + '/#/m/tarefas';
const prioridade = { alta: ' · prioridade alta' };
const lista = (titulo, itens, linha) =>
  itens.length ? '<h2 style="font-size:15px;margin:20px 0 8px;color:' + COR.primaria + '">' + esc(titulo) + ' (' + itens.length + ')</h2><ul style="margin:0;padding-left:20px;line-height:1.6">' + itens.map((i) => '<li>' + linha(i) + '</li>').join('') + '</ul>' : '';
return (r.people || []).filter((x) => x.email).map((x) => {
  const t = x.totals || {};
  const partes = [];
  if (t.overdue) partes.push(t.overdue + (t.overdue === 1 ? ' atrasada' : ' atrasadas'));
  if (t.today) partes.push(t.today + ' para hoje');
  if (t.checklist) partes.push(t.checklist + (t.checklist === 1 ? ' item de checklist vencido' : ' itens de checklist vencidos'));
  if (t.communications) partes.push(t.communications + (t.communications === 1 ? ' e-mail pendente' : ' e-mails pendentes'));
  const titulo = 'Resumo de ' + dataBr(r.date) + (partes.length ? ': ' + partes.join(' · ') : '');
  const corpo =
    p('Bom dia, ' + esc(String(x.name || '').split(' ')[0]) + '!') +
    (partes.length ? '' : p('Nada pendente para hoje.')) +
    lista('Atrasadas', x.overdue || [], (i) => '<b>' + esc(i.company) + '</b>: ' + esc(i.task) + ' <span style="color:#b42318">(desde ' + dataBr(i.date) + ')</span>' + (prioridade[i.priority] || '')) +
    lista('Para hoje', x.today || [], (i) => '<b>' + esc(i.company) + '</b>: ' + esc(i.task) + (prioridade[i.priority] || '')) +
    lista('Itens de checklist vencidos', x.checklist || [], (i) => '<b>' + esc(i.company) + '</b>: ' + esc(i.item) + ' (venceu em ' + dataBr(i.due) + ')') +
    lista('E-mails de clientes para tratar', x.communications || [], (i) => '<b>' + esc(i.company) + '</b>: ' + i.count) +
    botao(link, 'Abrir Tarefas');
  const html = layout(titulo, corpo, 'Você recebe este resumo nos dias úteis. Para parar, desligue "Resumo diário" em Minha conta.');
  return { json: { para: x.name ? String(x.name).replace(/[<>",]/g, '') + ' <' + x.email + '>' : x.email, assunto: titulo, html } };
});
`;
  const nos = [
    no(f, "Dias úteis, 7h30", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 300], { rule: { interval: [{ field: "cronExpression", expression: "30 7 * * 1-5" }] } }),
    configuracao(f, [220, 300], [["sistema", SISTEMA], ...CAMPOS_ENVIO]),
    ...c.nos,
    no(f, "Montar e-mails", "n8n-nodes-base.code", 2, [1100, 300], { mode: "runOnceForAllItems", language: "javaScript", jsCode: codigo }),
    enviarEmail(f, "Enviar resumo", [1320, 300]),
  ];
  return fluxo("Fintria — Resumo diário", nos, {
    "Dias úteis, 7h30": [["Configuração"]],
    Configuração: [[c.nomes[0]]],
    ...c.ligacoes,
    [c.nomes[2]]: [["Montar e-mails"]],
    "Montar e-mails": [["Enviar resumo"]],
  });
}

// ======================================================== 3. Caixa de recebimento ===
function fluxoCaixa() {
  const f = "caixa";
  const preparar = String.raw`// Normaliza o e-mail (Gmail ou IMAP) e guarda os anexos para os próximos passos.
const m = $json;
const enderecos = (x) => (x ? (Array.isArray(x) ? x : [x]).flatMap((a) => (a && a.value ? a.value.map((v) => v.address) : [typeof a === 'string' ? a : a && a.text])).filter(Boolean) : []);
const cabecalho = (k) => {
  const h = m.headers || {};
  const v = h[k] ?? h[k.toLowerCase()];
  return v ? String(Array.isArray(v) ? v.join(', ') : v).replace(/^[^:]+:\s*/, '') : '';
};
const de = m.from && m.from.value ? m.from.value[0] : null;
const remetente = de ? de.address : String(m.from || '').match(/[^\s<>]+@[^\s<>]+/)?.[0] || '';
const para = [...enderecos(m.to), ...enderecos(m.cc), cabecalho('delivered-to'), cabecalho('x-original-to')].filter(Boolean);
const textoHtml = (h) => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
return {
  json: {
    email: {
      gmailId: m.id || null,
      to: [...new Set(para)],
      from: remetente,
      fromName: de ? de.name || '' : '',
      subject: m.subject || '',
      text: m.text || m.textPlain || textoHtml(m.html || m.textHtml),
      receivedAt: m.date || new Date().toISOString(),
      messageId: m.messageId || cabecalho('message-id') || m.id || '',
    },
  },
  binary: $input.item.binary,
};
`;
  const separar = String.raw`// Um item por anexo, já com a pasta do Drive. Sem anexos: um item "semAnexos".
const empresa = $('Procurar empresa: enviar').first().json;
const cfg = $('Configuração').first().json;
const binarios = $('Preparar e-mail').first().binary || {};
const pastaEmpresa = String(empresa.driveUrl || '').match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1];
const pasta = empresa.inboxFolder || pastaEmpresa || cfg.pastaRecebidos || 'root';
const itens = Object.keys(binarios).map((k) => ({
  json: { pasta, nome: binarios[k].fileName || k, tamanho: Number(binarios[k].fileSize) || null, tipo: binarios[k].mimeType || '' },
  binary: { data: binarios[k] },
}));
return itens.length ? itens : [{ json: { semAnexos: true } }];
`;
  const montar = String.raw`// Junta os links do Drive (se houver) e monta a comunicação.
const e = $('Preparar e-mail').first().json.email;
const anexos = $input.all().filter((i) => i.json.id).map((i) => ({
  name: i.json.name,
  url: i.json.webViewLink || 'https://drive.google.com/file/d/' + i.json.id + '/view',
  size: Number(i.json.size) || null,
  mimeType: i.json.mimeType || '',
}));
return [{ json: { comunicacao: { action: 'communication', to: e.to, from: e.fromName ? e.fromName + ' <' + e.from + '>' : e.from, fromName: e.fromName, subject: e.subject, text: e.text, receivedAt: e.receivedAt, messageId: e.messageId, attachments: anexos } } }];
`;
  const lookup = chamada(f, "Procurar empresa", 880, 300, "{ action: 'lookup', to: $('Preparar e-mail').first().json.email.to, from: $('Preparar e-mail').first().json.email.from }");
  const registrar = chamada(f, "Registrar", 2200, 300, "$json.comunicacao");
  const nos = [
    no(
      f,
      "Novo e-mail na caixa",
      "n8n-nodes-base.gmailTrigger",
      1.2,
      [0, 300],
      { pollTimes: { item: [{ mode: "everyMinute" }] }, simple: false, filters: { q: "-from:me" }, options: { downloadAttachments: true } },
      // Lê todos os e-mails novos (lidos ou não): o gatilho não repete e o sistema ignora repetidos.
      // -from:me: o que a própria conta enviou (inclusive avisos do sistema) não entra.
      { notes: "Credencial: Gmail da caixa lida (a geral, que recebe cópia das outras)", notesInFlow: true },
    ),
    configuracao(f, [220, 300], [["sistema", SISTEMA], ["pastaRecebidos", ""], ["marcarComoLido", "não"]], true),
    no(f, "Um e-mail por vez", "n8n-nodes-base.splitInBatches", 3, [440, 300], { options: {} }),
    no(f, "Preparar e-mail", "n8n-nodes-base.code", 2, [660, 300], { mode: "runOnceForEachItem", language: "javaScript", jsCode: preparar }),
    ...lookup.nos,
    // "blocked" também vem true quando o e-mail não é de cliente nem foi para a caixa: passa reto.
    no(f, "Remetente bloqueado?", "n8n-nodes-base.if", 2.2, [1540, 300], {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [{ id: uid(`${f}/if/bloqueado`), leftValue: "={{ $json.blocked === true }}", rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
        combinator: "and",
      },
      looseTypeValidation: true,
      options: {},
    }),
    no(f, "Separar anexos", "n8n-nodes-base.code", 2, [1760, 400], { mode: "runOnceForAllItems", language: "javaScript", jsCode: separar }),
    no(f, "Tem anexos?", "n8n-nodes-base.if", 2.2, [1980, 400], {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [{ id: uid(`${f}/if/anexos`), leftValue: "={{ !$json.semAnexos }}", rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
        combinator: "and",
      },
      looseTypeValidation: true,
      options: {},
    }),
    no(
      f,
      "Salvar anexo no Drive",
      "n8n-nodes-base.googleDrive",
      3,
      [2200, 500],
      {
        name: "={{ $json.nome }}",
        driveId: { __rl: true, mode: "list", value: "My Drive" },
        folderId: { __rl: true, mode: "id", value: "={{ $json.pasta }}" },
        options: {},
      },
      { notes: "Credencial: Google Drive", notesInFlow: true },
    ),
    no(f, "Montar comunicação", "n8n-nodes-base.code", 2, [2420, 400], { mode: "runOnceForAllItems", language: "javaScript", jsCode: montar }),
    ...registrar.nos.map((n) => ({ ...n, position: [n.position[0] + 440, n.position[1] + 100] })),
    no(f, "Marcar como lido?", "n8n-nodes-base.if", 2.2, [3520, 400], {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [{ id: uid(`${f}/if/lido`), leftValue: "={{ /^sim$/i.test(String($('Configuração').first().json.marcarComoLido || '').trim()) }}", rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
        combinator: "and",
      },
      looseTypeValidation: true,
      options: {},
    }),
    no(
      f,
      "Marcar como lido",
      "n8n-nodes-base.gmail",
      2.1,
      [3740, 300],
      { operation: "markAsRead", messageId: "={{ $('Preparar e-mail').first().json.email.gmailId }}" },
      { notes: "Credencial: Gmail da caixa lida", notesInFlow: true },
    ),
  ];
  return fluxo("Fintria — Caixa de recebimento", nos, {
    "Novo e-mail na caixa": [["Configuração"]],
    Configuração: [["Um e-mail por vez"]],
    "Um e-mail por vez": [[], ["Preparar e-mail"]],
    "Preparar e-mail": [[lookup.nomes[0]]],
    ...lookup.ligacoes,
    [lookup.nomes[2]]: [["Remetente bloqueado?"]],
    "Remetente bloqueado?": [["Um e-mail por vez"], ["Separar anexos"]],
    "Separar anexos": [["Tem anexos?"]],
    "Tem anexos?": [["Salvar anexo no Drive"], ["Montar comunicação"]],
    "Salvar anexo no Drive": [["Montar comunicação"]],
    "Montar comunicação": [[registrar.nomes[0]]],
    ...registrar.ligacoes,
    [registrar.nomes[2]]: [["Marcar como lido?"]],
    "Marcar como lido?": [["Marcar como lido"], ["Um e-mail por vez"]],
    "Marcar como lido": [["Um e-mail por vez"]],
  });
}

// ===================================================== 4. Reenviar avisos (opcional) ===
function fluxoReenviar() {
  const f = "reenviar";
  const c = chamada(f, "Reenviar", 440, 300, '{ action: "flush" }');
  return fluxo("Fintria — Reenviar avisos da fila", [
    no(f, "A cada 15 minutos", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 300], { rule: { interval: [{ field: "minutes", minutesInterval: 15 }] } }),
    configuracao(f, [220, 300], [["sistema", SISTEMA]]),
    ...c.nos,
  ], { "A cada 15 minutos": [["Configuração"]], Configuração: [[c.nomes[0]]], ...c.ligacoes });
}

// ====================================================== 5. Lembretes de tempo ===
// A cada 15 minutos nos dias úteis: o sistema envia os avisos no navegador (Web Push) e
// devolve os e-mails de "fechar o dia" de quem pediu esse lembrete por e-mail.
function fluxoLembretes() {
  const f = "lembretes";
  const c = chamada(f, "Lembretes", 440, 300, '{ action: "reminders" }');
  const codigo = String.raw`// Um e-mail por pessoa que pediu o lembrete de fechar o dia por e-mail.
${PECAS_EMAIL}
const r = $input.first().json;
const cfg = $('Configuração').first().json;
const horas = (s) => { const m = Math.round(Number(s || 0) / 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
return (r.emails || []).filter((x) => x.to).map((x) => {
  const link = /^https?:\/\//.test(x.link || '') ? x.link : cfg.sistema.replace(/\/$/, '') + '/#/m/tarefas/fechar';
  const titulo = 'Fechar o dia: ' + horas(x.registered) + ' de ' + horas(x.daily) + ' registradas';
  const corpo =
    p('Olá, ' + esc(String(x.name || '').split(' ')[0]) + '!') +
    p('Hoje (' + dataBr(x.date) + ') você registrou <b>' + horas(x.registered) + '</b> de uma jornada de referência de <b>' + horas(x.daily) + '</b>.') +
    p('Na tela "Fechar o dia" já estão as sugestões da sua Agenda e das tarefas que você concluiu: é só conferir e lançar.') +
    botao(link, 'Fechar o dia');
  const html = layout(titulo, corpo, 'Você recebe este lembrete porque ligou "Fechar o dia (por e-mail)" em Minha conta › Lembretes de tempo.');
  return { json: { para: x.name ? String(x.name).replace(/[<>",]/g, '') + ' <' + x.to + '>' : x.to, assunto: titulo, html } };
});
`;
  const nos = [
    no(f, "A cada 15 min (dias úteis)", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 300], { rule: { interval: [{ field: "cronExpression", expression: "*/15 7-21 * * 1-5" }] } }),
    configuracao(f, [220, 300], [["sistema", SISTEMA], ...CAMPOS_ENVIO]),
    ...c.nos,
    no(f, "Montar e-mails", "n8n-nodes-base.code", 2, [1100, 300], { mode: "runOnceForAllItems", language: "javaScript", jsCode: codigo }),
    enviarEmail(f, "Enviar lembrete", [1320, 300]),
  ];
  return fluxo("Fintria — Lembretes de tempo", nos, {
    "A cada 15 min (dias úteis)": [["Configuração"]],
    Configuração: [[c.nomes[0]]],
    ...c.ligacoes,
    [c.nomes[2]]: [["Montar e-mails"]],
    "Montar e-mails": [["Enviar lembrete"]],
  });
}

// ====================================================== 6. Formulário de contato ===
// O formulário do site envia (POST, JSON ou formulário) para o endereço deste Webhook; o fluxo
// cria o lead no CRM. Campos aceitos: empresa, nome, email, telefone, segmento, mensagem.
function fluxoContato() {
  const f = "contato";
  const corpo = "{ action: 'lead', armadilha: String($json.body.website || '').slice(0, 200), lead: { name: String($json.body.empresa || $json.body.nome || '').slice(0, 200), contactName: String($json.body.nome || '').slice(0, 160), email: String($json.body.email || '').slice(0, 254), phone: String($json.body.telefone || ''), segment: String($json.body.segmento || '').slice(0, 120), notes: String($json.body.mensagem || '').slice(0, 4000) } }";
  const c = chamada(f, "Criar lead", 440, 300, corpo);
  return fluxo("Fintria — Formulário de contato (CRM)", [
    no(f, "Formulário recebido", "n8n-nodes-base.webhook", 2, [0, 300], { httpMethod: "POST", path: "fintria-contato", responseMode: "onReceived", options: {} }, { webhookId: uid(`${f}/webhook`) }),
    configuracao(f, [220, 300], [["sistema", SISTEMA]], true),
    ...c.nos,
  ], { "Formulário recebido": [["Configuração"]], Configuração: [[c.nomes[0]]], ...c.ligacoes });
}

// ================================================= 7. Pasta do cliente no Drive ===
// De hora em hora, das 8h às 18h em dias úteis: pede ao sistema as empresas com ficha de handoff enviada e sem pasta, cria
// a pasta do cliente (dentro de pastaClientes) com as subpastas e devolve os ids. A subpasta
// "10 - Recebidos por e-mail" passa a receber os anexos da caixa de recebimento (fluxo 3).
function fluxoPastas() {
  const f = "pastas";
  const pedir = chamada(f, "Pedir pastas", 440, 300, '{ action: "driveJobs" }');
  const gravar = chamada(f, "Gravar pasta", 2420, 300, "$json.retorno");
  const subpastas = String.raw`// Uma subpasta por item (lista separada por ";" na Configuração).
const raiz = $input.first().json.id;
return String($('Configuração').first().json.subpastas || '').split(';').map((x) => x.trim()).filter(Boolean)
  .map((nome) => ({ json: { nome, pai: raiz } }));
`;
  const retorno = String.raw`// Devolve ao sistema a pasta do cliente e a subpasta dos anexos recebidos por e-mail.
const cfg = $('Configuração').first().json;
const nomes = $('Listar subpastas').all().map((i) => i.json.nome);
const criadas = $input.all();
const k = nomes.indexOf(String(cfg.subpastaRecebidos || '').trim());
return [{ json: { retorno: { action: 'driveDone', company: $('Uma empresa por vez').first().json.companyId, root: $('Criar pasta do cliente').first().json.id, inbox: k >= 0 && criadas[k] ? criadas[k].json.id : null } } }];
`;
  const pasta = (name, pos, nome, pai) =>
    no(
      f,
      name,
      "n8n-nodes-base.googleDrive",
      3,
      pos,
      { resource: "folder", name: nome, driveId: { __rl: true, mode: "list", value: "My Drive" }, folderId: { __rl: true, mode: "id", value: pai }, options: {} },
      { notes: "Credencial: Google Drive", notesInFlow: true },
    );
  const nos = [
    no(f, "De hora em hora (dias úteis)", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 300], { rule: { interval: [{ field: "cronExpression", expression: "0 8-18 * * 1-5" }] } }),
    configuracao(f, [220, 300], [
      ["sistema", SISTEMA],
      ["pastaClientes", ""],
      ["subpastas", "00 - Administrativo;01 - Contrato e Comercial;02 - Implantação e Onboarding;03 - Financeiro Operacional;04 - Bancos e Extratos;05 - Fiscal e Documentos;06 - Relatórios Gerenciais;07 - Reuniões e Atas;08 - Estratégico;09 - Encerrados / Arquivados;" + "10 - Recebidos por e-mail"],
      ["subpastaRecebidos", "10 - Recebidos por e-mail"],
    ]),
    ...pedir.nos,
    no(f, "Separar empresas", "n8n-nodes-base.code", 2, [1100, 300], { mode: "runOnceForAllItems", language: "javaScript", jsCode: "return ($input.first().json.jobs || []).map((j) => ({ json: j }));" }),
    no(f, "Uma empresa por vez", "n8n-nodes-base.splitInBatches", 3, [1320, 300], { options: {} }),
    pasta("Criar pasta do cliente", [1540, 400], "={{ $json.folderName }}", "={{ $('Configuração').first().json.pastaClientes || 'root' }}"),
    no(f, "Listar subpastas", "n8n-nodes-base.code", 2, [1760, 400], { mode: "runOnceForAllItems", language: "javaScript", jsCode: subpastas }),
    pasta("Criar subpasta", [1980, 400], "={{ $json.nome }}", "={{ $json.pai }}"),
    no(f, "Montar retorno", "n8n-nodes-base.code", 2, [2200, 400], { mode: "runOnceForAllItems", language: "javaScript", jsCode: retorno }),
    ...gravar.nos.map((n) => ({ ...n, position: [n.position[0], n.position[1] + 100] })),
  ];
  return fluxo("Fintria — Pasta do cliente no Drive", nos, {
    "De hora em hora (dias úteis)": [["Configuração"]],
    Configuração: [[pedir.nomes[0]]],
    ...pedir.ligacoes,
    [pedir.nomes[2]]: [["Separar empresas"]],
    "Separar empresas": [["Uma empresa por vez"]],
    "Uma empresa por vez": [[], ["Criar pasta do cliente"]],
    "Criar pasta do cliente": [["Listar subpastas"]],
    "Listar subpastas": [["Criar subpasta"]],
    "Criar subpasta": [["Montar retorno"]],
    "Montar retorno": [[gravar.nomes[0]]],
    ...gravar.ligacoes,
    [gravar.nomes[2]]: [["Uma empresa por vez"]],
  });
}

// Nome do arquivo → texto do JSON (também usado pelo teste que confere se n8n/ está em dia).
export function gerarFluxos() {
  const fluxos = {
    "1-avisos-e-mensagens.json": fluxoAvisos(),
    "2-resumo-diario.json": fluxoResumo(),
    "3-caixa-de-recebimento.json": fluxoCaixa(),
    "4-reenviar-avisos.json": fluxoReenviar(),
    "5-lembretes-de-tempo.json": fluxoLembretes(),
    "6-formulario-de-contato.json": fluxoContato(),
    "7-pasta-do-cliente.json": fluxoPastas(),
  };
  return Object.fromEntries(Object.entries(fluxos).map(([nome, f]) => [nome, `${JSON.stringify(f, null, 2)}\n`]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(PASTA, { recursive: true });
  const arquivos = gerarFluxos();
  for (const [nome, texto] of Object.entries(arquivos)) writeFileSync(new URL(nome, PASTA), texto);
  console.log(`Fluxos gerados em n8n/: ${Object.keys(arquivos).join(", ")}`);
}
