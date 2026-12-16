// Revisão de planos (Fase 12 — Cliente acima do plano): compara o tempo real de cada empresa
// com o tempo previsto no plano, mês a mês e por serviço, e aponta quem está acima (ou muito
// abaixo) do plano há vários meses seguidos, com a margem real e o plano/preço que a tabela
// daria hoje. Usado pelo servidor (/api/profit?view=review) e pelos testes.
//
//   real           = minutos registrados na empresa no mês (mesma regra da Visão do mês)
//   previsto       = tempo informado na Rentabilidade ou, sem ele, o tempo dos serviços do plano
//   % do plano     = real ÷ previsto
//   acima / abaixo = % do plano acima do limite superior / abaixo do limite inferior
//   preço pelo real = média real ÷ 60 × hora de venda + valores fixos do plano (arredondado)
import { arredondar, calcularHora } from "./precificacao.js";
import { calcularMes, mesIso, somarMeses } from "./rentabilidade.js";

export const REVISAO_PADRAO = { acimaPct: 120, abaixoPct: 60, meses: 3 };
export const JANELA_MESES = 6;

// Limites escolhidos na tela (inteiros dentro de faixas razoáveis; o resto vira o padrão).
export function lerLimites(v = {}) {
  const n = (x, min, max, padrao) => {
    const y = Number(x);
    return Number.isInteger(y) && y >= min && y <= max ? y : padrao;
  };
  return {
    acimaPct: n(v.acimaPct, 101, 300, REVISAO_PADRAO.acimaPct),
    abaixoPct: n(v.abaixoPct, 10, 99, REVISAO_PADRAO.abaixoPct),
    meses: n(v.meses, 2, JANELA_MESES, REVISAO_PADRAO.meses),
  };
}

// Meses fechados analisados: os últimos JANELA_MESES até o mês escolhido (o mês em andamento
// não entra, porque ainda está pela metade).
export function janelaRevisao(alvo, hoje) {
  const atual = mesIso(hoje);
  const fim = alvo >= atual ? somarMeses(atual, -1) : alvo;
  return Array.from({ length: JANELA_MESES }, (_, i) => somarMeses(fim, i - JANELA_MESES + 1));
}

const minutosBase = (plano) => plano.servicos.reduce((t, s) => t + Number(s.minutos || 0), 0);
const media = (xs) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);

// Situação de um mês pela % do plano.
export function situacaoMes(pct, limites) {
  if (pct === null || pct === undefined) return "sem-dado";
  if (pct > limites.acimaPct) return "acima";
  if (pct < limites.abaixoPct) return "abaixo";
  return "dentro";
}

// Quantos meses seguidos, do mais recente para trás, têm a situação pedida.
export function sequencia(meses, situacao) {
  let n = 0;
  for (let i = meses.length - 1; i >= 0 && meses[i].situacao === situacao; i--) n++;
  return n;
}

// Plano sugerido: o menor plano da mesma tabela cujo tempo dos serviços cobre a média real.
// Nenhum cobre: o maior plano, marcado como "não cobre" (ajustar o preço ou o escopo).
export function planoSugerido(tabela, minutosReais) {
  if (!tabela || tabela.modalidade === "projeto" || !tabela.planos?.length) return null;
  const planos = tabela.planos.map((p) => ({ p, minutos: minutosBase(p) })).sort((a, b) => a.minutos - b.minutos);
  const cobre = planos.find((x) => x.minutos >= minutosReais);
  const escolhido = cobre || planos.at(-1);
  return { plano: escolhido.p, minutos: escolhido.minutos, cobre: !!cobre };
}

// Tempo por serviço de cada empresa e mês, a partir das tarefas ligadas a um serviço.
function tempoPorServicoEmpresa(review, horasAdmin) {
  const modelos = new Map((review.templates || []).map((m) => [m.id, m]));
  const rotinas = new Map();
  for (const c of review.companies || []) for (const r of c.routines || []) rotinas.set(`${c.id}|${r.id}`, r);
  const servicoDa = (r) => r?.servico || (r?.modelo ? modelos.get(r.modelo)?.servico : null) || null;
  // empresa → chave (id do serviço, "sem-servico" ou "sem-tarefa") → mês → minutos
  const mapa = new Map();
  for (const t of review.time || []) {
    if (t.admin && !horasAdmin) continue;
    const chave = !t.routineId ? "sem-tarefa" : servicoDa(rotinas.get(`${t.companyId}|${t.routineId}`)) || "sem-servico";
    const mes = String(t.month).slice(0, 10);
    if (!mapa.has(t.companyId)) mapa.set(t.companyId, new Map());
    const porChave = mapa.get(t.companyId);
    if (!porChave.has(chave)) porChave.set(chave, new Map());
    const porMes = porChave.get(chave);
    porMes.set(mes, (porMes.get(mes) || 0) + t.minutes);
  }
  return mapa;
}

// Linhas por serviço de uma empresa: previsto do plano × real de cada mês da janela.
function linhasServico(porChave, plano, tabela, nomesCatalogo, janela) {
  const nomes = new Map([...(nomesCatalogo || []).map((s) => [s.id, s.nome]), ...(tabela?.servicos || []).map((s) => [s.id, s.nome])]);
  const previstos = new Map((plano?.servicos || []).map((s) => [s.servicoId, Number(s.minutos || 0)]));
  const ids = new Set([...previstos.keys(), ...[...(porChave?.keys() || [])].filter((k) => k !== "sem-servico" && k !== "sem-tarefa")]);
  const linha = (id, nome, previsto) => {
    const porMes = porChave?.get(id);
    const meses = janela.map((m) => porMes?.get(m) || 0);
    return { id, nome, previsto, noPlano: previsto !== null, meses, media: media(meses) };
  };
  const linhas = [...ids].map((id) => linha(id, nomes.get(id) || "Serviço removido da precificação", previstos.has(id) ? previstos.get(id) : null));
  linhas.sort((a, b) => Number(b.noPlano) - Number(a.noPlano) || b.media - a.media || a.nome.localeCompare(b.nome, "pt-BR"));
  const extras = [
    porChave?.has("sem-servico") ? linha("sem-servico", "Tarefas sem serviço ligado", null) : null,
    porChave?.has("sem-tarefa") ? linha("sem-tarefa", "Tempo sem tarefa", null) : null,
  ].filter(Boolean);
  return [...linhas, ...extras];
}

// dados: resposta de adm_api.profit_data (12 meses até `alvo`); review: adm_api.profit_review_data
// da mesma janela. opcoes: { horasAdmin, desativadas }.
export function revisarPlanos(dados, review, { alvo, hoje, opcoes = {}, limites: lim = {} }) {
  const limites = lerLimites(lim);
  const janela = janelaRevisao(alvo, hoje);
  const hora = dados.costs ? calcularHora(dados.costs) : null;
  const tabelas = new Map((review.tables || []).map((t) => [t.id, t]));
  const cadastro = new Map((review.companies || []).map((c) => [c.id, c]));
  const porServico = tempoPorServicoEmpresa(review, !!opcoes.horasAdmin);
  const calculos = janela.map((m) => ({ mes: m, r: calcularMes(dados, m, opcoes, hoje) }));
  const ultimo = calculos.at(-1).r;

  // Empresas consideradas no mês mais recente da janela (ativas, ou todas com o interruptor).
  const empresas = [];
  const semPrevisto = [];
  for (const base of ultimo.empresas) {
    if (!base.previsto) {
      semPrevisto.push({ id: base.id, nome: base.nome });
      continue;
    }
    let receita = 0;
    let resultado = 0;
    const meses = calculos.map(({ mes, r }) => {
      const e = r.empresas.find((x) => x.id === base.id);
      if (!e) return { mes, real: null, pct: null, situacao: "sem-dado" };
      receita += e.receita;
      resultado += e.resultado;
      const pct = (e.minutos / base.previsto) * 100;
      return { mes, real: e.minutos, pct, situacao: situacaoMes(pct, limites) };
    });
    const seqAcima = sequencia(meses, "acima");
    const seqAbaixo = sequencia(meses, "abaixo");
    // Média real: dos meses da sequência atual (se houver) ou dos últimos `limites.meses` meses.
    const n = Math.max(seqAcima, seqAbaixo) >= limites.meses ? Math.max(seqAcima, seqAbaixo) : limites.meses;
    const recentes = meses.slice(-n).filter((m) => m.real !== null);
    const mediaReal = media(recentes.map((m) => m.real));
    const c = cadastro.get(base.id);
    const tabela = c?.tableId ? tabelas.get(c.tableId) : null;
    const planoAtual = tabela?.planos.find((p) => p.id === c.planId) || null;
    const sug = planoSugerido(tabela, mediaReal);
    const precoDe = (minutos, valorFixo) => (hora ? arredondar((minutos / 60) * hora.horaVenda + Number(valorFixo || 0), tabela?.arredondarPara || 0) : null);
    empresas.push({
      id: base.id,
      nome: base.nome,
      responsavel: base.responsavel,
      plano: base.plano,
      tableId: c?.tableId || null,
      planId: c?.planId || null,
      tabelaAtiva: tabela ? !!tabela.active : false,
      previsto: base.previsto,
      previstoManual: base.previstoManual,
      mensalidade: base.mensalidade,
      meses,
      seqAcima,
      seqAbaixo,
      mediaReal,
      mediaPct: (mediaReal / base.previsto) * 100,
      margemPct: receita > 0 ? (resultado / receita) * 100 : null,
      precoPeloReal: planoAtual && tabela?.modalidade !== "projeto" ? precoDe(mediaReal, planoAtual.valorFixo) : null,
      sugestao: sug
        ? {
            planoId: sug.plano.id,
            planoNome: sug.plano.nome,
            minutos: sug.minutos,
            cobre: sug.cobre,
            mesmoPlano: sug.plano.id === c?.planId,
            preco: precoDe(sug.minutos, sug.plano.valorFixo),
          }
        : null,
      servicos: linhasServico(porServico.get(base.id), planoAtual, tabela, review.services, janela),
    });
  }

  const ordem = (k) => (a, b) => b[k] - a[k] || b.mediaPct - a.mediaPct || a.nome.localeCompare(b.nome, "pt-BR");
  const acima = empresas.filter((e) => e.seqAcima >= limites.meses).sort(ordem("seqAcima"));
  const abaixo = empresas.filter((e) => e.seqAbaixo >= limites.meses).sort((a, b) => b.seqAbaixo - a.seqAbaixo || a.mediaPct - b.mediaPct);
  const observar = empresas
    .filter((e) => (e.seqAcima > 0 && e.seqAcima < limites.meses) || (e.seqAbaixo > 0 && e.seqAbaixo < limites.meses))
    .sort((a, b) => Math.max(b.seqAcima, b.seqAbaixo) - Math.max(a.seqAcima, a.seqAbaixo) || a.nome.localeCompare(b.nome, "pt-BR"));
  empresas.sort((a, b) => b.mediaPct - a.mediaPct || a.nome.localeCompare(b.nome, "pt-BR"));
  return {
    janela,
    limites,
    horaVenda: hora ? hora.horaVenda : null,
    acima,
    abaixo,
    observar,
    empresas,
    semPrevisto: semPrevisto.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  };
}
