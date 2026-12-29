// Regras de tarefas e checklists, usadas pela interface e pelo servidor:
// feriados, dias úteis, recorrência das rotinas, situação de cada ocorrência e validações.
// Datas sempre como texto "AAAA-MM-DD" (sem fuso); o "hoje" é o de Brasília.

export const PRIORIDADES_TAREFA = [
  ["alta", "Alta"],
  ["media", "Média"],
  ["baixa", "Baixa"],
];
export const REPETICOES = [
  ["unica", "Não repete (avulsa)"],
  ["diaria", "Diária"],
  ["semanal", "Semanal"],
  ["quinzenal", "Quinzenal (a cada 2 semanas)"],
  ["mensal", "Mensal"],
  ["trimestral", "Trimestral"],
  ["semestral", "Semestral"],
  ["anual", "Anual"],
];
export const REGRAS_DIA = [
  ["fixo", "Dia fixo do mês"],
  ["util", "Dia útil do mês (1º, 2º, 3º…)"],
  ["ultimo", "Último dia do mês"],
  ["ultimoUtil", "Último dia útil do mês"],
];
export const AJUSTES = [
  ["postergar", "Passa para o próximo dia útil"],
  ["antecipar", "Antecipa para o dia útil anterior"],
  ["manter", "Mantém a data"],
];
export const DIAS_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES_INTERVALO = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };

// ------------------------------------------------------------------------ datas ---
const DIA = 86400000;
export const paraData = (iso) => new Date(`${iso}T00:00:00Z`);
export const paraIso = (d) => d.toISOString().slice(0, 10);
export const somarDias = (iso, n) => paraIso(new Date(paraData(iso).getTime() + n * DIA));
export const diaSemana = (iso) => paraData(iso).getUTCDay();
export const diasEntre = (a, b) => Math.round((paraData(b) - paraData(a)) / DIA);
const ultimoDiaMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // mes 1–12
const iso3 = (a, m, d) => `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const isoValida = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split("-").map(Number);
  return a >= 2000 && a <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= ultimoDiaMes(a, m);
};

// Data de hoje em Brasília (o servidor da Vercel roda em UTC).
export function hojeBrasil(agora = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

export function formatarDataCurta(iso) {
  if (!iso) return "—";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}
export function formatarDataLonga(iso) {
  const d = paraData(iso);
  const t = d.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// --------------------------------------------------------------------- feriados ---
// Páscoa (algoritmo de Meeus/Jones/Butcher).
export function pascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return iso3(ano, mes, dia);
}

const FIXOS = [
  ["01-01", "Confraternização Universal"],
  ["04-21", "Tiradentes"],
  ["05-01", "Dia do Trabalho"],
  ["09-07", "Independência do Brasil"],
  ["10-12", "Nossa Senhora Aparecida"],
  ["11-02", "Finados"],
  ["11-15", "Proclamação da República"],
  ["11-20", "Dia Nacional de Zumbi e da Consciência Negra"],
  ["12-25", "Natal"],
];

// Feriados do ano: nacionais + móveis (conforme a configuração) + os cadastrados.
// Um cadastro do tipo "util" anula um feriado naquela data.
export function feriadosDoAno(ano, config = {}) {
  const lista = new Map();
  for (const [md, nome] of FIXOS) lista.set(`${ano}-${md}`, { data: `${ano}-${md}`, nome, origem: "nacional" });
  const p = pascoa(ano);
  const moveis = [
    [somarDias(p, -2), "Sexta-feira Santa", true],
    [somarDias(p, -48), "Carnaval (segunda-feira)", config.carnaval !== false],
    [somarDias(p, -47), "Carnaval (terça-feira)", config.carnaval !== false],
    [somarDias(p, -46), "Quarta-feira de Cinzas", config.quartaCinzas === true],
    [somarDias(p, 60), "Corpus Christi", config.corpusChristi !== false],
  ];
  for (const [d, nome, usa] of moveis) if (usa) lista.set(d, { data: d, nome, origem: "nacional" });
  for (const f of config.feriados || []) {
    const d = f.anual ? `${ano}-${f.data.slice(5)}` : f.data;
    if (!d.startsWith(`${ano}-`) || !isoValida(d)) continue;
    if (f.tipo === "util") lista.delete(d);
    else lista.set(d, { data: d, nome: f.nome, origem: "cadastrado" });
  }
  return [...lista.values()].sort((a, b) => (a.data < b.data ? -1 : 1));
}

// Calendário de dias úteis com cache por ano.
export function criarCalendario(config = {}) {
  const anos = new Map();
  const feriados = (ano) => {
    if (!anos.has(ano)) anos.set(ano, new Map(feriadosDoAno(ano, config).map((f) => [f.data, f.nome])));
    return anos.get(ano);
  };
  const feriado = (iso) => feriados(Number(iso.slice(0, 4))).get(iso) || null;
  const util = (iso) => {
    const s = diaSemana(iso);
    return s !== 0 && s !== 6 && !feriado(iso);
  };
  const proximoUtil = (iso, passo) => {
    let d = iso;
    for (let i = 0; i < 40 && !util(d); i++) d = somarDias(d, passo);
    return d;
  };
  return { feriado, util, proximoUtil };
}

// ------------------------------------------------------------------- recorrência ---
// Datas nominais (antes do ajuste por dia não útil) de um mês, conforme a regra.
function diaDoMes(ano, mes, rec, cal) {
  const ult = ultimoDiaMes(ano, mes);
  if (rec.regraDia === "ultimo") return iso3(ano, mes, ult);
  if (rec.regraDia === "ultimoUtil") return cal.proximoUtil(iso3(ano, mes, ult), -1);
  if (rec.regraDia === "util") {
    let n = 0;
    for (let d = 1; d <= ult; d++) {
      const iso = iso3(ano, mes, d);
      if (cal.util(iso) && ++n === rec.dia) return iso;
    }
    return cal.proximoUtil(iso3(ano, mes, ult), -1); // mês com menos dias úteis
  }
  return iso3(ano, mes, Math.min(rec.dia || 1, ult));
}

function ajustar(iso, rec, cal) {
  if (cal.util(iso) || rec.ajuste === "manter") return iso;
  return cal.proximoUtil(iso, rec.ajuste === "antecipar" ? -1 : 1);
}

// Segunda-feira da semana (para contar semanas no quinzenal).
const segunda = (iso) => somarDias(iso, -((diaSemana(iso) + 6) % 7));

// Ocorrências de uma rotina entre "de" e "ate" (inclusive), pela data efetiva.
// Cada uma tem "chave" (data nominal, que identifica a ocorrência) e "data" (efetiva).
export function ocorrencias(rotina, de, ate, cal) {
  const rec = rotina.repeticao;
  const inicio = rotina.inicio;
  const fim = rotina.fim || null;
  const out = [];
  const add = (chave, data) => {
    if (chave < inicio || (fim && chave > fim)) return;
    if (data >= de && data <= ate) out.push({ chave, data });
  };
  if (rec.tipo === "unica") {
    add(inicio, inicio);
    return out;
  }
  // Margem para ajustes que atravessam o intervalo.
  const a = somarDias(de, -10) < inicio ? inicio : somarDias(de, -10);
  const b = somarDias(ate, 10);
  if (a > b) return out;
  if (rec.tipo === "diaria") {
    for (let d = a; d <= b; d = somarDias(d, 1)) if (rec.diasUteis === false || cal.util(d)) add(d, d);
    return out;
  }
  if (rec.tipo === "semanal" || rec.tipo === "quinzenal") {
    const dias = rec.diasSemana?.length ? rec.diasSemana : [diaSemana(inicio)];
    const base = segunda(inicio);
    for (let d = a; d <= b; d = somarDias(d, 1)) {
      if (!dias.includes(diaSemana(d))) continue;
      if (rec.tipo === "quinzenal" && (diasEntre(base, segunda(d)) / 7) % 2 !== 0) continue;
      add(d, ajustar(d, rec, cal));
    }
    return out;
  }
  const passo = MESES_INTERVALO[rec.tipo];
  const [ai, mi] = inicio.split("-").map(Number);
  let [ano, mes] = a.split("-").map(Number);
  const [anoFim, mesFim] = b.split("-").map(Number);
  for (; ano < anoFim || (ano === anoFim && mes <= mesFim); mes === 12 ? ((mes = 1), ano++) : mes++) {
    const desde = (ano - ai) * 12 + (mes - mi);
    if (desde < 0 || desde % passo !== 0) continue;
    const nominal = diaDoMes(ano, mes, rec, cal);
    add(nominal, rec.regraDia === "fixo" || !rec.regraDia ? ajustar(nominal, rec, cal) : nominal);
  }
  return out;
}

export function descreverRepeticao(rec) {
  if (!rec) return "";
  if (rec.tipo === "unica") return "Avulsa";
  if (rec.tipo === "diaria") return rec.diasUteis === false ? "Todos os dias" : "Todo dia útil";
  if (rec.tipo === "semanal" || rec.tipo === "quinzenal") {
    const dias = (rec.diasSemana || []).map((d) => DIAS_SEMANA[d]).join(", ");
    return `${rec.tipo === "semanal" ? "Toda semana" : "A cada 2 semanas"}${dias ? ` (${dias})` : ""}`;
  }
  const quando =
    rec.regraDia === "ultimo" ? "último dia" : rec.regraDia === "ultimoUtil" ? "último dia útil" : rec.regraDia === "util" ? `${rec.dia}º dia útil` : `dia ${rec.dia}`;
  const freq = { mensal: "Todo mês", trimestral: "A cada 3 meses", semestral: "A cada 6 meses", anual: "Todo ano" }[rec.tipo];
  return `${freq}, ${quando}`;
}

// ---------------------------------------------------------------- lista do dia ---
// Junta as ocorrências calculadas com o que foi registrado (concluída, movida, reaberta).
// registros: Map "rotina|chave" → {movedTo, doneAt, doneBy, checks, reopenCount}
export function montarTarefas({ empresas, rotinasPorEmpresa, registros, cal, de, ate, hoje, config = {}, comAtrasadas = false }) {
  const atrasoDias = config.diasAtraso ?? 60;
  const itens = [];
  const inicioBusca = comAtrasadas ? somarDias(hoje, -atrasoDias) : de;
  for (const emp of empresas) {
    const lead = emp.members?.find((m) => m.lead)?.userId || null;
    for (const r of rotinasPorEmpresa.get(emp.id) || []) {
      if (!r.ativa) continue;
      // Movidas: a data efetiva pode sair do intervalo; busca com folga e filtra depois.
      for (const o of ocorrencias(r, somarDias(inicioBusca, -45), somarDias(ate, 45), cal)) {
        const reg = registros.get(`${emp.id}|${r.id}|${o.chave}`) || {};
        const data = reg.movedTo || o.data;
        const feita = !!reg.doneAt;
        let situacao = feita ? "feita" : data < hoje ? "atrasada" : data === hoje ? "hoje" : "futura";
        if (situacao === "atrasada" && r.repeticao.tipo === "diaria" && config.diariasNaoAtrasam) continue;
        const noIntervalo = data >= de && data <= ate;
        const atrasadaVisivel = comAtrasadas && situacao === "atrasada" && data >= inicioBusca;
        if (!noIntervalo && !atrasadaVisivel) continue;
        itens.push({
          empresaId: emp.id,
          empresa: emp.name,
          rotinaId: r.id,
          chave: o.chave,
          data,
          movida: !!reg.movedTo,
          nome: r.nome,
          prioridade: r.prioridade,
          responsavel: r.responsavel || lead,
          subitens: r.subitens || [],
          marcados: reg.checks || [],
          observacoes: r.observacoes || "",
          procedimento: procedimentoDaRotina(r, config.modelos),
          setor: setorDaRotina(r, config.modelos),
          avulsa: r.repeticao.tipo === "unica",
          repeticao: descreverRepeticao(r.repeticao),
          situacao,
          feitaEm: reg.doneAt || null,
          feitaPor: reg.doneByName || null,
          reaberturas: reg.reopenCount || 0,
        });
      }
    }
  }
  const pesoPrioridade = { alta: 0, media: 1, baixa: 2 };
  itens.sort((x, y) => (x.data < y.data ? -1 : x.data > y.data ? 1 : pesoPrioridade[x.prioridade] - pesoPrioridade[y.prioridade] || x.empresa.localeCompare(y.empresa, "pt-BR") || x.nome.localeCompare(y.nome, "pt-BR")));
  return itens;
}

// --------------------------------------------------------------------- validação ---
class ErroTarefa extends Error {}
const falha = (m) => {
  throw new ErroTarefa(m);
};
const ID = /^[a-z0-9-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const novoIdTarefa = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function texto(v, max, rotulo, obrigatorio = false) {
  const t = typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : falha(`${rotulo}: valor inválido.`);
  if (obrigatorio && !t) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) falha(`${rotulo}: até ${max} caracteres.`);
  return t;
}
const umDe = (v, lista, rotulo) => (lista.some(([k]) => k === v) ? v : falha(`${rotulo}: opção inválida.`));
function id(v, rotulo) {
  if (typeof v !== "string" || !ID.test(v)) falha(`${rotulo}: identificador inválido.`);
  return v;
}

// Serviço do catálogo da precificação ligado à tarefa (base do "Tempo real por serviço").
const SERVICO = /^[a-z0-9_-]{1,40}$/;
function servico(v, rotulo) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !SERVICO.test(v)) falha(`${rotulo}: serviço inválido.`);
  return v;
}

export function validarRepeticao(r, rotulo = "Repetição") {
  if (!r || typeof r !== "object") falha(`${rotulo}: inválida.`);
  const tipo = umDe(r.tipo, REPETICOES, rotulo);
  const out = { tipo };
  if (tipo === "diaria") out.diasUteis = r.diasUteis !== false;
  if (tipo === "semanal" || tipo === "quinzenal") {
    const dias = Array.isArray(r.diasSemana) ? [...new Set(r.diasSemana.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
    if (!dias.length) falha(`${rotulo}: escolha ao menos um dia da semana.`);
    out.diasSemana = dias;
    out.ajuste = umDe(r.ajuste || "postergar", AJUSTES, rotulo);
  }
  if (MESES_INTERVALO[tipo]) {
    out.regraDia = umDe(r.regraDia || "fixo", REGRAS_DIA, rotulo);
    if (out.regraDia === "fixo" || out.regraDia === "util") {
      const d = Number(r.dia);
      const max = out.regraDia === "fixo" ? 31 : 22;
      if (!Number.isInteger(d) || d < 1 || d > max) falha(`${rotulo}: informe o dia (1 a ${max}).`);
      out.dia = d;
    }
    if (out.regraDia === "fixo") out.ajuste = umDe(r.ajuste || "postergar", AJUSTES, rotulo);
  }
  return out;
}

// Setor = id do perfil de acesso; nulo = todos os setores (na rotina: segue a tarefa padrão).
function setor(v, rotulo) {
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : falha(`${rotulo}: setor inválido.`);
}

// Setor efetivo da rotina (o dela ou o da tarefa padrão de origem); nulo = todos os setores.
export function setorDaRotina(r, modelos = []) {
  return r.setor || (r.modelo ? modelos.find((m) => m.id === r.modelo)?.setor : null) || null;
}

// Link opcional (http/https); vazio = "".
export function linkOpcional(v, rotulo) {
  const link = typeof v === "string" ? v.trim() : "";
  if (!link) return "";
  let ok = false;
  try {
    ok = ["https:", "http:"].includes(new URL(link).protocol);
  } catch {}
  if (!ok || link.length > 1000) falha(`${rotulo}: informe um endereço começando com https://`);
  return link;
}

// Procedimento (página da Base de Conhecimento no Notion) da tarefa: o da rotina ou o da tarefa padrão.
export function procedimentoDaRotina(r, modelos = []) {
  return r.procedimento || (r.modelo ? modelos.find((m) => m.id === r.modelo)?.procedimento : "") || "";
}

function subitens(v, rotulo) {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v) || v.length > 30) falha(`${rotulo}: até 30 subitens.`);
  return v.map((s, i) => texto(s, 200, `${rotulo}: subitem ${i + 1}`, true));
}

// Rotinas de uma empresa (documento salvo de uma vez, com revisão).
export function validarRotinas(doc) {
  const lista = Array.isArray(doc?.rotinas) ? doc.rotinas : falha("Rotinas inválidas.");
  if (lista.length > 300) falha("No máximo 300 rotinas por empresa.");
  const ids = new Set();
  const rotinas = lista.map((r, i) => {
    const rot = `Tarefa ${i + 1}`;
    const rid = id(r?.id, rot);
    if (ids.has(rid)) falha(`${rot}: identificador repetido.`);
    ids.add(rid);
    const nome = texto(r.nome, 160, `${rot}: nome`, true);
    const inicio = isoValida(r.inicio) ? r.inicio : falha(`${nome}: data de início inválida.`);
    const fim = r.fim ? (isoValida(r.fim) ? r.fim : falha(`${nome}: data de fim inválida.`)) : null;
    if (fim && fim < inicio) falha(`${nome}: o fim é anterior ao início.`);
    const responsavel = r.responsavel ? (typeof r.responsavel === "string" && UUID.test(r.responsavel) ? r.responsavel.toLowerCase() : falha(`${nome}: responsável inválido.`)) : null;
    return {
      id: rid,
      modelo: r.modelo ? id(r.modelo, `${nome}: modelo`) : null,
      // null = usa o serviço da tarefa padrão (se veio de uma).
      servico: servico(r.servico, nome),
      setor: setor(r.setor, nome),
      // "" = usa o procedimento da tarefa padrão (se veio de uma).
      procedimento: linkOpcional(r.procedimento, `${nome}: procedimento`),
      nome,
      prioridade: umDe(r.prioridade || "media", PRIORIDADES_TAREFA, `${nome}: prioridade`),
      responsavel,
      inicio,
      fim,
      repeticao: validarRepeticao(r.repeticao, nome),
      subitens: subitens(r.subitens, nome),
      observacoes: texto(r.observacoes, 4000, `${nome}: observações`),
      ativa: r.ativa !== false,
    };
  });
  return { versao: 1, rotinas };
}

// Configuração geral: regras, feriados, tarefas padrão e checklist padrão.
export function configVazia() {
  return { versao: 1, diariasNaoAtrasam: false, diasAtraso: 60, carnaval: true, corpusChristi: true, quartaCinzas: false, feriados: [], modelos: [], checklist: [] };
}
export function validarConfig(doc) {
  if (!doc || typeof doc !== "object") falha("Configuração inválida.");
  const diasAtraso = Number(doc.diasAtraso ?? 60);
  if (!Number.isInteger(diasAtraso) || diasAtraso < 1 || diasAtraso > 365) falha("Dias de atraso considerados: de 1 a 365.");
  const feriados = (Array.isArray(doc.feriados) ? doc.feriados : []).map((f, i) => {
    const rot = `Feriado ${i + 1}`;
    if (!isoValida(f?.data)) falha(`${rot}: data inválida.`);
    return { data: f.data, nome: texto(f.nome, 120, `${rot}: nome`, true), anual: f.anual === true, tipo: f.tipo === "util" ? "util" : "feriado" };
  });
  if (feriados.length > 200) falha("No máximo 200 feriados cadastrados.");
  const idsM = new Set();
  const modelos = (Array.isArray(doc.modelos) ? doc.modelos : []).map((m, i) => {
    const rot = `Tarefa padrão ${i + 1}`;
    const mid = id(m?.id, rot);
    if (idsM.has(mid)) falha(`${rot}: identificador repetido.`);
    idsM.add(mid);
    const nome = texto(m.nome, 160, `${rot}: nome`, true);
    return {
      id: mid,
      nome,
      servico: servico(m.servico, nome),
      setor: setor(m.setor, nome),
      procedimento: linkOpcional(m.procedimento, `${nome}: procedimento`),
      prioridade: umDe(m.prioridade || "media", PRIORIDADES_TAREFA, `${nome}: prioridade`),
      repeticao: validarRepeticao(m.repeticao, nome),
      subitens: subitens(m.subitens, nome),
      observacoes: texto(m.observacoes, 4000, `${nome}: observações`),
    };
  });
  if (modelos.length > 300) falha("No máximo 300 tarefas padrão.");
  const idsC = new Set();
  const checklist = (Array.isArray(doc.checklist) ? doc.checklist : []).map((c, i) => {
    const rot = `Item ${i + 1} do checklist padrão`;
    const cid = id(c?.id, rot);
    if (idsC.has(cid)) falha(`${rot}: identificador repetido.`);
    idsC.add(cid);
    const prazo = c.prazoDias === null || c.prazoDias === undefined || c.prazoDias === "" ? null : Number(c.prazoDias);
    if (prazo !== null && (!Number.isInteger(prazo) || prazo < 0 || prazo > 365)) falha(`${rot}: prazo de 0 a 365 dias.`);
    const nome = texto(c.nome, 160, `${rot}: nome`, true);
    return { id: cid, nome, descricao: texto(c.descricao, 1000, `${rot}: descrição`), prazoDias: prazo, procedimento: linkOpcional(c.procedimento, `${nome}: procedimento`), setor: setor(c.setor, nome) };
  });
  if (checklist.length > 100) falha("No máximo 100 itens no checklist padrão.");
  return {
    versao: 1,
    diariasNaoAtrasam: doc.diariasNaoAtrasam === true,
    diasAtraso,
    carnaval: doc.carnaval !== false,
    corpusChristi: doc.corpusChristi !== false,
    quartaCinzas: doc.quartaCinzas === true,
    feriados,
    modelos,
    checklist,
  };
}

// Item do checklist de uma empresa.
export function validarItemChecklist(c) {
  if (!c || typeof c !== "object") falha("Item inválido.");
  const prazo = c.prazo ? (isoValida(c.prazo) ? c.prazo : falha("Prazo inválido.")) : null;
  const link = linkOpcional(c.link, "Link");
  return {
    nome: texto(c.nome, 160, "Nome do item", true),
    descricao: texto(c.descricao, 1000, "Descrição"),
    responsavel: c.responsavel ? (typeof c.responsavel === "string" && UUID.test(c.responsavel) ? c.responsavel.toLowerCase() : falha("Responsável inválido.")) : null,
    prazo,
    link,
    setor: setor(c.setor, "Item"),
  };
}

export { ErroTarefa };
