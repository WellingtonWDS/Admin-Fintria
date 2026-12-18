// Capacidade da equipe (Fase 17). Usado pelo servidor (cálculo do mês) e pela tela (simulação).
//
//   hora por dia      = carga mensal ÷ dias de segunda a sexta do mês
//   disponível no mês = hora por dia × (dias úteis − dias úteis de férias/ausência)
//                       (feriados e ausências reduzem; num mês sem feriado nem ausência = carga)
//   carga prevista    = tempo do plano (ou tempo contratado) das empresas de que a pessoa é a
//                       responsável principal
//   carga real        = tempo registrado pela pessoa no mês (em qualquer empresa)
import { criarCalendario, somarDias } from "./tarefas.js";
import { ATIVAS, fimDoMes } from "./rentabilidade.js";

export const LIMITE_CONTRATAR = 85; // % da capacidade prevista a partir do qual vale contratar
export const TIPOS_AUSENCIA = [
  ["ferias", "Férias"],
  ["ausencia", "Ausência"],
];

const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);

// Horas disponíveis de uma pessoa no mês. ausencias: [{from, to}] da pessoa.
export function horasDisponiveis(carga, mes, cal, ausencias, hoje) {
  let semana = 0;
  let uteis = 0;
  let ausente = 0;
  let uteisAteHoje = 0;
  for (let d = mes, fim = fimDoMes(mes); d <= fim; d = somarDias(d, 1)) {
    const dia = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dia > 0 && dia < 6) semana++;
    if (!cal.util(d)) continue;
    if (ausencias.some((a) => a.from <= d && d <= a.to)) {
      ausente++;
      continue;
    }
    uteis++;
    if (d <= hoje) uteisAteHoje++;
  }
  const horaDia = semana ? Number(carga) / semana : 0;
  return { horaDia, diasUteis: uteis + ausente, diasAusente: ausente, disponivel: horaDia * uteis, disponivelAteHoje: horaDia * uteisAteHoje };
}

// dados: resposta de adm_api.capacity_data. opcoes.horasAdmin: inclui administradores.
export function calcularCapacidade(dados, mes, hoje, { horasAdmin = false } = {}) {
  const cal = criarCalendario(dados.calendar || {});
  const fim = fimDoMes(mes);
  const doMes = dados.absences.filter((a) => a.from <= fim && a.to >= mes);
  const empresas = dados.companies.filter((c) => ATIVAS.has(c.status));
  const equipe = dados.people
    .filter((p) => p.active && p.countsHours && Number(p.monthlyHours) > 0 && (horasAdmin || !p.admin))
    .map((p) => {
      const ausencias = doMes.filter((a) => a.userId === p.id);
      const h = horasDisponiveis(p.monthlyHours, mes, cal, ausencias, hoje);
      const minhas = empresas.filter((c) => c.leadId === p.id && c.planned).map((c) => ({ id: c.id, nome: c.name, horas: Number(c.planned) / 60 }));
      const previsto = minhas.reduce((t, c) => t + c.horas, 0);
      const real = Number(dados.time[p.id] || 0) / 60;
      return {
        id: p.id,
        nome: p.name,
        carga: Number(p.monthlyHours),
        ...h,
        ausencias,
        empresas: minhas.sort((a, b) => b.horas - a.horas || a.nome.localeCompare(b.nome, "pt-BR")),
        previsto,
        real,
        previstoPct: pct(previsto, h.disponivel),
        realPct: pct(real, h.disponivelAteHoje),
        folga: h.disponivel - previsto,
      };
    });
  const ids = new Set(equipe.map((p) => p.id));
  const semResponsavel = empresas.filter((c) => c.planned && !ids.has(c.leadId)).map((c) => ({ id: c.id, nome: c.name, horas: Number(c.planned) / 60 }));
  const semPrevisto = empresas.filter((c) => !c.planned).map((c) => ({ id: c.id, nome: c.name }));
  const soma = (k) => equipe.reduce((t, p) => t + p[k], 0);
  const previsto = soma("previsto") + semResponsavel.reduce((t, c) => t + c.horas, 0);
  const total = {
    disponivel: soma("disponivel"),
    disponivelAteHoje: soma("disponivelAteHoje"),
    previsto,
    real: soma("real"),
  };
  total.previstoPct = pct(total.previsto, total.disponivel);
  total.realPct = pct(total.real, total.disponivelAteHoje);
  total.folga = total.disponivel - total.previsto;
  equipe.sort((a, b) => (b.previstoPct ?? -1) - (a.previstoPct ?? -1) || a.nome.localeCompare(b.nome, "pt-BR"));
  return { mes, equipe, semResponsavel, semPrevisto, total, contratar: total.previstoPct !== null && total.previstoPct >= LIMITE_CONTRATAR };
}

// "Se entrar um cliente de `minutos` por mês, quem pode atender?" e se é hora de contratar.
export function simular(cap, minutos) {
  const horas = Math.max(0, Number(minutos) || 0) / 60;
  const pessoas = cap.equipe
    .map((p) => ({ id: p.id, nome: p.nome, folga: p.folga, depoisPct: pct(p.previsto + horas, p.disponivel), cabe: p.disponivel > 0 && p.previsto + horas <= p.disponivel * (LIMITE_CONTRATAR / 100) }))
    .sort((a, b) => b.folga - a.folga || a.nome.localeCompare(b.nome, "pt-BR"));
  const depoisPct = pct(cap.total.previsto + horas, cap.total.disponivel);
  // Pessoas a contratar para a equipe voltar ao limite, com a carga média de quem já está.
  const cargaMedia = cap.equipe.length ? cap.equipe.reduce((t, p) => t + p.carga, 0) / cap.equipe.length : 0;
  const excesso = cap.total.previsto + horas - cap.total.disponivel * (LIMITE_CONTRATAR / 100);
  const contratar = excesso > 0 ? (cargaMedia > 0 ? Math.ceil(excesso / (cargaMedia * (LIMITE_CONTRATAR / 100))) : 1) : 0;
  return { horas, pessoas, quemPode: pessoas.filter((p) => p.cabe), depoisPct, contratar, horasFaltando: Math.max(0, excesso) };
}

// Validação do cadastro de férias/ausência (servidor).
export function validarAusencia(b) {
  const tipo = TIPOS_AUSENCIA.some(([k]) => k === b?.kind) ? b.kind : null;
  if (!tipo) throw new Error("Escolha férias ou ausência.");
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(b.from || "") || !iso.test(b.to || "") || Number.isNaN(Date.parse(b.from)) || Number.isNaN(Date.parse(b.to))) throw new Error("Informe as datas de início e fim.");
  if (b.to < b.from) throw new Error("A data final é anterior à inicial.");
  const nota = typeof b.note === "string" ? b.note.trim() : "";
  if (nota.length > 200) throw new Error("Observação: até 200 caracteres.");
  return { kind: tipo, from: b.from, to: b.to, note: nota };
}
