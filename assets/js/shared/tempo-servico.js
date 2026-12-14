// Tempo real por serviço: junta o tempo registrado em cada tarefa das empresas com o serviço da
// precificação ligado a ela (na própria tarefa ou na tarefa padrão de onde ela veio).
// Base do relatório Precificação › Tempo real e da sugestão de tempo no editor da tabela.

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

// Período padrão: os últimos `meses` meses completos (o mês atual ainda está pela metade).
export function periodoPadrao(hojeIso, meses = 3) {
  const [a, m] = hojeIso.slice(0, 7).split("-").map(Number);
  const fim = new Date(Date.UTC(a, m - 2, 1));
  const ini = new Date(Date.UTC(a, m - 1 - meses, 1));
  return { de: ini.toISOString().slice(0, 7), ate: fim.toISOString().slice(0, 7) };
}

// Confere "AAAA-MM" e devolve o primeiro dia do mês (para o banco).
export function lerMes(v, rotulo) {
  if (typeof v !== "string" || !MES.test(v)) throw new Error(`${rotulo}: use o formato AAAA-MM.`);
  return `${v}-01`;
}

const media = (xs) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);

// dados: resposta de adm_api.pricing_time_data. servicos: catálogo [{ id, nome }].
export function tempoPorServico(dados, servicos = []) {
  const modelos = new Map((dados.templates || []).map((m) => [m.id, m]));
  const nomes = new Map(servicos.map((s) => [s.id, s.nome]));
  const empresas = new Map((dados.companies || []).map((c) => [c.id, c]));
  const rotinas = new Map();
  for (const c of dados.companies || []) for (const r of c.routines || []) rotinas.set(`${c.id}|${r.id}`, r);
  const servicoDa = (r) => r?.servico || (r?.modelo ? modelos.get(r.modelo)?.servico : null) || null;

  // serviço → empresa → { minutos, meses: Set }
  const porServico = new Map();
  const semServico = new Map(); // `${empresa}|${rotina}` → minutos
  const semTarefa = new Map(); // empresa → minutos
  let total = 0;
  for (const t of dados.time || []) {
    if (!empresas.has(t.companyId)) continue;
    total += t.minutes;
    if (!t.routineId) {
      semTarefa.set(t.companyId, (semTarefa.get(t.companyId) || 0) + t.minutes);
      continue;
    }
    const sid = servicoDa(rotinas.get(`${t.companyId}|${t.routineId}`));
    if (!sid) {
      const k = `${t.companyId}|${t.routineId}`;
      semServico.set(k, (semServico.get(k) || 0) + t.minutes);
      continue;
    }
    if (!porServico.has(sid)) porServico.set(sid, new Map());
    const pe = porServico.get(sid);
    if (!pe.has(t.companyId)) pe.set(t.companyId, { minutos: 0, meses: new Set() });
    const x = pe.get(t.companyId);
    x.minutos += t.minutes;
    x.meses.add(String(t.month).slice(0, 7));
  }

  const lista = [...porServico].map(([id, pe]) => {
    const emp = [...pe].map(([cid, x]) => {
      const c = empresas.get(cid);
      return { id: cid, nome: c.name, tableId: c.tableId || null, planId: c.planId || null, minutos: x.minutos, meses: x.meses.size, mediaMes: x.minutos / x.meses.size };
    });
    emp.sort((a, b) => b.mediaMes - a.mediaMes || a.nome.localeCompare(b.nome, "pt-BR"));
    const mensais = emp.map((e) => e.mediaMes);
    return {
      id,
      nome: nomes.get(id) || "Serviço removido da precificação",
      empresas: emp,
      minutos: emp.reduce((t, e) => t + e.minutos, 0),
      mediaMes: media(mensais),
      minMes: Math.min(...mensais),
      maxMes: Math.max(...mensais),
    };
  });
  lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  const nomeEmpresa = (id) => empresas.get(id)?.name || "";
  const tarefasSemServico = [...semServico]
    .map(([k, minutos]) => {
      const [cid, rid] = k.split("|");
      return { empresaId: cid, empresa: nomeEmpresa(cid), tarefa: rotinas.get(k)?.nome || "Tarefa removida", minutos };
    })
    .sort((a, b) => b.minutos - a.minutos);
  const foraDeTarefa = [...semTarefa].map(([cid, minutos]) => ({ empresaId: cid, empresa: nomeEmpresa(cid), minutos })).sort((a, b) => b.minutos - a.minutos);
  const comServico = lista.reduce((t, s) => t + s.minutos, 0);
  return {
    servicos: lista,
    tarefasSemServico,
    foraDeTarefa,
    total,
    comServico,
    coberturaPct: total > 0 ? (comServico / total) * 100 : null,
  };
}

// Sugestão de tempo de um serviço num plano: média mensal das empresas desse plano; sem
// nenhuma, a média de todas as empresas com o serviço.
export function sugestaoTempo(resultado, servicoId, { tableId, planId } = {}) {
  const s = resultado?.servicos.find((x) => x.id === servicoId);
  if (!s || !s.empresas.length) return null;
  const doPlano = s.empresas.filter((e) => tableId && planId && e.tableId === tableId && e.planId === planId);
  const base = doPlano.length ? doPlano : s.empresas;
  return {
    minutos: Math.round(media(base.map((e) => e.mediaMes))),
    empresas: base.length,
    escopo: doPlano.length ? "plano" : "todas",
  };
}
