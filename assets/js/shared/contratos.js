// Contratos: validação, campos dos modelos ({{cliente.nome}}…), montagem do texto e valores por
// extenso. Comum ao navegador (prévia) e ao servidor (texto final, congelado ao enviar).
import { REGIMES, UFS, empresaVazia, formatarCep, formatarDocumento, normalizarDocumento } from "./empresas.js";
import { formatarMoeda } from "./precificacao.js";
import { dataValida, emailValido, texto, uuidOuNulo, validarCliente } from "./propostas.js";

// Cobrança: mensalidade (serviço contínuo) ou projeto (valor único, em uma ou mais parcelas).
export const COBRANCAS = [
  ["mensal", "Mensal (mensalidade)"],
  ["projeto", "Projeto (valor único)"],
];
export const MAX_PARCELAS = 24;
// Quando vence cada parcela do projeto: na assinatura, depois da aceitação de uma etapa ou numa data.
export const GATILHOS_PARCELA = [
  ["assinatura", "Na assinatura"],
  ["etapa", "Após a aceitação de uma etapa"],
  ["data", "Numa data"],
];
const gatilhoDe = (x) => (GATILHOS_PARCELA.some(([k]) => k === x?.trigger) ? x.trigger : "data");

export const SITUACOES_CONTRATO = [
  ["rascunho", "Rascunho"],
  ["enviado", "Aguardando aceite"],
  ["assinado", "Assinado"],
  ["cancelado", "Cancelado"],
];

class ErroContrato extends Error {}
const falha = (m) => {
  throw new ErroContrato(m);
};
const ID = /^[a-z0-9_-]{1,40}$/;

export function contratoVazio() {
  return {
    proposalId: null,
    companyId: null,
    templateId: null,
    client: {
      kind: "pj",
      document: "",
      legalName: "",
      tradeName: "",
      contactName: "",
      email: "",
      phone: "",
      taxRegime: null,
      segment: "",
      address: { cep: "", street: "", number: "", complement: "", district: "", city: "", state: "" },
    },
    signer: { name: "", email: "" },
    terms: { billing: "mensal", tableId: null, planId: null, planName: "", services: [], monthly: null, setupFee: 0, startDate: null, dueDay: 10, termMonths: 12, installments: [], notes: "" },
  };
}

function numero(v, rotulo, { min = 0, max = 10000000, inteiro = false, nulo = false } = {}) {
  if (nulo && (v === null || v === undefined || v === "")) return null;
  const n = typeof v === "string" ? Number(v.replace(/\./g, "").replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max || (inteiro && !Number.isInteger(n))) falha(`${rotulo}: valor inválido.`);
  return inteiro ? n : Math.round(n * 100) / 100;
}

// Rascunho: só o nome do cliente é obrigatório. Para enviar, ver conferirParaEnvio.
export function validarContrato(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) falha("Dados do contrato inválidos.");
  const base = validarCliente(c.client || {});
  const a = c.client?.address && typeof c.client.address === "object" ? c.client.address : {};
  const cep = String(a.cep ?? "").replace(/\D/g, "");
  if (cep && cep.length !== 8) falha("CEP inválido.");
  const uf = texto(a.state, 2, "UF").toUpperCase();
  if (uf && !UFS.includes(uf)) falha("UF inválida.");
  const t = c.terms && typeof c.terms === "object" ? c.terms : {};
  const servicos = Array.isArray(t.services) ? t.services : [];
  if (servicos.length > 100) falha("Serviços: no máximo 100.");
  const billing = t.billing === "projeto" ? "projeto" : "mensal";
  const parcelas = Array.isArray(t.installments) ? t.installments : [];
  if (parcelas.length > MAX_PARCELAS) falha(`Parcelas: no máximo ${MAX_PARCELAS}.`);
  return {
    proposalId: uuidOuNulo(c.proposalId, "Proposta"),
    companyId: uuidOuNulo(c.companyId, "Empresa"),
    templateId: uuidOuNulo(c.templateId, "Modelo"),
    client: {
      ...base,
      address: {
        cep,
        street: texto(a.street, 200, "Logradouro"),
        number: texto(a.number, 20, "Número"),
        complement: texto(a.complement, 100, "Complemento"),
        district: texto(a.district, 100, "Bairro"),
        city: texto(a.city, 100, "Cidade"),
        state: uf,
      },
    },
    signer: { name: texto(c.signer?.name, 160, "Nome de quem assina"), email: emailValido(c.signer?.email, "E-mail de quem assina") },
    terms: {
      billing,
      tableId: uuidOuNulo(t.tableId, "Tabela de preço"),
      planId: typeof t.planId === "string" && ID.test(t.planId) ? t.planId : null,
      planName: texto(t.planName, 100, "Plano"),
      services: servicos.map((s, i) => texto(s, 300, `Serviço ${i + 1}`)).filter(Boolean),
      monthly: numero(t.monthly, "Mensalidade", { nulo: true }),
      setupFee: numero(t.setupFee ?? 0, "Valor de implantação"),
      startDate: dataValida(t.startDate, "Início", false),
      dueDay: numero(t.dueDay ?? 10, "Dia do vencimento", { min: 1, max: 28, inteiro: true }),
      termMonths: numero(t.termMonths ?? 12, "Prazo", { min: 0, max: 120, inteiro: true }),
      // Só no projeto; vazio = parcela única na data de início.
      installments:
        billing === "projeto"
          ? parcelas.map((x, i) => {
              const trigger = gatilhoDe(x);
              return {
                trigger,
                stage: trigger === "etapa" ? numero(x?.stage, `Parcela ${i + 1}: etapa`, { min: 1, max: 20, inteiro: true, nulo: true }) : null,
                dueDate: trigger === "data" ? dataValida(x?.dueDate, `Parcela ${i + 1}: vencimento`, false) : null,
                amount: numero(x?.amount, `Parcela ${i + 1}: valor`, { nulo: true }),
              };
            })
          : [],
      notes: texto(t.notes, 4000, "Observações", { linhas: true }),
    },
  };
}

// O que falta para enviar ao cliente (lista vazia = pode enviar).
export function pendenciasDoContrato(c, contratada) {
  const p = [];
  const cl = c.client;
  if (cl.kind !== "estrangeira" && !cl.document) p.push(cl.kind === "pj" ? "CNPJ do cliente" : "CPF do cliente");
  if (!cl.address.street || !cl.address.city || (cl.kind !== "estrangeira" && !cl.address.state)) p.push("Endereço do cliente (logradouro, cidade e UF)");
  if (!c.signer.name) p.push("Nome de quem assina");
  if (!c.signer.email) p.push("E-mail de quem assina (recebe o código)");
  if (!c.terms.planName) p.push("Plano");
  const projeto = c.terms.billing === "projeto";
  if (!c.terms.monthly) p.push(projeto ? "Valor do projeto" : "Mensalidade");
  if (!c.terms.startDate) p.push("Data de início");
  if (projeto && c.terms.installments?.length) {
    const ps = c.terms.installments;
    if (ps.some((x) => !x.amount)) p.push("Parcelas: valor de todas");
    else if (ps.some((x) => gatilhoDe(x) === "data" && !x.dueDate)) p.push("Parcelas: data das parcelas com vencimento numa data");
    else if (ps.some((x) => gatilhoDe(x) === "etapa" && !x.stage)) p.push("Parcelas: número da etapa das parcelas ligadas a uma etapa");
    else {
      const soma = Math.round(c.terms.installments.reduce((s, x) => s + x.amount, 0) * 100) / 100;
      if (c.terms.monthly && Math.abs(soma - c.terms.monthly) >= 0.005) p.push(`Parcelas: a soma (${formatarMoeda(soma)}) deve ser igual ao valor do projeto`);
    }
  }
  if (!c.templateId) p.push("Modelo do contrato");
  for (const f of pendenciasDaContratada(contratada)) p.push(`Dados da contratada: ${f}`);
  return p;
}

// Modelos: o de pessoa física (consumidor) e os de aditivo são reconhecidos pelo nome.
export const modeloPessoaFisica = (t) => /pessoa f[ií]sica/i.test(t?.name || "");
export const modeloDeAditivo = (t) => /reajuste|aditivo/i.test(t?.name || "");

// Modelo indicado para um contrato: pessoa física (CPF) usa o modelo de pessoa física; os demais
// não usam. Projeto prefere o modelo de projeto. Nunca o de aditivo.
export function modeloPadrao(modelos, { pf = false, projeto = false } = {}) {
  const ativos = (modelos || []).filter((t) => t.active && !modeloDeAditivo(t));
  const doTipo = ativos.filter((t) => modeloPessoaFisica(t) === pf);
  const lista = doTipo.length ? doTipo : ativos;
  return (lista.find((t) => /projeto/i.test(t.name) === projeto) || lista[0])?.id || null;
}

// Modelo incompatível com o cliente (texto do problema) ou null.
export function problemaDoModelo(client, modelo, modelos) {
  if (!modelo) return null;
  const pf = client?.kind === "pf";
  if (pf && !modeloPessoaFisica(modelo) && (modelos || []).some((t) => t.active && modeloPessoaFisica(t)))
    return "Cliente pessoa física: use o modelo para pessoa física (consumidor)";
  if (!pf && modeloPessoaFisica(modelo)) return "O modelo para pessoa física só serve para cliente com CPF";
  return null;
}

// Dados da Fintria (contratada).
export function contratadaVazia() {
  return { legalName: "", document: "", address: "", representative: "", city: "", forum: "", email: "", installmentDays: PRAZO_PARCELA_PADRAO };
}
export function validarContratada(d) {
  const x = d && typeof d === "object" ? d : {};
  const document = normalizarDocumento("pj", x.document);
  return {
    legalName: texto(x.legalName, 200, "Razão social"),
    document,
    address: texto(x.address, 300, "Endereço"),
    representative: texto(x.representative, 200, "Representante"),
    city: texto(x.city, 100, "Cidade"),
    forum: texto(x.forum, 100, "Foro"),
    email: emailValido(x.email, "E-mail"),
    installmentDays: numero(x.installmentDays ?? PRAZO_PARCELA_PADRAO, "Prazo para pagar as parcelas", { min: 1, max: 90, inteiro: true }),
  };
}
export function pendenciasDaContratada(d) {
  const x = d || {};
  const nomes = { legalName: "razão social", document: "CNPJ", address: "endereço", representative: "representante", city: "cidade", forum: "foro" };
  return Object.entries(nomes).filter(([k]) => !x[k]).map(([, n]) => n);
}

// Campos disponíveis nos modelos.
export const CAMPOS = [
  ["contrato.numero", "Número do contrato"],
  ["contrato.inicio", "Data de início (dd/mm/aaaa)"],
  ["contrato.vencimento", "Dia do vencimento da mensalidade"],
  ["contrato.prazo", "Prazo (ex.: 12 meses, ou prazo indeterminado)"],
  ["contrato.observacoes", "Observações do contrato"],
  ["contratada.nome", "Razão social da Fintria"],
  ["contratada.documento", "CNPJ da Fintria"],
  ["contratada.endereco", "Endereço da Fintria"],
  ["contratada.representante", "Representante da Fintria"],
  ["contratada.cidade", "Cidade (para a data)"],
  ["contratada.foro", "Foro"],
  ["cliente.nome", "Razão social (ou nome) do cliente"],
  ["cliente.fantasia", "Nome fantasia do cliente"],
  ["cliente.tipo_documento", "CNPJ ou CPF"],
  ["cliente.documento", "CNPJ/CPF do cliente, formatado"],
  ["cliente.endereco", "Endereço completo do cliente"],
  ["cliente.regime", "Regime tributário do cliente"],
  ["cliente.representante", "Nome de quem assina pelo cliente"],
  ["cliente.email", "E-mail de quem assina"],
  ["plano.nome", "Nome do plano"],
  ["plano.servicos", "Serviços do plano (um por linha, em lista)"],
  ["valor.mensal", "Mensalidade (R$)"],
  ["valor.mensal_extenso", "Mensalidade por extenso"],
  ["valor.implantacao", "Valor de implantação (R$)"],
  ["valor.implantacao_extenso", "Valor de implantação por extenso"],
  ["projeto.valor", "Valor total do projeto (R$) — o preço do contrato de projeto"],
  ["projeto.valor_extenso", "Valor total do projeto por extenso"],
  ["projeto.prazo", "Prazo do projeto (ex.: 3 meses), sem renovação"],
  ["projeto.parcelas", "Parcelas do projeto com valor e vencimento (em lista)"],
  ["reajuste.data_base", "Aditivo de reajuste: data-base (dd/mm/aaaa)"],
  ["reajuste.indice", "Aditivo de reajuste: variação do IPCA (ex.: 4,56%)"],
  ["reajuste.valor_anterior", "Aditivo de reajuste: mensalidade antes (R$)"],
  ["reajuste.valor_novo", "Aditivo de reajuste: mensalidade nova (R$)"],
  ["reajuste.valor_novo_extenso", "Aditivo de reajuste: mensalidade nova por extenso"],
  ["reajuste.vigencia", "Aditivo de reajuste: mês em que o novo valor começa (ex.: janeiro de 2027)"],
  ["data.hoje", "Data do envio, por extenso"],
];
const CHAVES = new Set(CAMPOS.map(([k]) => k));
const MARCA = /\{\{\s*([a-z_.]+)\s*\}\}/g;

export function camposDesconhecidos(corpo) {
  return [...new Set([...String(corpo).matchAll(MARCA)].map((m) => m[1]).filter((k) => !CHAVES.has(k)))];
}

export function validarModelo(m) {
  const name = texto(m?.name, 120, "Nome do modelo", { obrigatorio: true });
  const body = texto(m?.body, 100000, "Texto do modelo", { obrigatorio: true, linhas: true });
  const desconhecidos = camposDesconhecidos(body);
  if (desconhecidos.length) falha(`Campos desconhecidos no modelo: ${desconhecidos.map((k) => `{{${k}}}`).join(", ")}.`);
  return { name, body, active: m.active !== false };
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export function dataPorExtenso(iso) {
  const [a, m, d] = iso.split("-").map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}`;
}
const dataCurta = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

export function enderecoTexto(a) {
  if (!a) return "";
  const rua = [a.street, a.number].filter(Boolean).join(", ");
  const partes = [rua + (a.complement ? ` – ${a.complement}` : ""), a.district, [a.city, a.state].filter(Boolean).join("/")].filter(Boolean);
  if (a.cep) partes.push(`CEP ${formatarCep(a.cep)}`);
  return partes.join(", ");
}

// Valores de cada campo para um contrato.
// Parcelas do projeto: as do contrato ou, sem elas, uma só na data de início.
export function parcelasDoProjeto(terms) {
  const lista = (terms.installments || []).map((x) => ({ ...x, trigger: gatilhoDe(x) })).filter((x) => x.amount);
  return lista.length ? lista : [{ trigger: "data", stage: null, dueDate: terms.startDate, amount: terms.monthly }];
}

// Quando a parcela vence, em texto (contrato e telas). dias: prazo em dias corridos, dos Dados da
// contratada (padrão 15).
export const PRAZO_PARCELA_PADRAO = 15;
export function vencimentoDaParcela(x, dias = PRAZO_PARCELA_PADRAO) {
  const n = Number.isInteger(dias) && dias > 0 ? dias : PRAZO_PARCELA_PADRAO;
  const prazo = `em até ${n} (${inteiroPorExtenso(n)}) ${n === 1 ? "dia corrido" : "dias corridos"}`;
  if (gatilhoDe(x) === "assinatura") return `${prazo} após a assinatura deste contrato`;
  if (gatilhoDe(x) === "etapa") return `${prazo} após a aceitação da entrega da Etapa ${x.stage ?? "(a definir)"} (Cláusula Quinta)`;
  return `com vencimento em ${x.dueDate ? dataCurta(x.dueDate) : "(a definir)"}`;
}

// Reajuste anual: variação negativa não reduz o valor. Conta em centavos e centésimos de ponto
// (inteiros) para dar exatamente o mesmo resultado do round() do PostgreSQL.
export function valorReajustado(valor, pct) {
  const centavos = Math.round(Number(valor) * 100);
  const p = Math.max(Math.round((Number(pct) || 0) * 100), 0);
  return (centavos + Math.round((centavos * p) / 10000)) / 100;
}
// Variação do IPCA informada pela equipe, em %, com até 2 casas.
export function percentualValido(v) {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < -50 || n > 100) falha("Informe a variação do IPCA em % (entre -50 e 100).");
  return Math.round(n * 100) / 100;
}
export const formatarPercentual = (pct) => `${Number(pct).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const mesPorExtenso = (iso) => {
  const [a, m] = iso.split("-").map(Number);
  return `${MESES[m - 1]} de ${a}`;
};

// reajuste (opcional, só no aditivo): { dueOn, pct, oldAmount, newAmount }.
export function camposDoContrato({ numero, client, signer, terms }, contratada, hoje, reajuste = null) {
  const c = contratada || {};
  const tipoDoc = client.kind === "pj" ? "CNPJ" : client.kind === "pf" ? "CPF" : "documento";
  return {
    "contrato.numero": numero ? String(numero) : "(a definir)",
    "contrato.inicio": dataCurta(terms.startDate),
    "contrato.vencimento": String(terms.dueDay ?? ""),
    "contrato.prazo": terms.termMonths ? `${terms.termMonths} ${terms.termMonths === 1 ? "mês" : "meses"}, renovável automaticamente por iguais períodos` : "prazo indeterminado",
    "contrato.observacoes": terms.notes || "",
    "contratada.nome": c.legalName || "",
    "contratada.documento": formatarDocumento("pj", c.document || ""),
    "contratada.endereco": c.address || "",
    "contratada.representante": c.representative || "",
    "contratada.cidade": c.city || "",
    "contratada.foro": c.forum || "",
    "cliente.nome": client.legalName,
    "cliente.fantasia": client.tradeName || client.legalName,
    "cliente.tipo_documento": tipoDoc,
    "cliente.documento": formatarDocumento(client.kind, client.document || ""),
    "cliente.endereco": enderecoTexto(client.address),
    "cliente.regime": REGIMES.find(([k]) => k === client.taxRegime)?.[1] || "",
    "cliente.representante": signer.name,
    "cliente.email": signer.email,
    "plano.nome": terms.planName,
    "plano.servicos": terms.services.length ? terms.services.map((s) => `- ${s}`).join("\n") : "- (serviços a definir)",
    "valor.mensal": terms.monthly ? formatarMoeda(terms.monthly) : "",
    "valor.mensal_extenso": terms.monthly ? valorPorExtenso(terms.monthly) : "",
    "valor.implantacao": terms.setupFee ? formatarMoeda(terms.setupFee) : "não há",
    "valor.implantacao_extenso": terms.setupFee ? valorPorExtenso(terms.setupFee) : "",
    // Contrato de projeto: o preço único fica no mesmo campo da mensalidade (terms.monthly).
    "projeto.valor": terms.monthly ? formatarMoeda(terms.monthly) : "",
    "projeto.valor_extenso": terms.monthly ? valorPorExtenso(terms.monthly) : "",
    "projeto.parcelas": terms.monthly
      ? (() => {
          const ps = parcelasDoProjeto(terms);
          return ps
            .map((x, i) => `- ${ps.length === 1 ? "Parcela única" : `${i + 1}ª parcela`}: ${formatarMoeda(x.amount)}, ${vencimentoDaParcela(x, c.installmentDays)}`)
            .join("\n");
        })()
      : "- (parcelas a definir)",
    "reajuste.data_base": reajuste ? dataCurta(reajuste.dueOn) : "",
    "reajuste.indice": reajuste ? formatarPercentual(reajuste.pct) : "",
    "reajuste.valor_anterior": reajuste ? formatarMoeda(reajuste.oldAmount) : "",
    "reajuste.valor_novo": reajuste ? formatarMoeda(reajuste.newAmount) : "",
    "reajuste.valor_novo_extenso": reajuste ? valorPorExtenso(reajuste.newAmount) : "",
    "reajuste.vigencia": reajuste ? mesPorExtenso(reajuste.dueOn) : "",
    "projeto.prazo": terms.termMonths ? `${terms.termMonths} ${terms.termMonths === 1 ? "mês" : "meses"}` : "o prazo do cronograma do Anexo de Projeto",
    "data.hoje": dataPorExtenso(hoje),
  };
}

// Troca os campos pelos valores. Valores de várias linhas só entram inteiros em linha própria.
export function montarContrato(corpo, campos) {
  return String(corpo)
    .replace(MARCA, (_, k) => (k in campos ? campos[k] : `{{${k}}}`))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Texto → blocos para exibir: { tipo: "titulo" | "paragrafo" | "lista", texto | itens }.
export function blocosDoContrato(corpo) {
  const blocos = [];
  let paragrafo = [];
  let lista = null;
  const fechar = () => {
    if (paragrafo.length) blocos.push({ tipo: "paragrafo", texto: paragrafo.join("\n") });
    paragrafo = [];
    if (lista) blocos.push({ tipo: "lista", itens: lista });
    lista = null;
  };
  for (const linha of String(corpo ?? "").split("\n")) {
    const l = linha.trimEnd();
    if (!l.trim()) fechar();
    else if (/^#\s+/.test(l)) {
      fechar();
      blocos.push({ tipo: "titulo", texto: l.replace(/^#\s+/, "") });
    } else if (/^\s*-\s+/.test(l)) {
      if (paragrafo.length) {
        blocos.push({ tipo: "paragrafo", texto: paragrafo.join("\n") });
        paragrafo = [];
      }
      (lista ||= []).push(l.replace(/^\s*-\s+/, ""));
    } else {
      if (lista) {
        blocos.push({ tipo: "lista", itens: lista });
        lista = null;
      }
      paragrafo.push(l);
    }
  }
  fechar();
  return blocos;
}

// --------------------------------------------------------------------------- extenso ---
const UNIDADES = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

function ate999(n) {
  if (n === 100) return "cem";
  const c = Math.floor(n / 100);
  const r = n % 100;
  const partes = [];
  if (c) partes.push(CENTENAS[c]);
  if (r) {
    if (r < 20) partes.push(UNIDADES[r]);
    else partes.push(DEZENAS[Math.floor(r / 10)] + (r % 10 ? ` e ${UNIDADES[r % 10]}` : ""));
  }
  return partes.join(" e ");
}

export function inteiroPorExtenso(n) {
  if (n === 0) return "zero";
  const grupos = [];
  let x = n;
  while (x > 0) {
    grupos.push(x % 1000);
    x = Math.floor(x / 1000);
  }
  const nomes = [
    ["", ""],
    ["mil", "mil"],
    ["milhão", "milhões"],
    ["bilhão", "bilhões"],
  ];
  const partes = [];
  for (let i = grupos.length - 1; i >= 0; i--) {
    const g = grupos[i];
    if (!g) continue;
    const t = i === 1 && g === 1 ? "mil" : ate999(g) + (i ? ` ${nomes[i][g === 1 ? 0 : 1]}` : "");
    partes.push({ t, g });
  }
  // "e" antes do último grupo quando ele é menor que 100 ou centena exata: "mil e cem", "dois mil e cinco".
  return partes
    .map((p, i) => {
      if (i === 0) return p.t;
      const ultimo = i === partes.length - 1;
      return (ultimo && (p.g < 100 || p.g % 100 === 0) ? " e " : " ") + p.t;
    })
    .join("");
}

export function valorPorExtenso(v) {
  const centavosTotal = Math.round(Number(v) * 100);
  const reais = Math.floor(centavosTotal / 100);
  const centavos = centavosTotal % 100;
  const partes = [];
  if (reais) {
    const t = inteiroPorExtenso(reais);
    const de = reais >= 1000000 && reais % 1000000 === 0 ? " de" : "";
    partes.push(`${t}${de} ${reais === 1 ? "real" : "reais"}`);
  }
  if (centavos) partes.push(`${inteiroPorExtenso(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`);
  return partes.join(" e ") || "zero real";
}

export function mascararEmail(e) {
  const [u, d] = String(e || "").split("@");
  if (!d) return "";
  return `${u.slice(0, Math.min(2, Math.max(1, u.length - 2)))}${"*".repeat(Math.max(2, u.length - 2))}@${d}`;
}

// Empresa nova criada no aceite: ativa, com a mensalidade a partir do mês de início.
export function empresaDoContrato({ number, client, signer, terms }) {
  const fim = terms.termMonths
    ? (() => {
        const [a, m, d] = terms.startDate.split("-").map(Number);
        // Como no PostgreSQL: 31/01 + 1 mês = 28/02 (o dia cai para o último do mês).
        const ultimoDia = new Date(Date.UTC(a, m - 1 + terms.termMonths + 1, 0)).getUTCDate();
        const dt = new Date(Date.UTC(a, m - 1 + terms.termMonths, Math.min(d, ultimoDia)));
        dt.setUTCDate(dt.getUTCDate() - 1);
        return dt.toISOString().slice(0, 10);
      })()
    : null;
  return {
    ...empresaVazia(),
    kind: client.kind,
    document: client.document || "",
    legalName: client.legalName,
    tradeName: client.tradeName,
    status: "ativa",
    clientSince: terms.startDate,
    contractEnd: fim,
    taxRegime: client.taxRegime,
    segment: client.segment,
    address: client.address,
    contacts: [{ name: signer.name, role: "Assinou o contrato", email: signer.email, phone: client.phone || "", main: true, notes: "" }],
    pricingTableId: terms.tableId,
    pricingPlanId: terms.tableId ? terms.planId : null,
    // Projeto: o valor vira receita avulsa na assinatura, não mensalidade.
    fees: terms.billing === "projeto" ? [] : [{ startsOn: terms.startDate.slice(0, 7), amount: terms.monthly, note: `Contrato nº ${number}` }],
  };
}

export { ErroContrato };
