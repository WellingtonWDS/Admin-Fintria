// CRM: etapas do funil, validação dos leads e das atividades e os indicadores.
// Comum ao navegador e ao servidor.
import { cnpjValido, cpfValido } from "./empresas.js";
import { ErroProposta, emailValido, texto } from "./propostas.js";
import { hojeBrasil } from "./tarefas.js";

export const ETAPAS_CRM = [
  ["novo", "Novo"],
  ["qualificado", "Qualificado"],
  ["reuniao", "Reunião"],
  ["proposta", "Proposta enviada"],
  ["negociacao", "Negociação"],
  ["ganho", "Ganho"],
  ["perdido", "Perdido"],
];
export const ORIGENS_LEAD = [
  ["indicacao", "Indicação"],
  ["contador", "Contador parceiro"],
  ["site", "Site"],
  ["formulario", "Formulário de contato"],
  ["instagram", "Instagram"],
  ["linkedin", "LinkedIn"],
  ["evento", "Evento"],
  ["outro", "Outro"],
];
export const TIPOS_ATIVIDADE = [
  ["ligacao", "Ligação"],
  ["reuniao", "Reunião"],
  ["email", "E-mail"],
  ["retorno", "Retorno"],
  ["outro", "Outro"],
];
// Funil em sequência (perdido fica fora).
const ORDEM = ETAPAS_CRM.slice(0, 6).map(([k]) => k);
export const ordemEtapa = (k) => ORDEM.indexOf(k);
export const nomeDe = (lista, k) => lista.find(([x]) => x === k)?.[1] || k;

const falha = (m) => {
  throw new ErroProposta(m);
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function valor(v, rotulo) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) falha(`${rotulo}: valor inválido.`);
  return Math.round(n * 100) / 100;
}

// Dados do lead (o que a equipe edita e o que chega pelo formulário de contato).
export function validarLead(l, { origemPadrao = "outro" } = {}) {
  if (!l || typeof l !== "object" || Array.isArray(l)) falha("Dados do lead inválidos.");
  const documento = String(l.document ?? "").replace(/\D/g, "");
  if (documento && !(documento.length === 11 ? cpfValido(documento) : documento.length === 14 && cnpjValido(documento))) falha("CNPJ ou CPF inválido. Confira os números.");
  const telefone = String(l.phone ?? "").replace(/\D/g, "");
  if (telefone && (telefone.length < 10 || telefone.length > 13)) falha("Telefone inválido (informe o DDD).");
  const source = l.source === undefined || l.source === null || l.source === "" ? origemPadrao : l.source;
  if (!ORIGENS_LEAD.some(([k]) => k === source)) falha("Origem inválida.");
  const ownerId = l.ownerId === null || l.ownerId === undefined || l.ownerId === "" ? null : String(l.ownerId);
  if (ownerId && !UUID.test(ownerId)) falha("Responsável inválido.");
  return {
    name: texto(l.name, 200, "Empresa ou nome do cliente", { obrigatorio: true }),
    contactName: texto(l.contactName, 160, "Nome do contato"),
    email: emailValido(l.email, "E-mail"),
    phone: telefone,
    document: documento,
    source,
    segment: texto(l.segment, 120, "Nicho"),
    revenue: valor(l.revenue, "Faturamento estimado"),
    value: valor(l.value, "Valor estimado"),
    ownerId: ownerId?.toLowerCase() ?? null,
    notes: texto(l.notes, 4000, "Observações", { linhas: true }),
  };
}

// Atividade: tipo, descrição, data e hora (de Brasília, opcional) e responsável.
export function validarAtividade(a) {
  if (!a || typeof a !== "object") falha("Atividade inválida.");
  if (!TIPOS_ATIVIDADE.some(([k]) => k === a.kind)) falha("Tipo de atividade inválido.");
  const due = a.due === null || a.due === undefined || a.due === "" ? null : String(a.due);
  if (due && !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(due)) falha("Data e hora inválidas.");
  const ownerId = a.ownerId ? String(a.ownerId) : null;
  if (ownerId && !UUID.test(ownerId)) falha("Responsável inválido.");
  if (due && !ownerId) falha("Escolha o responsável da atividade com data.");
  const description = texto(a.description, 2000, "Descrição", { linhas: true });
  if (!description && !due) falha("Descreva a atividade ou informe a data.");
  return { kind: a.kind, description, due, ownerId: ownerId?.toLowerCase() ?? null };
}

const diaDe = (iso) => hojeBrasil(new Date(iso));

// Indicadores dos leads criados no período (datas de Brasília, inclusive).
export function indicadoresCrm(leads, de, ate) {
  const doPeriodo = leads.filter((l) => {
    const d = diaDe(l.createdAt);
    return d >= de && d <= ate;
  });
  // Etapa mais adiantada a que o lead chegou (passar por "Proposta" conta também as anteriores).
  const alcance = (l) => Math.max(0, ...(l.reached || [l.stage]).map(ordemEtapa));
  const total = doPeriodo.length;
  const porEtapa = ORDEM.map((etapa, i) => {
    const n = doPeriodo.filter((l) => alcance(l) >= i).length;
    return { etapa, n, pct: total ? (n / total) * 100 : 0 };
  });
  const porOrigem = ORIGENS_LEAD.map(([origem]) => {
    const da = doPeriodo.filter((l) => l.source === origem);
    const ganhos = da.filter((l) => l.stage === "ganho").length;
    return { origem, total: da.length, ganhos, pct: da.length ? (ganhos / da.length) * 100 : 0 };
  }).filter((x) => x.total);
  const ganhos = doPeriodo.filter((l) => l.stage === "ganho" && l.closedAt);
  const dias = ganhos.map((l) => (new Date(l.closedAt) - new Date(l.createdAt)) / 86400000);
  // Situação atual (não depende do período).
  const emNegociacao = leads.filter((l) => ["proposta", "negociacao"].includes(l.stage));
  return {
    total,
    ganhos: ganhos.length,
    perdidos: doPeriodo.filter((l) => l.stage === "perdido").length,
    conversaoPct: total ? (ganhos.length / total) * 100 : 0,
    porEtapa,
    porOrigem,
    tempoMedioDias: dias.length ? dias.reduce((s, x) => s + x, 0) / dias.length : null,
    valorEmNegociacao: emNegociacao.reduce((s, l) => s + (Number(l.value) || 0), 0),
    emNegociacao: emNegociacao.length,
    // Proposta aberta pelo cliente e ainda sem resposta.
    vistasSemResposta: leads.filter((l) => l.proposal?.status === "enviada" && l.proposal.viewCount > 0),
  };
}
