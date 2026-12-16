// Propostas comerciais: validação dos dados e cálculo dos preços oferecidos.
// Comum ao navegador (cálculo ao vivo) e ao servidor (recalcula antes de gravar e ao enviar).
import { REGIMES, TIPOS, cnpjValido, cpfValido, normalizarDocumento } from "./empresas.js";
import { analisarPreco, calcularPlanos, precoImplantacao } from "./precificacao.js";
import { isoValida, somarDias } from "./tarefas.js";

export const SITUACOES_PROPOSTA = [
  ["rascunho", "Rascunho"],
  ["enviada", "Enviada"],
  ["aceita", "Aceita"],
  ["recusada", "Recusada"],
  ["cancelada", "Cancelada"],
];
export const VALIDADE_PADRAO_DIAS = 15;

class ErroProposta extends Error {}
const falha = (m) => {
  throw new ErroProposta(m);
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[a-z0-9_-]{1,40}$/;

export function texto(v, max, rotulo, { obrigatorio = false, linhas = false } = {}) {
  if (v === null || v === undefined) v = "";
  if (typeof v !== "string") falha(`${rotulo}: valor inválido.`);
  let t = v.trim();
  if (!linhas) t = t.replace(/\s+/g, " ");
  else t = t.replace(/\r\n?/g, "\n");
  if (obrigatorio && !t) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) falha(`${rotulo}: até ${max} caracteres.`);
  return t;
}
export function emailValido(v, rotulo, obrigatorio = false) {
  const t = texto(v, 254, rotulo, { obrigatorio }).toLowerCase();
  if (t && !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(t)) falha(`${rotulo}: e-mail inválido.`);
  return t;
}
export function uuidOuNulo(v, rotulo) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !UUID.test(v)) falha(`${rotulo} inválida.`);
  return v.toLowerCase();
}
export function dataValida(v, rotulo, obrigatorio = true) {
  if (!obrigatorio && (v === null || v === undefined || v === "")) return null;
  if (!isoValida(v)) falha(`${rotulo}: data inválida.`);
  return v;
}

// Cliente: na proposta só o nome é obrigatório; o contrato pede mais (ver contratos.js).
export function validarCliente(c, { exigirDocumento = false } = {}) {
  if (!c || typeof c !== "object" || Array.isArray(c)) falha("Dados do cliente inválidos.");
  const kind = TIPOS.some(([k]) => k === c.kind) ? c.kind : falha("Tipo de cliente inválido.");
  let document = normalizarDocumento(kind, c.document);
  if (document) {
    if (kind === "pj" && !cnpjValido(document)) falha("CNPJ inválido. Confira os números.");
    if (kind === "pf" && !cpfValido(document)) falha("CPF inválido. Confira os números.");
    if (kind === "estrangeira") document = texto(document, 40, "Identificação");
  } else if (exigirDocumento && kind !== "estrangeira") falha(kind === "pj" ? "Informe o CNPJ do cliente." : "Informe o CPF do cliente.");
  const telefone = String(c.phone ?? "").replace(/\D/g, "");
  if (telefone && (telefone.length < 10 || telefone.length > 13)) falha("Telefone inválido (informe o DDD).");
  const regime = c.taxRegime === null || c.taxRegime === undefined || c.taxRegime === "" ? null : c.taxRegime;
  if (regime !== null && !REGIMES.some(([k]) => k === regime)) falha("Regime tributário inválido.");
  return {
    kind,
    document,
    legalName: texto(c.legalName, 200, kind === "pf" ? "Nome do cliente" : "Razão social ou nome do cliente", { obrigatorio: true }),
    tradeName: texto(c.tradeName, 200, "Nome fantasia"),
    contactName: texto(c.contactName, 160, "Nome do contato"),
    email: emailValido(c.email, "E-mail do contato"),
    phone: telefone,
    taxRegime: regime,
    segment: texto(c.segment, 120, "Segmento"),
  };
}

function respostas(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return { regimeId: null, faturamento: null, criterios: {}, extras: [] };
  const regimeId = typeof r.regimeId === "string" && ID.test(r.regimeId) ? r.regimeId : null;
  let faturamento = null;
  if (r.faturamento !== null && r.faturamento !== undefined && r.faturamento !== "") {
    faturamento = Number(r.faturamento);
    if (!Number.isFinite(faturamento) || faturamento < 0 || faturamento > 1e12) falha("Faturamento médio mensal inválido.");
  }
  const criterios = {};
  const entradas = r.criterios && typeof r.criterios === "object" && !Array.isArray(r.criterios) ? Object.entries(r.criterios) : [];
  if (entradas.length > 60) falha("Respostas inválidas.");
  for (const [k, v] of entradas) {
    if (!ID.test(k) || v === null || v === undefined || v === "") continue;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e9) criterios[k] = v;
    else if (typeof v === "string" && ID.test(v)) criterios[k] = v;
    else falha("Respostas inválidas.");
  }
  const extras = Array.isArray(r.extras) ? r.extras : [];
  if (extras.length > 200 || extras.some((e) => typeof e !== "string" || !ID.test(e))) falha("Extras inválidos.");
  return { regimeId, faturamento, criterios, extras: [...new Set(extras)] };
}

export function propostaVazia(hoje) {
  return {
    client: { kind: "pj", document: "", legalName: "", tradeName: "", contactName: "", email: "", phone: "", taxRegime: null, segment: "" },
    companyId: null,
    tableId: null,
    answers: { regimeId: null, faturamento: null, criterios: {}, extras: [] },
    offers: [],
    validUntil: somarDias(hoje, VALIDADE_PADRAO_DIAS),
    intro: "",
    conditions: "",
    discountPct: null,
    recommendedPlanId: null,
    installments: 1,
  };
}

// Valor com desconto (%), em centavos exatos.
export const comDesconto = (preco, pct) => (pct ? Math.round(preco * (100 - pct)) / 100 : preco);

// Parcelas iguais; a última leva a diferença dos centavos.
export function dividirEmParcelas(total, n) {
  const centavos = Math.round(total * 100);
  const parte = Math.floor(centavos / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? centavos - parte * (n - 1) : parte) / 100);
}

// offers: [{ planId, price, setupPrice }] — nulo = usa o valor calculado (setupPrice 0 = implantação isenta).
export function validarProposta(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) falha("Dados da proposta inválidos.");
  const tableId = uuidOuNulo(p.tableId, "Tabela de preço");
  if (!tableId) falha("Escolha a tabela de preço.");
  const offers = (Array.isArray(p.offers) ? p.offers : []).map((o) => {
    if (!o || typeof o.planId !== "string" || !ID.test(o.planId)) falha("Plano inválido.");
    let price = null;
    if (o.price !== null && o.price !== undefined && o.price !== "") {
      price = Number(o.price);
      if (!Number.isFinite(price) || price <= 0 || price > 10000000) falha("Preço do plano inválido.");
      price = Math.round(price * 100) / 100;
    }
    let setupPrice = null;
    if (o.setupPrice !== null && o.setupPrice !== undefined && o.setupPrice !== "") {
      setupPrice = Number(o.setupPrice);
      if (!Number.isFinite(setupPrice) || setupPrice < 0 || setupPrice > 10000000) falha("Valor de implantação inválido.");
      setupPrice = Math.round(setupPrice * 100) / 100;
    }
    return { planId: o.planId, price, setupPrice };
  });
  if (offers.length > 10 || new Set(offers.map((o) => o.planId)).size !== offers.length) falha("Planos repetidos.");
  let discountPct = null;
  if (p.discountPct !== null && p.discountPct !== undefined && p.discountPct !== "" && Number(p.discountPct) !== 0) {
    discountPct = Number(p.discountPct);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct >= 100) falha("Desconto: informe um percentual entre 0 e 99,99.");
    discountPct = Math.round(discountPct * 100) / 100;
  }
  const installments = p.installments === null || p.installments === undefined || p.installments === "" ? 1 : Number(p.installments);
  if (!Number.isInteger(installments) || installments < 1 || installments > 24) falha("Parcelas: de 1 a 24.");
  const rec = typeof p.recommendedPlanId === "string" && offers.some((o) => o.planId === p.recommendedPlanId) ? p.recommendedPlanId : null;
  return {
    client: validarCliente(p.client),
    companyId: uuidOuNulo(p.companyId, "Empresa"),
    tableId,
    answers: respostas(p.answers),
    offers,
    validUntil: dataValida(p.validUntil, "Validade"),
    intro: texto(p.intro, 4000, "Apresentação", { linhas: true }),
    conditions: texto(p.conditions, 4000, "Condições", { linhas: true }),
    discountPct,
    recommendedPlanId: rec,
    installments,
  };
}

// Preços oferecidos. "public" é o que o cliente vê; "internal" fica só para a equipe.
export function montarOferta(custos, tabela, proposta) {
  const r = calcularPlanos(custos, tabela, proposta.answers);
  const servicos = new Map(tabela.servicos.map((s) => [s.id, s]));
  const extras = new Set(proposta.answers.extras);
  const extrasMensais = tabela.extras.filter((e) => extras.has(e.id) && e.tipo === "mensal").map((e) => e.nome);
  const ofertas = proposta.offers.map((o) => ({ o, p: r.planos.find((x) => x.plano.id === o.planId) })).filter((x) => x.p);
  const publico = [];
  const interno = [];
  const desconto = proposta.discountPct || 0;
  // Recomendado: o escolhido na proposta (se oferecido) ou o da tabela.
  const recId = ofertas.some((x) => x.p.plano.id === proposta.recommendedPlanId) ? proposta.recommendedPlanId : null;
  const parcelas = tabela.modalidade === "projeto" ? proposta.installments || 1 : 1;
  for (const { o, p } of ofertas) {
    const precoCheio = o.price ?? p.preco;
    const preco = comDesconto(precoCheio, desconto);
    const analise = analisarPreco(r.hora, p, preco);
    // A parte em % da mensalidade acompanha o preço oferecido.
    // O desconto vale só para o preço do plano: a implantação segue o preço cheio.
    const implCalculada = precoImplantacao(p.implantacao, precoCheio, tabela.arredondarPara).preco;
    const implantacao = o.setupPrice ?? implCalculada;
    publico.push({
      id: p.plano.id,
      nome: p.plano.nome,
      recomendado: recId ? p.plano.id === recId : p.plano.recomendado,
      servicos: p.plano.servicos.map((s) => servicos.get(s.servicoId)).filter(Boolean).map((s) => ({ nome: s.nome, descricao: s.descricao })),
      extras: extrasMensais,
      preco,
      precoCheio: desconto ? precoCheio : null,
      parcelas: parcelas > 1 ? dividirEmParcelas(preco, parcelas) : null,
      implantacao,
      implantacaoIsenta: implantacao === 0 && implCalculada > 0,
    });
    interno.push({
      id: p.plano.id,
      precoCalculado: p.preco,
      ajustado: preco !== p.preco,
      minutos: p.minutos,
      custo: p.custo,
      margemPct: analise.margemPct,
      horaEfetiva: analise.horaEfetiva,
      situacao: analise.situacao,
      precoMinimo: p.precoMinimo,
      margemMinimaPct: p.minimo.margemPct,
      implantacaoCalculada: implCalculada,
      implantacaoAjustada: o.setupPrice !== null && o.setupPrice !== undefined && o.setupPrice !== implCalculada,
      implantacaoMinutos: p.implantacao.minutos,
      implantacaoCusto: p.implantacao.custo,
    });
  }
  const regime = tabela.regimes.find((x) => x.id === proposta.answers.regimeId);
  return {
    public: {
      planos: publico,
      avulsos: r.avulsos.map((a) => ({ descricao: a.descricao, preco: a.preco })),
      totalAvulsos: r.totalAvulsos,
      regime: regime?.nome || "",
      modalidade: tabela.modalidade || "mensal",
      descontoPct: desconto || null,
    },
    internal: {
      planos: interno,
      horaMinima: r.hora.horaMinima,
      horaVenda: r.hora.horaVenda,
      custoHora: r.hora.custoHora,
      pendentes: r.pendentes,
      foraDasFaixas: r.foraDasFaixas,
    },
  };
}

// Plano que a proposta indica para o contrato: o escolhido pelo cliente, o recomendado ou o primeiro.
export function planoDaProposta(proposta) {
  const planos = proposta.snapshot?.public?.planos || [];
  const id = proposta.decision?.planId;
  return planos.find((p) => p.id === id) || planos.find((p) => p.recomendado) || planos[0] || null;
}

export { ErroProposta };
