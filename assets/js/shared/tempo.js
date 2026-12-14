// Tempo: formatação de durações, períodos, validação de lançamentos e agregações dos
// relatórios. Usado pela interface e pelo servidor. Horários sempre no fuso de Brasília.
import { diasEntre, isoValida, somarDias } from "./tarefas.js";

const FUSO = "America/Sao_Paulo";

// 3725 → "1:02"; com segundos → "1:02:05".
export function formatarDuracao(segundos, comSegundos = false) {
  const s = Math.max(0, Math.floor(segundos || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const base = `${h}:${String(m).padStart(2, "0")}`;
  return comSegundos ? `${base}:${String(s % 60).padStart(2, "0")}` : base;
}

// Partes de data/hora de um instante no fuso de Brasília.
export function partesBrasil(instante) {
  const d = instante instanceof Date ? instante : new Date(instante);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

// Períodos prontos para os relatórios.
export function periodo(tipo, hoje) {
  const [a, m] = hoje.split("-").map(Number);
  const inicioMes = `${hoje.slice(0, 8)}01`;
  const fimMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
  if (tipo === "hoje") return { de: hoje, ate: hoje };
  if (tipo === "ontem") return { de: somarDias(hoje, -1), ate: somarDias(hoje, -1) };
  if (tipo === "semana") {
    const seg = somarDias(hoje, -((new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { de: seg, ate: somarDias(seg, 6) };
  }
  if (tipo === "mesPassado") {
    const ano = m === 1 ? a - 1 : a;
    const mes = m === 1 ? 12 : m - 1;
    return { de: `${ano}-${String(mes).padStart(2, "0")}-01`, ate: fimMes(ano, mes) };
  }
  if (tipo === "90dias") return { de: somarDias(hoje, -89), ate: hoje };
  return { de: inicioMes, ate: fimMes(a, m) };
}

export function validarPeriodo(de, ate, maxDias = 370) {
  if (!isoValida(de) || !isoValida(ate)) throw new Error("Período inválido.");
  if (ate < de) throw new Error("O fim do período é anterior ao início.");
  if (diasEntre(de, ate) > maxDias) throw new Error("Escolha um período de até um ano.");
  return { de, ate };
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
// Lançamento manual ou ajuste: data, hora de início e de fim (fim menor que início = dia seguinte).
export function validarLancamento(l) {
  if (!l || typeof l !== "object") throw new Error("Dados inválidos.");
  if (!isoValida(l.data)) throw new Error("Informe a data.");
  if (!HORA.test(l.inicio || "")) throw new Error("Informe a hora de início (hh:mm).");
  if (!HORA.test(l.fim || "")) throw new Error("Informe a hora de término (hh:mm).");
  if (l.inicio === l.fim) throw new Error("O término deve ser diferente do início.");
  const pausas = l.pausas === "" || l.pausas === null || l.pausas === undefined ? 0 : Number(l.pausas);
  if (!Number.isInteger(pausas) || pausas < 0 || pausas > 1440) throw new Error("Pausas: informe os minutos (número inteiro).");
  const dataFim = l.fim < l.inicio ? somarDias(l.data, 1) : l.data;
  const minutos = (Date.parse(`${dataFim}T${l.fim}:00Z`) - Date.parse(`${l.data}T${l.inicio}:00Z`)) / 60000;
  if (pausas >= minutos) throw new Error("As pausas não podem ocupar todo o período.");
  const obs = typeof l.observacao === "string" ? l.observacao.trim() : "";
  if (obs.length > 500) throw new Error("Observação: até 500 caracteres.");
  return { inicio: `${l.data}T${l.inicio}:00`, fim: `${dataFim}T${l.fim}:00`, pausas, observacao: obs, minutos: minutos - pausas };
}

// Agregações a partir dos registros (entries) e das pausas devolvidos pelo banco.
export function resumirTempo(entries, pausas = []) {
  const porEmpresa = new Map();
  const porPessoa = new Map();
  const porDia = new Map();
  let total = 0;
  for (const e of entries) {
    total += e.seconds;
    const dia = partesBrasil(e.startedAt).data;
    const emp = porEmpresa.get(e.companyId) || { id: e.companyId, nome: e.companyName, segundos: 0, sessoes: 0, pessoas: new Set() };
    emp.segundos += e.seconds;
    emp.sessoes++;
    emp.pessoas.add(e.userName);
    porEmpresa.set(e.companyId, emp);
    const p = porPessoa.get(e.userId) || { id: e.userId, nome: e.userName, segundos: 0, sessoes: 0, dias: new Set(), pausas: 0, segundosPausa: 0, empresas: new Set() };
    p.segundos += e.seconds;
    p.sessoes++;
    p.dias.add(dia);
    p.empresas.add(e.companyId);
    porPessoa.set(e.userId, p);
    porDia.set(dia, (porDia.get(dia) || 0) + e.seconds);
  }
  const dono = new Map(entries.map((e) => [e.id, e.userId]));
  const agora = Date.now();
  for (const x of pausas) {
    const p = porPessoa.get(dono.get(x.s));
    if (!p) continue;
    p.pausas++;
    p.segundosPausa += Math.max(0, Math.round(((x.b ? Date.parse(x.b) : agora) - Date.parse(x.a)) / 1000));
  }
  const ordenar = (m) => [...m.values()].sort((a, b) => b.segundos - a.segundos || a.nome.localeCompare(b.nome, "pt-BR"));
  return {
    total,
    sessoes: entries.length,
    revisar: entries.filter((e) => e.review).length,
    empresas: ordenar(porEmpresa).map((e) => ({ ...e, pessoas: [...e.pessoas].sort() })),
    pessoas: ordenar(porPessoa).map((p) => ({ ...p, dias: p.dias.size, empresas: p.empresas.size, mediaDia: p.dias.size ? p.segundos / p.dias.size : 0 })),
    dias: [...porDia.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([data, segundos]) => ({ data, segundos })),
  };
}

// ------------------------------------------------------------------- Fechar o dia ---
// Minutos do dia (0–1440) ↔ "hh:mm".
export const paraHora = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const deHora = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

// Junta intervalos [a, b] que se tocam ou se sobrepõem.
function juntar(lista) {
  const ord = lista.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of ord) {
    const ult = out.at(-1);
    if (ult && a <= ult[1]) ult[1] = Math.max(ult[1], b);
    else out.push([a, b]);
  }
  return out;
}
// Partes de [a, b] que não estão em nenhum dos intervalos ocupados.
function livres([a, b], ocupados) {
  const out = [];
  let ini = a;
  for (const [x, y] of juntar(ocupados)) {
    if (y <= ini || x >= b) continue;
    if (x > ini) out.push([ini, Math.min(x, b)]);
    ini = Math.max(ini, y);
    if (ini >= b) break;
  }
  if (ini < b) out.push([ini, b]);
  return out;
}

// Sugestões para fechar o dia a partir da resposta de /api/time?view=day:
// - compromissos da Agenda (com empresa) no horário ainda sem registro;
// - tarefas concluídas sem tempo ligado: 15 min terminando na conclusão (ou logo antes do
//   que estiver no caminho);
// - lacunas de 15 min ou mais entre o primeiro e o último horário com atividade.
// Horários em minutos do dia; só até "agora" quando o dia é hoje.
export function sugerirFechamento(d, { minutosTarefa = 15, lacunaMinima = 15 } = {}) {
  const dia = d.date;
  const min = (txt) => {
    const [data, hora] = String(txt).split("T");
    if (data < dia) return 0;
    if (data > dia) return 1440;
    return deHora(hora.slice(0, 5));
  };
  const limite = dia === d.today ? min(d.now) : 1440;
  const ocupados = d.entries.map((e) => [min(e.start), Math.min(min(e.end), 1440)]);
  const registrado = Math.round(d.entries.reduce((t, e) => t + (e.seconds || 0), 0) / 60);
  const sugestoes = [];

  for (const e of d.events) {
    const intervalo = [min(e.start), Math.min(min(e.end), limite)];
    if (intervalo[1] <= intervalo[0]) continue;
    for (const [a, b] of livres(intervalo, ocupados)) {
      if (b - a < 5) continue;
      sugestoes.push({ tipo: "agenda", titulo: e.title, companyId: e.companyId, empresa: e.company, inicio: a, fim: b });
      ocupados.push([a, b]);
    }
  }
  for (const t of d.tasks) {
    if (t.hasTime) continue;
    let fim = Math.min(min(t.doneAt), limite);
    let inicio = fim - minutosTarefa;
    for (let i = 0; i < 50 && inicio >= 0; i++) {
      const no = juntar(ocupados).find(([x, y]) => x < fim && y > inicio);
      if (!no) break;
      fim = no[0];
      inicio = fim - minutosTarefa;
    }
    if (inicio < 0) continue;
    sugestoes.push({ tipo: "tarefa", titulo: t.name || "Tarefa", companyId: t.companyId, empresa: t.company, routineId: t.routineId, key: t.key, inicio, fim });
    ocupados.push([inicio, fim]);
  }
  const blocos = juntar(ocupados);
  if (blocos.length > 1)
    for (const [a, b] of livres([blocos[0][0], blocos.at(-1)[1]], blocos))
      if (b - a >= lacunaMinima) sugestoes.push({ tipo: "lacuna", titulo: "Período sem registro", companyId: null, empresa: null, inicio: a, fim: b });
  sugestoes.sort((x, y) => x.inicio - y.inicio);
  return { registrado, sugestoes, limite };
}
