// Regras do cadastro de empresas, usadas pela interface e pelo servidor (validação antes do banco).
// Sem dependência de navegador: roda no Node e no browser.

export const TIPOS = [
  ["pj", "Pessoa jurídica (CNPJ)"],
  ["pf", "Pessoa física (CPF)"],
  ["estrangeira", "Empresa estrangeira"],
];
export const SITUACOES = [
  ["implantacao", "Implantação"],
  ["ativa", "Ativa"],
  ["suspensa", "Suspensa"],
  ["encerrada", "Encerrada"],
];
export const PRIORIDADES = [
  ["alta", "Alta"],
  ["media", "Média"],
  ["baixa", "Baixa"],
];
export const REGIMES = [
  ["simples", "Simples Nacional"],
  ["mei", "MEI"],
  ["presumido", "Lucro Presumido"],
  ["real", "Lucro Real"],
  ["imunes", "Imunes ou isentas"],
  ["pf", "Pessoa física"],
  ["outro", "Outro"],
];
export const PAPEIS = [
  ["operador", "Operador"],
  ["gestor", "Gestor"],
];
export const UFS = "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");

export const rotuloDe = (lista, v) => lista.find(([k]) => k === v)?.[1] || "";

// ------------------------------------------------------------------ documentos ---
// CNPJ: 12 caracteres (números ou, desde jul/2026, letras) + 2 dígitos verificadores.
// Cada caractere vale (código ASCII − 48): "0"–"9" = 0–9, "A" = 17, "B" = 18…
export function normalizarCnpj(v) {
  return String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}
export function cnpjValido(v) {
  const c = normalizarCnpj(v);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const dv = (base) => {
    let peso = 2;
    let soma = 0;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(c.slice(0, 12));
  const d2 = dv(c.slice(0, 12) + d1);
  return c.endsWith(`${d1}${d2}`);
}
export function cpfValido(v) {
  const c = String(v ?? "").replace(/\D/g, "");
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
export function formatarDocumento(tipo, v) {
  if (!v) return "";
  if (tipo === "pj" && v.length === 14) return `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}`;
  if (tipo === "pf" && v.length === 11) return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
  return v;
}
// Converte o que foi digitado no formato gravado (CNPJ/CPF sem pontuação).
export function normalizarDocumento(tipo, v) {
  const t = String(v ?? "").trim();
  if (tipo === "pj") return normalizarCnpj(t);
  if (tipo === "pf") return t.replace(/\D/g, "");
  return t;
}
export function formatarCep(v) {
  const c = String(v ?? "").replace(/\D/g, "");
  return c.length === 8 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}
export function formatarTelefone(v) {
  const c = String(v ?? "").replace(/\D/g, "");
  if (c.length === 11) return `(${c.slice(0, 2)}) ${c.slice(2, 7)}-${c.slice(7)}`;
  if (c.length === 10) return `(${c.slice(0, 2)}) ${c.slice(2, 6)}-${c.slice(6)}`;
  return c;
}

// --------------------------------------------------------------------- validação ---
class ErroValidacao extends Error {}
const falha = (msg) => {
  throw new ErroValidacao(msg);
};

function texto(v, max, rotulo, obrigatorio = false) {
  if (v === null || v === undefined) v = "";
  if (typeof v !== "string") falha(`${rotulo}: valor inválido.`);
  const t = v.trim();
  if (obrigatorio && !t) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) falha(`${rotulo}: até ${max} caracteres.`);
  return t;
}
function opcao(v, lista, rotulo, nulo = false) {
  if (nulo && (v === null || v === undefined || v === "")) return null;
  if (!lista.some(([k]) => k === v)) falha(`${rotulo}: opção inválida.`);
  return v;
}
function data(v, rotulo) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) falha(`${rotulo}: data inválida.`);
  const [a, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || a < 1900 || a > 2200) falha(`${rotulo}: data inválida.`);
  return v;
}
function email(v, rotulo) {
  const t = texto(v, 254, rotulo).toLowerCase();
  if (t && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)) falha(`${rotulo}: e-mail inválido.`);
  return t;
}
function telefone(v, rotulo) {
  const t = String(v ?? "").replace(/\D/g, "");
  if (t && (t.length < 10 || t.length > 13)) falha(`${rotulo}: telefone inválido (informe o DDD).`);
  return t;
}
// Só endereços http(s): impede links "javascript:" e similares.
export function urlSegura(v) {
  const t = String(v ?? "").trim();
  if (!t) return "";
  try {
    const u = new URL(t);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
function url(v, rotulo) {
  const t = String(v ?? "").trim();
  if (!t) return "";
  if (t.length > 1000) falha(`${rotulo}: endereço muito longo.`);
  const u = urlSegura(t);
  if (!u) falha(`${rotulo}: informe um endereço começando com https://`);
  return u;
}
function valor(v, rotulo) {
  const n = typeof v === "string" ? Number(v.replace(/\./g, "").replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 10000000) falha(`${rotulo}: valor inválido.`);
  return Math.round(n * 100) / 100;
}
const lista = (v, max, rotulo) => {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) falha(`${rotulo}: lista inválida.`);
  if (v.length > max) falha(`${rotulo}: no máximo ${max} itens.`);
  return v;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function empresaVazia() {
  return {
    kind: "pj",
    document: "",
    legalName: "",
    tradeName: "",
    status: "implantacao",
    priority: "media",
    clientSince: null,
    contractEnd: null,
    taxRegime: null,
    segment: "",
    address: { cep: "", street: "", number: "", complement: "", district: "", city: "", state: "" },
    contacts: [],
    accountant: { name: "", firm: "", email: "", phone: "" },
    billingRules: "",
    notes: "",
    driveUrl: "",
    links: [],
    pricingTableId: null,
    pricingPlanId: null,
    fees: [],
    members: [],
  };
}

// Recebe os dados da tela (ou da importação) e devolve a versão limpa para gravar.
export function validarEmpresa(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) falha("Dados da empresa inválidos.");
  const kind = opcao(e.kind, TIPOS, "Tipo");
  let document = normalizarDocumento(kind, e.document);
  if (kind === "pj") {
    if (!cnpjValido(document)) falha("CNPJ inválido. Confira os números.");
  } else if (kind === "pf") {
    if (!cpfValido(document)) falha("CPF inválido. Confira os números.");
  } else {
    document = texto(document, 40, "Identificação") || null;
  }
  const legalName = texto(e.legalName, 200, kind === "pf" ? "Nome completo" : "Razão social", true);
  const tradeName = texto(e.tradeName, 200, "Nome fantasia");
  const a = e.address && typeof e.address === "object" ? e.address : {};
  const cep = String(a.cep ?? "").replace(/\D/g, "");
  if (cep && cep.length !== 8) falha("CEP inválido.");
  const uf = texto(a.state, 2, "UF").toUpperCase();
  if (uf && !UFS.includes(uf)) falha("UF inválida.");
  const contacts = lista(e.contacts, 30, "Contatos").map((c, i) => {
    const n = `Contato ${i + 1}`;
    return {
      name: texto(c?.name, 160, `${n}: nome`, true),
      role: texto(c?.role, 80, `${n}: cargo`),
      email: email(c?.email, `${n}`),
      phone: telefone(c?.phone, `${n}`),
      main: c?.main === true,
      notes: texto(c?.notes, 300, `${n}: observação`),
    };
  });
  if (contacts.filter((c) => c.main).length > 1) falha("Marque só um contato como principal.");
  const ac = e.accountant && typeof e.accountant === "object" ? e.accountant : {};
  const links = lista(e.links, 20, "Links rápidos").map((l, i) => ({
    title: texto(l?.title, 80, `Link ${i + 1}: título`, true),
    url: url(l?.url, `Link ${i + 1}`),
  }));
  if (links.some((l) => !l.url)) falha("Informe o endereço de cada link rápido.");
  const fees = lista(e.fees, 240, "Mensalidades").map((f, i) => {
    const mes = String(f?.startsOn ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) falha(`Mensalidade ${i + 1}: informe o mês de início.`);
    return { startsOn: mes, amount: valor(f?.amount, `Mensalidade ${i + 1}`), note: texto(f?.note, 200, `Mensalidade ${i + 1}: observação`) };
  });
  if (new Set(fees.map((f) => f.startsOn)).size !== fees.length) falha("Há duas mensalidades começando no mesmo mês.");
  fees.sort((x, y) => (x.startsOn < y.startsOn ? -1 : 1));
  const members = lista(e.members, 50, "Equipe").map((m) => {
    if (typeof m?.userId !== "string" || !UUID.test(m.userId)) falha("Membro da equipe inválido.");
    return { userId: m.userId.toLowerCase(), lead: m.lead === true };
  });
  if (new Set(members.map((m) => m.userId)).size !== members.length) falha("Pessoa repetida na equipe da empresa.");
  if (members.filter((m) => m.lead).length > 1) falha("Marque só um responsável principal.");
  const clientSince = data(e.clientSince, "Cliente desde");
  const contractEnd = data(e.contractEnd, "Fim do contrato");
  if (clientSince && contractEnd && contractEnd < clientSince) falha("O fim do contrato é anterior à data de início.");
  const pricingTableId = e.pricingTableId ? String(e.pricingTableId) : null;
  if (pricingTableId && !UUID.test(pricingTableId)) falha("Tabela de preço inválida.");
  const pricingPlanId = pricingTableId && e.pricingPlanId ? texto(e.pricingPlanId, 40, "Plano") : null;
  return {
    kind,
    document: document || null,
    legalName,
    tradeName,
    status: opcao(e.status, SITUACOES, "Situação"),
    priority: opcao(e.priority, PRIORIDADES, "Prioridade"),
    clientSince,
    contractEnd,
    taxRegime: opcao(e.taxRegime, REGIMES, "Regime tributário", true),
    segment: texto(e.segment, 120, "Segmento"),
    address: {
      cep,
      street: texto(a.street, 200, "Logradouro"),
      number: texto(a.number, 20, "Número"),
      complement: texto(a.complement, 100, "Complemento"),
      district: texto(a.district, 100, "Bairro"),
      city: texto(a.city, 100, "Cidade"),
      state: uf,
    },
    contacts,
    accountant: { name: texto(ac.name, 160, "Contador: nome"), firm: texto(ac.firm, 160, "Contador: escritório"), email: email(ac.email, "Contador"), phone: telefone(ac.phone, "Contador") },
    billingRules: texto(e.billingRules, 4000, "Regras de faturamento"),
    notes: texto(e.notes, 4000, "Observações"),
    driveUrl: url(e.driveUrl, "Pasta no Google Drive"),
    links,
    pricingTableId,
    pricingPlanId,
    fees,
    members,
  };
}

export function validarEquipe(t) {
  if (t === null || t === undefined) return null;
  if (typeof t !== "object" || Array.isArray(t)) falha("Dados da equipe inválidos.");
  const role = opcao(t.role, PAPEIS, "Papel");
  const horas = Number(t.monthlyHours);
  if (!Number.isFinite(horas) || horas < 1 || horas > 400) falha("Carga horária: informe entre 1 e 400 horas por mês.");
  return {
    role,
    scope: opcao(t.scope, [["all"], ["linked"]], "Visão das empresas"),
    phone: telefone(t.phone, "Celular"),
    salary: t.salary === null || t.salary === undefined || t.salary === "" ? null : valor(t.salary, "Salário"),
    monthlyHours: Math.round(horas * 100) / 100,
    countsHours: t.countsHours !== false,
  };
}

// --------------------------------------------------------------------- cálculos ---
const mesAtual = (hoje = new Date()) => `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;

// Mensalidade vigente no mês (YYYY-MM): a última que começou até ele.
export function mensalidadeNoMes(fees, mes = mesAtual()) {
  let atual = null;
  for (const f of fees || []) if (f.startsOn <= mes && (!atual || f.startsOn > atual.startsOn)) atual = f;
  return atual;
}

// Itens da implantação. "resumo" é o que a lista recebe do banco (flags) ou a empresa completa.
export const ITENS_IMPLANTACAO = [
  ["mensalidade", "Mensalidade"],
  ["regime", "Regime tributário"],
  ["faturamento", "Regras de faturamento"],
  ["equipe", "Operador vinculado"],
  ["contato", "Contato do cliente"],
  ["drive", "Pasta no Google Drive"],
];
export function progressoImplantacao(e) {
  const feito = {
    mensalidade: e.hasFee ?? (e.fees || []).length > 0,
    regime: !!e.taxRegime,
    faturamento: e.hasBillingRules ?? !!(e.billingRules || "").trim(),
    equipe: e.hasMembers ?? (e.members || []).length > 0,
    contato: e.hasContacts ?? (e.contacts || []).length > 0,
    drive: e.hasDrive ?? !!e.driveUrl,
  };
  const itens = ITENS_IMPLANTACAO.map(([k, t]) => ({ chave: k, rotulo: t, feito: !!feito[k] }));
  return { itens, feitos: itens.filter((i) => i.feito).length, total: itens.length };
}

export const nomeEmpresa = (e) => e.tradeName || e.legalName;

// ------------------------------------------------------------------------- CSV ---
// Lê CSV separado por ";" (padrão do Excel em português) ou ",", com aspas.
export function lerCsv(textoCsv) {
  const t = String(textoCsv ?? "").replace(/^﻿/, "");
  const primeira = t.split(/\r?\n/, 1)[0] || "";
  const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ";" : ",";
  const linhas = [];
  let campo = "";
  let linha = [];
  let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') (campo += '"'), i++;
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) linha.push(campo), (campo = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      linha.push(campo);
      linhas.push(linha);
      linha = [];
      campo = "";
    } else campo += c;
  }
  if (campo !== "" || linha.length) linha.push(campo), linhas.push(linha);
  return linhas.filter((l) => l.some((c) => c.trim() !== ""));
}

export function gerarCsv(linhas) {
  const cel = (v) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Evita que o Excel interprete o conteúdo como fórmula.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + linhas.map((l) => l.map(cel).join(";")).join("\r\n");
}

// Colunas aceitas na importação (o cabeçalho é comparado sem acento e sem caixa).
export const COLUNAS_IMPORTACAO = [
  ["documento", "CNPJ/CPF"],
  ["razao_social", "Razão social"],
  ["nome_fantasia", "Nome fantasia"],
  ["situacao", "Situação"],
  ["prioridade", "Prioridade"],
  ["regime", "Regime tributário"],
  ["mensalidade", "Mensalidade"],
  ["cliente_desde", "Cliente desde"],
  ["fim_contrato", "Fim do contrato"],
  ["segmento", "Segmento"],
  ["cep", "CEP"],
  ["cidade", "Cidade"],
  ["uf", "UF"],
  ["contato_nome", "Contato"],
  ["contato_email", "E-mail do contato"],
  ["contato_telefone", "Telefone do contato"],
  ["observacoes", "Observações"],
];
const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const chaveColuna = (s) => semAcento(s).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const ALIASES = {
  cnpj: "documento", cpf: "documento", cnpj_cpf: "documento", documento: "documento",
  razao_social: "razao_social", nome: "razao_social", nome_completo: "razao_social",
  nome_fantasia: "nome_fantasia", fantasia: "nome_fantasia",
  situacao: "situacao", status: "situacao", prioridade: "prioridade",
  regime: "regime", regime_tributario: "regime", mensalidade: "mensalidade", valor: "mensalidade",
  cliente_desde: "cliente_desde", inicio: "cliente_desde", fim_contrato: "fim_contrato", fim_do_contrato: "fim_contrato",
  segmento: "segmento", cep: "cep", cidade: "cidade", municipio: "cidade", uf: "uf", estado: "uf",
  contato: "contato_nome", contato_nome: "contato_nome", e_mail_do_contato: "contato_email", contato_email: "contato_email", email: "contato_email",
  telefone_do_contato: "contato_telefone", contato_telefone: "contato_telefone", telefone: "contato_telefone",
  observacoes: "observacoes", observacao: "observacoes",
};
const porRotulo = (lista, v) => {
  const s = semAcento(v);
  if (!s) return null;
  const achado = lista.find(([k, t]) => k === s || semAcento(t) === s || semAcento(t).startsWith(s));
  return achado ? achado[0] : undefined;
};
function dataBr(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^\d{4}-\d{2}-\d{2}$/);
  return m ? s : s; // deixa a validação apontar o erro
}
function numeroBr(v) {
  const s = String(v ?? "").replace(/\s|R\$/g, "");
  if (!s) return null;
  return s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
}

// Converte as linhas do CSV em empresas; devolve {empresas, erros:[{linha, mensagem}]}.
export function interpretarImportacao(linhas, hoje = new Date()) {
  if (linhas.length < 2) return { empresas: [], erros: [{ linha: 1, mensagem: "A planilha precisa de cabeçalho e ao menos uma linha." }] };
  const cab = linhas[0].map((c) => ALIASES[chaveColuna(c)] || null);
  if (!cab.includes("documento") && !cab.includes("razao_social"))
    return { empresas: [], erros: [{ linha: 1, mensagem: "Cabeçalho não reconhecido. Use o modelo de importação." }] };
  const empresas = [];
  const erros = [];
  linhas.slice(1).forEach((l, i) => {
    const n = i + 2;
    const v = {};
    cab.forEach((k, j) => k && (v[k] = (l[j] ?? "").trim()));
    try {
      const doc = String(v.documento || "").replace(/[^0-9A-Za-z]/g, "");
      const kind = !doc ? "estrangeira" : doc.length === 11 && /^\d+$/.test(doc) ? "pf" : "pj";
      const situacao = porRotulo(SITUACOES, v.situacao);
      const prioridade = porRotulo(PRIORIDADES, v.prioridade);
      const regime = porRotulo(REGIMES, v.regime);
      if (situacao === undefined) falha(`situação "${v.situacao}" não reconhecida`);
      if (prioridade === undefined) falha(`prioridade "${v.prioridade}" não reconhecida`);
      if (regime === undefined) falha(`regime "${v.regime}" não reconhecido`);
      const mensal = numeroBr(v.mensalidade);
      const inicio = dataBr(v.cliente_desde);
      const e = {
        ...empresaVazia(),
        kind,
        document: doc,
        legalName: v.razao_social || v.nome_fantasia || "",
        tradeName: v.razao_social ? v.nome_fantasia || "" : "",
        status: situacao || "ativa",
        priority: prioridade || "media",
        taxRegime: regime || null,
        clientSince: inicio,
        contractEnd: dataBr(v.fim_contrato),
        segment: v.segmento || "",
        address: { ...empresaVazia().address, cep: v.cep || "", city: v.cidade || "", state: (v.uf || "").toUpperCase() },
        contacts: v.contato_nome ? [{ name: v.contato_nome, email: v.contato_email || "", phone: v.contato_telefone || "", main: true }] : [],
        notes: v.observacoes || "",
        fees:
          mensal !== null
            ? [{ startsOn: /^\d{4}-\d{2}/.test(inicio || "") ? inicio.slice(0, 7) : mesAtual(hoje), amount: mensal, note: "Importação" }]
            : [],
      };
      empresas.push({ linha: n, empresa: validarEmpresa(e) });
    } catch (ex) {
      if (!(ex instanceof ErroValidacao)) throw ex;
      erros.push({ linha: n, mensagem: ex.message });
    }
  });
  const vistos = new Map();
  for (const { linha, empresa } of empresas) {
    if (!empresa.document) continue;
    if (vistos.has(empresa.document)) erros.push({ linha, mensagem: `Documento repetido (já está na linha ${vistos.get(empresa.document)}).` });
    else vistos.set(empresa.document, linha);
  }
  return { empresas, erros };
}

export { ErroValidacao };
