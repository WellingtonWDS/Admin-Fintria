// Fase 16 — cobrança de documentos e relatório mensal ao cliente (usado no servidor e na tela).
import { partesBrasil } from "./tempo.js";
import { somarDias } from "./tarefas.js";

export const LEMBRETES_MAX = 4; // lembretes por pedido, além do primeiro e-mail
export const LEMBRETE_DIAS_UTEIS = 2; // intervalo entre lembretes

// Próximo dia útil para lembrete, contando a partir de "de" (AAAA-MM-DD).
export function proximoLembrete(cal, de, dias = LEMBRETE_DIAS_UTEIS) {
  let d = de;
  for (let n = 0; n < dias; ) {
    d = somarDias(d, 1);
    if (cal.util(d)) n++;
  }
  return d;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const nomeMes = (mes) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
const dataBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Texto pronto para colar no WhatsApp (pedido ou lembrete n ≥ 1). O *negrito* é do WhatsApp.
export function textoWhatsapp({ contato, empresa, item, mensagem, endereco, lembrete = 0, pedidoEm, remetente }) {
  const ola = contato ? `Olá, ${contato.split(" ")[0]}! Tudo bem?` : "Olá! Tudo bem?";
  const linhas = [ola, ""];
  if (lembrete > 0) linhas.push(`Passando para lembrar do documento que pedimos${pedidoEm ? ` em ${dataBr(pedidoEm.slice(0, 10))}` : ""} para a *${empresa}*:`);
  else linhas.push(`Para seguirmos com as rotinas da *${empresa}*, precisamos do seguinte documento:`);
  linhas.push("", `📄 *${item}*`);
  if (mensagem) linhas.push("", mensagem);
  linhas.push("", endereco ? `Pode enviar por aqui mesmo ou por e-mail para ${endereco}.` : "Pode enviar por aqui mesmo ou responder o nosso e-mail.");
  linhas.push("", "Obrigado!", remetente ? `${remetente} — Fintria` : "Equipe Fintria");
  return linhas.join("\n");
}

// Dia em que o documento chegou (Brasília): o do anexo, quando a equipe confirmou um e-mail
// ("closedHow" email); senão, o dia em que marcou "Já recebi". Aberto ou cancelado: null.
export function recebidoEm(p) {
  if (!p.closedAt || p.closedHow === "cancelado") return null;
  return partesBrasil(p.closedHow === "email" && p.attachmentAt ? p.attachmentAt : p.closedAt).data;
}

// Liga cada ocorrência aos pedidos de documento dela (cancelados não contam) e marca:
//  aguardandoCliente — há pedido em aberto; anexoChegou — chegou e-mail com anexo (conferir);
//  atrasoCliente — passou do dia previsto (feita depois ou ainda aberta), havia pedido feito até
//  o dia previsto e o documento só chegou depois dele (ou ainda não chegou).
export function marcarPedidos(itens, pedidos) {
  const porTarefa = new Map();
  for (const p of pedidos) {
    if (p.closedHow === "cancelado") continue;
    const k = `${p.c}|${p.r}|${p.k}`;
    if (!porTarefa.has(k)) porTarefa.set(k, []);
    porTarefa.get(k).push(p);
  }
  for (const i of itens) {
    const lista = porTarefa.get(`${i.empresaId}|${i.rotinaId}|${i.chave}`) || [];
    i.pedidos = lista;
    i.aguardandoCliente = lista.some((p) => !p.closedAt);
    i.anexoChegou = lista.some((p) => !p.closedAt && p.attachmentAt);
    const atrasada = i.situacao === "atrasada" || (i.situacao === "feita" && partesBrasil(i.feitaEm).data > i.data);
    i.atrasoCliente =
      atrasada && lista.some((p) => partesBrasil(p.requestedAt).data <= i.data && (!recebidoEm(p) || recebidoEm(p) > i.data));
  }
  return itens;
}

// Resumo do mês para o cliente. itens: ocorrências do mês já marcadas (marcarPedidos);
// pedidos: pedidos da empresa (para as pendências).
export function resumoMensal(itens, pedidos, mes) {
  const porTarefa = new Map();
  let feitas = 0;
  let noPrazo = 0;
  let atrasoCliente = 0;
  let abertas = 0;
  for (const i of itens) {
    if (!porTarefa.has(i.nome)) porTarefa.set(i.nome, { nome: i.nome, total: 0, feitas: 0, noPrazo: 0 });
    const g = porTarefa.get(i.nome);
    g.total++;
    if (i.situacao === "feita") {
      feitas++;
      g.feitas++;
      if (partesBrasil(i.feitaEm).data <= i.data) {
        noPrazo++;
        g.noPrazo++;
      }
    } else abertas++;
    if (i.atrasoCliente) atrasoCliente++;
  }
  const fimMes = somarDias(`${mes}-01`, 40).slice(0, 7) + "-01";
  const pendencias = pedidos
    .filter((p) => p.closedHow !== "cancelado" && partesBrasil(p.requestedAt).data < fimMes && (!recebidoEm(p) || recebidoEm(p) >= `${mes}-01`))
    .map((p) => ({ item: p.item, pedidoEm: partesBrasil(p.requestedAt).data, recebidoEm: recebidoEm(p), lembretes: p.reminders }));
  return {
    mes,
    total: itens.length,
    feitas,
    noPrazo,
    abertas,
    atrasoCliente,
    tarefas: [...porTarefa.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    pendencias,
  };
}
