// Ficha de handoff Comercial → Operações (Fase 19). Uma lista de campos serve à validação no
// servidor e à tela (Tarefas › empresa › Implantação). Rascunho aceita campos vazios; ao enviar,
// os obrigatórios (obrig) precisam estar preenchidos.
import { emailValido, texto } from "./propostas.js";

export const PRAZO_DIAS_UTEIS = 2; // prazo da ficha depois da assinatura
export const SUBPASTA_RECEBIDOS = "10 - Recebidos por e-mail";
export const DOCUMENTOS_PADRAO = [
  "Cartão CNPJ e contrato social",
  "Extratos bancários dos últimos 3 meses",
  "Notas fiscais do período",
  "Relatório de faturamento (se houver)",
  "Acesso ao sistema de gestão (se houver)",
].join("\n");

const PORTES = [["mei", "MEI"], ["me", "ME"], ["epp", "EPP"], ["medio", "Médio porte"], ["grande", "Grande porte"]];
const REGIMES = [["simples", "Simples Nacional"], ["presumido", "Lucro Presumido"], ["real", "Lucro Real"]];
const SEGMENTOS = [["comercio", "Comércio"], ["servico", "Serviço"], ["industria", "Indústria"], ["terceiro", "Terceiro setor"]];
const MOTIVOS = [
  ["contador", "Problemas com contador/BPO atual"],
  ["visao", "Falta de visão gerencial/relatórios"],
  ["fiscal", "Erros em obrigações fiscais"],
  ["crescimento", "Crescimento da empresa"],
  ["tecnologia", "Busca por tecnologia/integração"],
];
const COMPLEXIDADE = [["empresas", "Múltiplas empresas"], ["estados", "Múltiplos estados"], ["comex", "Importação/exportação"]];
const DOCUMENTOS = [["extratos", "Extratos bancários"], ["contas", "Contas a pagar/receber"], ["notas", "Notas fiscais"], ["contratos", "Contratos"]];
const SINAIS = [
  ["prazos", "Expectativas irreais sobre prazos"],
  ["desorganizacao", "Desorganização extrema de documentos"],
  ["trocas", "Múltiplas trocas de fornecedor (3+ em 2 anos)"],
  ["decisor", "Decisor pouco disponível"],
  ["dificuldade", "Empresa em dificuldade financeira"],
  ["pendencia", "Problema fiscal/judicial pendente"],
];
const COMUNICACAO = [["email", "E-mail"], ["whatsapp", "WhatsApp"], ["telefone", "Telefone"], ["reunioes", "Reuniões"]];
const PERFIS = [["detalhista", "Detalhista"], ["pratico", "Prático"], ["analitico", "Analítico"], ["confiante", "Confiante"], ["ansioso", "Ansioso"]];
const MIGRACAO = [["nao", "Não"], ["3m", "Últimos 3 meses"], ["6m", "Últimos 6 meses"], ["12m", "1 ano"]];
const SIMNAO = [["sim", "Sim"], ["nao", "Não"]];

// [chave, tipo, rótulo, opções]. Tipos: texto, longo, email, data, valor, inteiro, opcao,
// marcar (várias, max), pessoa (id da equipe).
export const SECOES = [
  ["Contrato", [
    ["clienteNome", "texto", "Nome do cliente (pessoa física)", { obrig: true }],
    ["dataContrato", "data", "Data do contrato", { obrig: true }],
    ["vendedorId", "pessoa", "Vendedor responsável", { obrig: true }],
  ]],
  ["Dados do cliente", [
    ["decisorNome", "texto", "Decisor: nome", { obrig: true }],
    ["decisorEmail", "email", "Decisor: e-mail", { obrig: true }],
    ["decisorCargo", "texto", "Decisor: cargo", { obrig: true }],
    ["decisorTelefone", "texto", "Decisor: telefone/WhatsApp", { obrig: true }],
    ["financeiroNome", "texto", "Responsável financeiro: nome"],
    ["financeiroEmail", "email", "Responsável financeiro: e-mail"],
    ["porte", "opcao", "Porte da empresa", { obrig: true, opcoes: PORTES }],
    ["regime", "opcao", "Regime tributário", { obrig: true, opcoes: REGIMES }],
    ["segmento", "opcao", "Segmento", { opcoes: SEGMENTOS }],
  ]],
  ["Informações da venda", [
    ["motivos", "marcar", "Por que o cliente nos contratou? (até 3)", { obrig: true, opcoes: MOTIVOS, max: 3, outro: true }],
    ["dores", "longo", "Três principais dores do cliente", { obrig: true }],
    ["expectativas", "longo", "O que o cliente espera nos primeiros 90 dias?", { obrig: true }],
    ["pacote", "texto", "Pacote contratado", { obrig: true }],
    ["valorMensal", "valor", "Valor mensal contratado (R$)", { obrig: true }],
    ["vencimento", "opcao", "Vencimento todo dia", { obrig: true, opcoes: [["5", "5"], ["15", "15"], ["25", "25"]] }],
    ["condicoes", "texto", "Condições especiais/desconto (vazio = não)"],
    ["fidelidade", "opcao", "Prazo de fidelidade", { obrig: true, opcoes: [["0", "Sem fidelidade"], ["6", "6 meses"], ["12", "12 meses"]] }],
  ]],
  ["Operação", [
    ["faturamento", "valor", "Faturamento mensal (R$)", { obrig: true }],
    ["nfEmitidas", "inteiro", "Nº de NFs emitidas por mês", { obrig: true }],
    ["nfRecebidas", "inteiro", "Nº de NFs recebidas por mês", { obrig: true }],
    ["contasBancarias", "inteiro", "Nº de contas bancárias", { obrig: true }],
    ["complexidade", "marcar", "Complexidade", { opcoes: COMPLEXIDADE, outro: true }],
    ["bpoAtual", "opcao", "Possui BPO financeiro atual?", { obrig: true, opcoes: SIMNAO }],
    ["bpoQual", "texto", "Se sim, qual?"],
    ["erp", "texto", "ERP utilizado", { obrig: true }],
    ["emissorNf", "texto", "Emissor de NF", { obrig: true }],
    ["sistemaFinanceiro", "texto", "Sistema financeiro", { obrig: true }],
    ["integracao", "opcao", "Necessita integração?", { opcoes: SIMNAO }],
    ["integracaoQuais", "longo", "Se sim, com quais?"],
    ["migracao", "opcao", "Migração de dados históricos", { obrig: true, opcoes: MIGRACAO }],
    ["documentos", "marcar", "Documentos organizados e disponíveis", { opcoes: DOCUMENTOS }],
  ]],
  ["Relacionamento", [
    ["sinais", "marcar", "Identificou algum destes sinais?", { opcoes: SINAIS, outro: true }],
    ["compromissos", "longo", "Compromissos assumidos na venda (com datas, se houver)"],
    ["comunicacao", "marcar", "Preferência de comunicação do cliente", { obrig: true, opcoes: COMUNICACAO }],
    ["perfil", "opcao", "Perfil do cliente", { obrig: true, opcoes: PERFIS }],
    ["melhorHorario", "texto", "Melhor horário para contato"],
  ]],
  ["Boas-vindas ao cliente", [
    ["docsBoasVindas", "longo", "Documentos pedidos no e-mail de boas-vindas (um por linha)", { obrig: true }],
  ]],
];
export const CAMPOS = SECOES.flatMap(([, c]) => c);

const falha = (m) => {
  throw new Error(m);
};
const numero = (v, rotulo, inteiro) => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 1e9 || (inteiro && !Number.isInteger(n))) falha(`${rotulo}: número inválido.`);
  return inteiro ? n : Math.round(n * 100) / 100;
};

// Devolve a ficha limpa. enviar = true exige os obrigatórios.
export function validarHandoff(doc, { enviar = false } = {}) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) falha("Dados da ficha inválidos.");
  const out = {};
  for (const [k, tipo, rotulo, o = {}] of CAMPOS) {
    const v = doc[k];
    let x;
    if (tipo === "texto") x = texto(v, 300, rotulo);
    else if (tipo === "longo") x = texto(v, 3000, rotulo, { linhas: true });
    else if (tipo === "email") x = emailValido(v, rotulo);
    else if (tipo === "data") {
      x = v ? String(v) : "";
      if (x && !/^\d{4}-\d{2}-\d{2}$/.test(x)) falha(`${rotulo}: data inválida.`);
    } else if (tipo === "valor" || tipo === "inteiro") x = numero(v, rotulo, tipo === "inteiro");
    else if (tipo === "pessoa") {
      x = v ? String(v).toLowerCase() : "";
      if (x && !/^[0-9a-f-]{36}$/.test(x)) falha(`${rotulo}: pessoa inválida.`);
    } else if (tipo === "opcao") {
      x = v === null || v === undefined ? "" : String(v);
      if (x && !o.opcoes.some(([c]) => c === x)) falha(`${rotulo}: opção inválida.`);
    } else if (tipo === "marcar") {
      const lista = Array.isArray(v) ? [...new Set(v.map(String))] : [];
      if (lista.some((c) => !o.opcoes.some(([y]) => y === c))) falha(`${rotulo}: opção inválida.`);
      x = o.opcoes.map(([c]) => c).filter((c) => lista.includes(c));
      if (o.outro) out[`${k}Outro`] = texto(doc[`${k}Outro`], 200, `${rotulo} (outro)`);
      if (o.max && x.length + (out[`${k}Outro`] ? 1 : 0) > o.max) falha(`${rotulo}: marque até ${o.max}.`);
    }
    const vazio = x === "" || x === null || (Array.isArray(x) && !x.length && !out[`${k}Outro`]);
    if (enviar && o.obrig && vazio) falha(`Preencha "${rotulo}".`);
    out[k] = x;
  }
  return out;
}

// Documentos do e-mail de boas-vindas (até 20 linhas).
export const listaDocumentos = (t) =>
  String(t || "")
    .split("\n")
    .map((l) => l.replace(/^[\s•*-]+/, "").trim())
    .filter(Boolean)
    .slice(0, 20);

// Rótulo de uma opção (para o aviso à equipe).
export function rotuloDe(chave, valor) {
  const c = CAMPOS.find(([k]) => k === chave);
  const ops = c?.[3]?.opcoes || [];
  const um = (x) => ops.find(([k]) => k === x)?.[1] || x;
  return Array.isArray(valor) ? valor.map(um) : um(valor);
}
