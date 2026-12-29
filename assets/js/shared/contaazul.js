// Mensalidades da Fintria no Conta Azul (Fase 24): configuração, contrato a lançar e contas a receber.
// Usado no servidor (lançamento e sincronização) e na tela (prévia antes de lançar).
import { somarMeses } from "./datas.js";
import { somarDias } from "./tarefas.js";

export const FORMAS_PAGAMENTO = [
  ["BOLETO_BANCARIO", "Boleto"],
  ["PIX_PAGAMENTO_INSTANTANEO", "Pix"],
  ["COBRANCA_PIX", "Cobrança Pix (Conta Azul)"],
  ["TRANSFERENCIA_BANCARIA", "Transferência bancária"],
  ["DEPOSITO_BANCARIO", "Depósito bancário"],
  ["DEBITO_AUTOMATICO", "Débito automático"],
  ["CARTAO_CREDITO", "Cartão de crédito"],
  ["LINK_PAGAMENTO", "Link de pagamento"],
  ["OUTRO", "Outro"],
];

const id = (v) => (typeof v === "string" && /^[A-Za-z0-9-]{1,64}$/.test(v) ? v : "");
const nome = (v) => (typeof v === "string" ? v.trim().slice(0, 120) : "");

// Configuração única: serviço, forma de pagamento e, opcionais, conta bancária e categoria.
export function validarConfig(doc) {
  const d = doc && typeof doc === "object" ? doc : {};
  const c = {
    serviceId: id(d.serviceId),
    serviceName: nome(d.serviceName),
    paymentType: FORMAS_PAGAMENTO.some(([k]) => k === d.paymentType) ? d.paymentType : "",
    accountId: id(d.accountId),
    accountName: nome(d.accountName),
    categoryId: id(d.categoryId),
    categoryName: nome(d.categoryName),
  };
  if (!c.serviceId) throw new Error("Escolha o serviço do Conta Azul usado na mensalidade.");
  if (!c.paymentType) throw new Error("Escolha a forma de pagamento.");
  return c;
}

// Primeiro vencimento no dia escolhido, a partir do início do contrato (dia 31 em mês curto = último dia).
export function primeiroVencimento(inicio, dia) {
  const [a, m] = inicio.split("-").map(Number);
  const noMes = (ano, mes) => {
    const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    return `${ano}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
  };
  const esteMes = noMes(a, m);
  return esteMes >= inicio ? esteMes : noMes(m === 12 ? a + 1 : a, m === 12 ? 1 : m + 1);
}

const digitos = (v) => String(v || "").replace(/\D/g, "");

// Confere o contrato e monta o resumo mostrado antes de lançar. problemas vazio = pode lançar.
export function resumoDoLancamento(info, config) {
  const doc = info?.doc || {};
  const cliente = doc.client || {};
  const t = doc.terms || {};
  const problemas = [];
  if (info?.link) problemas.push(info.link.pending ? "Há um lançamento deste contrato interrompido: confira no Conta Azul." : "Este contrato já foi lançado no Conta Azul.");
  if (info?.status !== "assinado") problemas.push("Só contrato assinado pode ser lançado.");
  if (t.billing === "projeto") problemas.push("Contrato de projeto não tem mensalidade: lance as parcelas no Conta Azul.");
  const documento = digitos(cliente.document);
  if (!(documento.length === 14 || documento.length === 11)) problemas.push("O contrato está sem CNPJ ou CPF do cliente.");
  const valor = Number(info?.currentAmount);
  if (!(valor > 0)) problemas.push("O contrato está sem valor de mensalidade.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.startDate || "")) problemas.push("O contrato está sem data de início.");
  const dia = Number.isInteger(t.dueDay) && t.dueDay >= 1 && t.dueDay <= 31 ? t.dueDay : null;
  if (!dia) problemas.push("O contrato está sem dia de vencimento.");
  let cfg = null;
  try {
    cfg = validarConfig(config);
  } catch (e) {
    problemas.push(e.message);
  }
  const inicio = t.startDate || null;
  const primeiro = inicio && dia ? primeiroVencimento(inicio, dia) : null;
  // Não impede: o contrato pode ter começado antes de usar o Conta Azul.
  const avisos = primeiro && info?.today && primeiro < info.today
    ? [`O primeiro vencimento (${primeiro.split("-").reverse().join("/")}) já passou: o Conta Azul vai criar as parcelas desde ele. As que já foram pagas precisam de baixa lá.`]
    : [];
  const meses = Number.isInteger(t.termMonths) && t.termMonths > 0 ? t.termMonths : 12;
  return {
    problemas,
    avisos,
    cliente: cliente.legalName || cliente.tradeName || "",
    documento,
    pessoaFisica: documento.length === 11,
    valor,
    dia,
    inicio,
    fim: inicio ? somarDias(somarMeses(inicio, meses), -1) : null,
    primeiro,
    numero: info?.number,
    config: cfg,
  };
}

// Corpo do POST /v1/pessoas (cliente novo no Conta Azul).
export function pessoaParaContaAzul(doc) {
  const c = doc.client || {};
  const d = digitos(c.document);
  const pf = d.length === 11;
  const e = c.address || {};
  return {
    nome: (c.legalName || c.tradeName || "").slice(0, 200),
    ...(c.tradeName && !pf ? { nome_fantasia: c.tradeName.slice(0, 200) } : {}),
    tipo_pessoa: pf ? "Física" : "Jurídica",
    ...(pf ? { cpf: d } : { cnpj: d }),
    ...(c.email ? { email: c.email } : {}),
    perfis: [{ tipo_perfil: "Cliente" }],
    ...(e.cep && e.city
      ? { enderecos: [{ cep: e.cep, logradouro: e.street || "", numero: e.number || "", complemento: e.complement || "", bairro: e.district || "", cidade: e.city, estado: e.state || "", pais: "Brasil" }] }
      : {}),
  };
}

// Corpo do POST /v1/contratos (venda recorrente mensal) a partir do resumo conferido.
export function contratoParaContaAzul(r, pessoaId, numeroCa) {
  const cfg = r.config;
  return {
    id_cliente: pessoaId,
    ...(cfg.categoryId ? { id_categoria: cfg.categoryId } : {}),
    itens: [{ id: cfg.serviceId, quantidade: 1, valor: r.valor, descricao: `Mensalidade — contrato nº ${r.numero}` }],
    condicao_pagamento: {
      tipo_pagamento: cfg.paymentType,
      dia_vencimento: r.dia,
      primeira_data_vencimento: r.primeiro,
      ...(cfg.accountId ? { id_conta_financeira: cfg.accountId } : {}),
    },
    termos: {
      numero: numeroCa,
      data_inicio: r.inicio,
      data_fim: r.fim,
      tipo_expiracao: "DATA",
      tipo_frequencia: "MENSAL",
      intervalo_frequencia: 1,
      dia_emissao_venda: r.dia,
    },
    observacoes: `Lançado pelo Fintria Admin (contrato nº ${r.numero}).`,
  };
}

// Item de GET /v1/financeiro/contas-a-receber → linha guardada no sistema.
export const parcelaDoCa = (x) => ({
  id: String(x?.id || ""),
  personId: x?.cliente?.id || null,
  personName: x?.cliente?.nome || "",
  description: x?.descricao || "",
  dueOn: /^\d{4}-\d{2}-\d{2}$/.test(x?.data_vencimento || "") ? x.data_vencimento : null,
  total: Number(x?.total) || 0,
  paid: Number(x?.pago) || 0,
  open: Number(x?.nao_pago) || 0,
  status: String(x?.status_traduzido || x?.status || ""),
});
