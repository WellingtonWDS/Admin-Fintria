// Rentabilidade: receita × gasto da operação por empresa, capacidade da equipe, previsto × real,
// tendência com projeção e simulador. Usado pelo servidor (cálculo) e pela interface (simulador).
//
//   receita da empresa  = mensalidade vigente no mês + receitas avulsas do mês
//   gasto da operação   = custo mensal do Custo da hora (Precificação) ou valor informado no mês
//   valor do minuto     = gasto da operação ÷ minutos apontados no mês (empresas consideradas)
//   gasto da empresa    = minutos apontados na empresa × valor do minuto
//   resultado           = receita − imposto sobre a receita − gasto
import { mensalidadeNoMes } from "./empresas.js";
import { calcularHora } from "./precificacao.js";
import { criarCalendario, somarDias } from "./tarefas.js";

export const ATIVAS = new Set(["ativa", "implantacao"]);

export const mesIso = (iso) => `${iso.slice(0, 7)}-01`;
export function somarMeses(mes, n) {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
export const fimDoMes = (mes) => somarDias(somarMeses(mes, 1), -1);
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const rotuloMes = (mes) => `${MESES[Number(mes.slice(5, 7)) - 1]}/${mes.slice(2, 4)}`;
export const rotuloMesLongo = (mes) => `${MESES_LONGOS[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

// Dias úteis do mês (total e até "hoje", para proporcionalizar a capacidade do mês corrente).
export function diasUteis(mes, hoje, cal) {
  let total = 0;
  let ate = 0;
  for (let d = mes, fim = fimDoMes(mes); d <= fim; d = somarDias(d, 1)) {
    if (!cal.util(d)) continue;
    total++;
    if (d <= hoje) ate++;
  }
  return { total, ate: hoje >= fimDoMes(mes) ? total : hoje < mes ? 0 : ate };
}

// A empresa é cliente no mês? (início do contrato antes do fim do mês e fim depois do início)
function clienteNoMes(c, mes) {
  if (c.clientSince && c.clientSince > fimDoMes(mes)) return false;
  if (c.contractEnd && c.contractEnd < mes) return false;
  return true;
}

// Gasto da operação do mês: valor informado ou custo mensal do Custo da hora.
export function gastoDoMes(dados, mes) {
  const reg = dados.months.find((m) => m.month === mes);
  const hora = dados.costs ? calcularHora(dados.costs) : null;
  if (reg?.source === "informado") return { valor: Number(reg.amount), origem: "informado", registro: reg, impostoPct: dados.costs?.impostoPct || 0 };
  return { valor: hora ? hora.custoMensal : 0, origem: "custos", registro: reg || null, semCustos: !hora, impostoPct: dados.costs?.impostoPct || 0 };
}

// Cálculo de um mês. opcoes: { horasAdmin, desativadas }; hoje: AAAA-MM-DD.
export function calcularMes(dados, mes, { horasAdmin = false, desativadas = false } = {}, hoje) {
  const pessoas = new Map(dados.people.map((p) => [p.id, p]));
  const contaPessoa = (uid) => horasAdmin || !pessoas.get(uid)?.admin;
  const tempoMes = dados.time.filter((t) => t.m === mes && contaPessoa(t.u));
  const minutosEmpresa = new Map();
  const minutosPessoa = new Map();
  for (const t of tempoMes) {
    minutosEmpresa.set(t.c, (minutosEmpresa.get(t.c) || 0) + t.s / 60);
    minutosPessoa.set(t.u, (minutosPessoa.get(t.u) || 0) + t.s / 60);
  }
  const extras = dados.extras.filter((e) => e.month === mes);

  const empresas = [];
  for (const c of dados.companies) {
    const minutos = minutosEmpresa.get(c.id) || 0;
    const fee = clienteNoMes(c, mes) ? mensalidadeNoMes(c.fees, mes) : null;
    const avulsas = extras.filter((e) => e.companyId === c.id);
    const mensalidade = fee ? Number(fee.amount) : 0;
    const somaAvulsas = avulsas.reduce((a, e) => a + Number(e.amount), 0);
    const considerada = ATIVAS.has(c.status) || desativadas;
    if (!considerada) continue;
    // Sem receita nem tempo no mês: só aparece se for cliente ativa no mês (ex.: mensalidade não cadastrada).
    if (!mensalidade && !somaAvulsas && !minutos && (!ATIVAS.has(c.status) || !clienteNoMes(c, mes))) continue;
    const previsto = c.planned ?? (c.plan ? Math.round(c.plan.minutes) : null);
    empresas.push({
      id: c.id,
      nome: c.name,
      status: c.status,
      responsavel: c.lead,
      plano: c.plan ? `${c.plan.table} · ${c.plan.name}` : null,
      previsto,
      previstoManual: c.planned !== null && c.planned !== undefined,
      mensalidade,
      avulsas,
      receita: mensalidade + somaAvulsas,
      minutos,
    });
  }

  const gasto = gastoDoMes(dados, mes);
  const minutosTotal = empresas.reduce((a, e) => a + e.minutos, 0);
  const valorMinuto = minutosTotal > 0 ? gasto.valor / minutosTotal : 0;
  const fatorImposto = gasto.impostoPct / 100;
  for (const e of empresas) {
    e.imposto = e.receita * fatorImposto;
    e.gasto = e.minutos * valorMinuto;
    e.resultado = e.receita - e.imposto - e.gasto;
    e.margemPct = e.receita > 0 ? (e.resultado / e.receita) * 100 : null;
    e.semTrabalho = e.receita > 0 && e.minutos === 0;
    e.realPct = e.previsto ? (e.minutos / e.previsto) * 100 : null;
  }
  empresas.sort((a, b) => b.resultado - a.resultado || a.nome.localeCompare(b.nome, "pt-BR"));

  // Capacidade produtiva: carga de quem conta horas × horas apontadas por essas pessoas.
  const cal = criarCalendario(dados.calendar || {});
  const du = diasUteis(mes, hoje, cal);
  const fracao = du.total ? du.ate / du.total : 1;
  const equipe = dados.people
    .filter((p) => p.monthlyHours && p.countsHours && p.active && (horasAdmin || !p.admin))
    .map((p) => {
      const horas = (minutosPessoa.get(p.id) || 0) / 60;
      const carga = Number(p.monthlyHours);
      const cargaAteHoje = carga * fracao;
      return { id: p.id, nome: p.name, carga, cargaAteHoje, horas, ocupacaoPct: cargaAteHoje > 0 ? (horas / cargaAteHoje) * 100 : null };
    });
  // Quem apontou tempo sem perfil de equipe (ou sem contar horas) aparece à parte.
  const fora = [...minutosPessoa.entries()]
    .filter(([uid]) => !equipe.some((p) => p.id === uid))
    .map(([uid, min]) => ({ id: uid, nome: pessoas.get(uid)?.name || "Pessoa removida", horas: min / 60 }));
  const carga = equipe.reduce((a, p) => a + p.carga, 0);
  const cargaAteHoje = equipe.reduce((a, p) => a + p.cargaAteHoje, 0);
  const horasEquipe = equipe.reduce((a, p) => a + p.horas, 0);

  const receita = empresas.reduce((a, e) => a + e.receita, 0);
  const imposto = empresas.reduce((a, e) => a + e.imposto, 0);
  const gastoAlocado = minutosTotal > 0 ? gasto.valor : 0;
  return {
    mes,
    receita,
    mensalidades: empresas.reduce((a, e) => a + e.mensalidade, 0),
    avulsas: empresas.reduce((a, e) => a + e.receita - e.mensalidade, 0),
    imposto,
    impostoPct: gasto.impostoPct,
    gasto,
    gastoAlocado,
    // Sem tempo apontado o gasto não é distribuído entre as empresas, mas existe.
    resultado: receita - imposto - gasto.valor,
    margemPct: receita > 0 ? ((receita - imposto - gasto.valor) / receita) * 100 : null,
    minutos: minutosTotal,
    valorMinuto,
    valorHora: valorMinuto * 60,
    empresas,
    capacidade: { carga, cargaAteHoje, horas: horasEquipe, ocupacaoPct: cargaAteHoje > 0 ? (horasEquipe / cargaAteHoje) * 100 : null, diasUteis: du, equipe, fora },
  };
}

// Projeção linear (mínimos quadrados) dos próximos n valores.
export function projetar(valores, n = 3) {
  const pts = valores.map((y, x) => [x, y]).filter(([, y]) => Number.isFinite(y));
  if (pts.length < 2) return Array(n).fill(pts.length ? pts[0][1] : 0);
  const mx = pts.reduce((a, [x]) => a + x, 0) / pts.length;
  const my = pts.reduce((a, [, y]) => a + y, 0) / pts.length;
  const den = pts.reduce((a, [x]) => a + (x - mx) ** 2, 0);
  const b = den ? pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0) / den : 0;
  const a = my - b * mx;
  return Array.from({ length: n }, (_, i) => a + b * (valores.length + i));
}

// Tendência: os meses informados (mais antigo primeiro) + projeção de 3 meses.
export function tendencia(dados, meses, opcoes, hoje) {
  const serie = meses.map((m) => {
    const r = calcularMes(dados, m, opcoes, hoje);
    return { mes: m, receita: r.receita, gasto: r.gasto.valor, resultado: r.resultado, horas: r.minutos / 60, ocupacaoPct: r.capacidade.ocupacaoPct };
  });
  // O mês corrente ainda não fechou: fica fora da base da projeção.
  const base = serie.filter((s) => s.mes < mesIso(hoje) && (s.receita || s.gasto));
  const proj = (k) => projetar(base.map((s) => s[k]), 3);
  const [rec, gas] = [proj("receita"), proj("gasto")];
  const ultimo = meses.at(-1);
  const projecao = [1, 2, 3].map((i) => ({ mes: somarMeses(ultimo, i), receita: Math.max(0, rec[i - 1]), gasto: Math.max(0, gas[i - 1]) })).map((p) => ({ ...p, resultado: p.receita - p.gasto }));
  return { serie, projecao, baseMeses: base.length };
}

// Simulador: parte do mês calculado e aplica as mudanças.
// sim: { clientes, mensalidadeMedia, horasPorCliente, pessoas, cargaPorPessoa, custoPorPessoa, custoExtra }
export function simular(r, sim) {
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const receita = r.receita + n(sim.clientes) * n(sim.mensalidadeMedia);
  const imposto = (receita * r.impostoPct) / 100;
  const gasto = r.gasto.valor + n(sim.pessoas) * n(sim.custoPorPessoa) + n(sim.custoExtra);
  const horas = r.minutos / 60 + n(sim.clientes) * n(sim.horasPorCliente);
  const carga = r.capacidade.carga + n(sim.pessoas) * n(sim.cargaPorPessoa);
  const resultado = receita - imposto - gasto;
  return {
    receita,
    imposto,
    gasto,
    resultado,
    margemPct: receita > 0 ? (resultado / receita) * 100 : null,
    horas,
    carga,
    // Ocupação do mês cheio: horas necessárias ÷ carga da equipe.
    ocupacaoPct: carga > 0 ? (horas / carga) * 100 : null,
    valorHora: horas > 0 ? gasto / horas : 0,
    horasLivres: carga - horas,
  };
}

// Validação das gravações.
export function validarGasto(v) {
  if (!v || !["custos", "informado"].includes(v.source)) throw new Error("Escolha a origem do gasto.");
  const amount = v.source === "informado" ? Number(v.amount) : null;
  if (v.source === "informado" && (!Number.isFinite(amount) || amount < 0 || amount > 1e8)) throw new Error("Informe o gasto da operação do mês.");
  const notes = typeof v.notes === "string" ? v.notes.trim() : "";
  if (notes.length > 500) throw new Error("Observação: até 500 caracteres.");
  return { source: v.source, amount: amount === null ? null : Math.round(amount * 100) / 100, notes };
}
export function validarAvulsa(v) {
  const description = typeof v?.description === "string" ? v.description.trim() : "";
  if (!description || description.length > 160) throw new Error("Descreva a receita avulsa (até 160 caracteres).");
  const amount = Number(v.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e7) throw new Error("Informe o valor da receita avulsa.");
  return { description, amount: Math.round(amount * 100) / 100 };
}
