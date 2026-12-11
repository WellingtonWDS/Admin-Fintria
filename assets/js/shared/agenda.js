// Agenda: validação de compromissos, datas do calendário e conversão de/para o Google Agenda.
// Comum ao navegador e ao servidor. Horários sempre de Brasília, no formato "AAAA-MM-DDTHH:MM".
import { diaSemana, diasEntre, isoValida, somarDias } from "./tarefas.js";

export const FUSO = "America/Sao_Paulo";
export const MAX_DIAS_EVENTO = 62;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ErroAgenda extends Error {}
const falha = (m) => {
  throw new ErroAgenda(m);
};
function texto(v, max, rotulo, obrigatorio = false) {
  if (v !== null && v !== undefined && typeof v !== "string") falha(`${rotulo}: valor inválido.`);
  const t = (v || "").trim();
  if (obrigatorio && !t) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) falha(`${rotulo}: até ${max} caracteres.`);
  return t;
}

export const horaValida = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const minutosDe = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const dataDe = (local) => local.slice(0, 10);
export const horaDe = (local) => local.slice(11, 16);

// Formulário → compromisso. Entrada: {title, description, location, allDay, date, endDate,
// startTime, endTime, participants, private}. Dia inteiro: o último dia conta (inclusive).
export function validarEvento(v) {
  if (!v || typeof v !== "object") falha("Dados inválidos.");
  const title = texto(v.title, 160, "Título", true);
  const description = texto(v.description, 5000, "Descrição");
  const location = texto(v.location, 500, "Local ou link");
  const allDay = v.allDay === true;
  if (!isoValida(v.date)) falha("Informe a data.");
  const endDate = v.endDate ? v.endDate : v.date;
  if (!isoValida(endDate)) falha("Data final inválida.");
  if (endDate < v.date) falha("A data final não pode ser antes da inicial.");
  if (diasEntre(v.date, endDate) > MAX_DIAS_EVENTO) falha(`O compromisso pode durar até ${MAX_DIAS_EVENTO} dias.`);
  let start, end;
  if (allDay) {
    start = `${v.date}T00:00`;
    end = `${endDate}T00:00`;
  } else {
    if (!horaValida(v.startTime)) falha("Informe o horário de início.");
    if (!horaValida(v.endTime)) falha("Informe o horário de término.");
    start = `${v.date}T${v.startTime}`;
    end = `${endDate}T${v.endTime}`;
    if (end <= start) falha("O término deve ser depois do início.");
  }
  const lista = v.participants === undefined || v.participants === null ? [] : v.participants;
  if (!Array.isArray(lista) || lista.length > 30 || lista.some((p) => typeof p !== "string" || !UUID.test(p))) falha("Participantes inválidos.");
  return { title, description, location, allDay, start, end, participants: [...new Set(lista.map((p) => p.toLowerCase()))], private: v.private === true };
}

// Compromisso → valores do formulário.
export function eventoParaFormulario(ev) {
  return {
    title: ev.title,
    description: ev.description || "",
    location: ev.location || "",
    allDay: !!ev.allDay,
    date: dataDe(ev.start),
    endDate: dataDe(ev.end),
    startTime: ev.allDay ? "" : horaDe(ev.start),
    endTime: ev.allDay ? "" : horaDe(ev.end),
    participants: ev.participants || [],
    private: !!ev.private,
  };
}

// ------------------------------------------------------------------- calendário ---
export const inicioSemana = (iso) => somarDias(iso, -((diaSemana(iso) + 6) % 7)); // segunda-feira
export function gradeMes(mes) {
  const de = inicioSemana(`${mes}-01`);
  return { de, ate: somarDias(de, 41) };
}
export function somarMes(mes, n) {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

// Dias em que o compromisso aparece. Com horário, terminar à 00:00 não ocupa o dia seguinte.
export function diasDoEvento(ev) {
  const ini = dataDe(ev.start);
  let fim = dataDe(ev.end);
  if (!ev.allDay && fim > ini && horaDe(ev.end) === "00:00") fim = somarDias(fim, -1);
  const dias = [];
  for (let d = ini; d <= fim && dias.length <= MAX_DIAS_EVENTO; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

// Ocupa o dia como bloco "dia inteiro" (sem horário, ou atravessa o dia todo).
export function noTopoDoDia(ev, dia) {
  if (ev.allDay) return true;
  const ini = ev.start <= `${dia}T00:00` ? 0 : minutosDe(horaDe(ev.start));
  const fim = ev.end >= `${somarDias(dia, 1)}T00:00` ? 1440 : minutosDe(horaDe(ev.end));
  return ini === 0 && fim === 1440;
}

// Compromissos com horário de um dia, em colunas quando se sobrepõem.
// Devolve [{ev, ini, fim, col, cols}] com minutos desde 00:00 (recortados ao dia).
export function distribuirDia(eventos, dia) {
  const amanha = `${somarDias(dia, 1)}T00:00`;
  const itens = eventos
    .filter((ev) => !ev.allDay && ev.start < amanha && ev.end > `${dia}T00:00` && !noTopoDoDia(ev, dia))
    .map((ev) => ({
      ev,
      ini: ev.start <= `${dia}T00:00` ? 0 : minutosDe(horaDe(ev.start)),
      fim: ev.end >= amanha ? 1440 : minutosDe(horaDe(ev.end)),
    }))
    .sort((a, b) => a.ini - b.ini || b.fim - a.fim);
  // Grupos de compromissos encadeados por sobreposição; em cada grupo, a primeira coluna livre.
  let grupo = [];
  let fimGrupo = -1;
  const fechar = () => {
    const cols = Math.max(1, ...grupo.map((g) => g.col + 1));
    for (const g of grupo) g.cols = cols;
    grupo = [];
  };
  for (const it of itens) {
    const fimVisual = Math.max(it.fim, it.ini + 20); // blocos curtos ocupam ao menos 20 min na tela
    if (it.ini >= fimGrupo && grupo.length) fechar();
    const ocupadas = new Set(grupo.filter((g) => Math.max(g.fim, g.ini + 20) > it.ini).map((g) => g.col));
    let col = 0;
    while (ocupadas.has(col)) col++;
    it.col = col;
    grupo.push(it);
    fimGrupo = Math.max(fimGrupo, fimVisual);
  }
  if (grupo.length) fechar();
  return itens;
}

// ------------------------------------------------------------------------ Google ---
// Instante (ISO com fuso) → horário local de Brasília "AAAA-MM-DDTHH:MM".
export function localDeInstante(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Evento do Google → item da agenda (só leitura). Ignora cancelados e os enviados por este sistema.
export function googleParaItem(g) {
  if (!g || g.status === "cancelled" || g.extendedProperties?.private?.fintriaId) return null;
  let start, end, allDay;
  if (g.start?.date) {
    allDay = true;
    start = `${g.start.date}T00:00`;
    const fimExclusivo = g.end?.date || somarDias(g.start.date, 1);
    end = `${somarDias(fimExclusivo, -1) < g.start.date ? g.start.date : somarDias(fimExclusivo, -1)}T00:00`;
  } else {
    allDay = false;
    start = localDeInstante(g.start?.dateTime);
    end = localDeInstante(g.end?.dateTime || g.start?.dateTime);
    if (!start || !end) return null;
  }
  const link = typeof g.htmlLink === "string" && g.htmlLink.startsWith("https://") ? g.htmlLink : "";
  return {
    id: String(g.id || ""),
    title: String(g.summary || "(sem título)").slice(0, 300),
    location: String(g.location || "").slice(0, 500),
    allDay,
    start,
    end,
    link,
  };
}

// Compromisso deste sistema → corpo do evento na API do Google Agenda.
export function eventoParaGoogle(ev) {
  const quando = ev.allDay
    ? { start: { date: dataDe(ev.start) }, end: { date: somarDias(dataDe(ev.end), 1) } }
    : { start: { dateTime: `${ev.start}:00`, timeZone: FUSO }, end: { dateTime: `${ev.end}:00`, timeZone: FUSO } };
  const partes = [];
  if (ev.company) partes.push(`Empresa: ${ev.company}`);
  if (ev.description) partes.push(ev.description);
  partes.push("Compromisso do Fintria Admin. Altere por lá: as mudanças feitas aqui no Google não voltam para o sistema.");
  return {
    summary: ev.company ? `${ev.title} (${ev.company})` : ev.title,
    description: partes.join("\n\n"),
    location: ev.location || "",
    ...quando,
    status: "confirmed",
    visibility: ev.private ? "private" : "default",
    extendedProperties: { private: { fintriaId: ev.id } },
  };
}

export { ErroAgenda };
