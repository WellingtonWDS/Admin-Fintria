// Relatórios de Tarefas: cumprimento de prazos, reaberturas e checklists.
// Recebe as ocorrências já montadas (montarTarefas) e devolve os totais por empresa e pessoa.
import { partesBrasil } from "./tempo.js";

const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);
const nomeDe = (pessoas, id) => (id ? pessoas.get(id) || "Pessoa removida" : "Sem responsável");

function vazio(id, nome) {
  return { id, nome, total: 0, feitas: 0, noPrazo: 0, comAtraso: 0, atrasadas: 0, pendentes: 0, reaberturas: 0, atrasoCliente: 0, pctNoPrazo: null, pctNoPrazoFintria: null, pctFeitas: null };
}
function fechar(g) {
  g.pctNoPrazo = pct(g.noPrazo, g.feitas + g.atrasadas);
  // Sem os atrasos por falta de documento do cliente (marcarPedidos em relatorio-cliente.js).
  g.pctNoPrazoFintria = pct(g.noPrazo, g.feitas + g.atrasadas - g.atrasoCliente);
  g.pctFeitas = pct(g.feitas, g.total);
  return g;
}

// itens: ocorrências do período. reaberturas: [{c, r, k, reason, by, at}]. pessoas: Map id → nome.
export function relatorioTarefas(itens, reaberturas, pessoas) {
  const total = vazio(null, "Total");
  const porEmpresa = new Map();
  const porPessoa = new Map();
  const grupo = (mapa, id, nome) => {
    if (!mapa.has(id ?? "")) mapa.set(id ?? "", vazio(id, nome));
    return mapa.get(id ?? "");
  };
  const responsavel = new Map();
  for (const i of itens) {
    responsavel.set(`${i.empresaId}|${i.rotinaId}`, i.responsavel);
    const gs = [total, grupo(porEmpresa, i.empresaId, i.empresa), grupo(porPessoa, i.responsavel, nomeDe(pessoas, i.responsavel))];
    for (const g of gs) {
      g.total++;
      if (i.atrasoCliente) g.atrasoCliente++;
      if (i.situacao === "feita") {
        g.feitas++;
        // No prazo: concluída até o fim do dia previsto (horário de Brasília).
        if (partesBrasil(i.feitaEm).data <= i.data) g.noPrazo++;
        else g.comAtraso++;
      } else if (i.situacao === "atrasada") g.atrasadas++;
      else g.pendentes++;
    }
  }
  for (const r of reaberturas) {
    const resp = responsavel.get(`${r.c}|${r.r}`);
    total.reaberturas++;
    if (porEmpresa.has(r.c)) porEmpresa.get(r.c).reaberturas++;
    if (resp !== undefined) grupo(porPessoa, resp, nomeDe(pessoas, resp)).reaberturas++;
  }
  const ordenar = (m) => [...m.values()].map(fechar).sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR"));
  return { total: fechar(total), porEmpresa: ordenar(porEmpresa), porPessoa: ordenar(porPessoa) };
}

// Reaberturas com o nome da empresa e da tarefa.
export function listarReaberturas(reaberturas, empresas) {
  const emp = new Map(empresas.map((c) => [c.id, c]));
  return reaberturas
    .filter((r) => emp.has(r.c))
    .map((r) => {
      const c = emp.get(r.c);
      return {
        empresaId: r.c,
        empresa: c.name,
        tarefa: (c.routines || []).find((x) => x.id === r.r)?.nome || "Tarefa removida",
        prevista: r.k,
        motivo: r.reason,
        por: r.by || "—",
        em: r.at,
      };
    });
}

// Checklists por empresa e itens em aberto.
export function relatorioChecklists(itens, empresas, pessoas, hoje) {
  const porEmpresa = empresas.map((c) => {
    const lista = itens.filter((i) => i.companyId === c.id);
    const feitos = lista.filter((i) => i.feitoEm).length;
    const vencidos = lista.filter((i) => !i.feitoEm && i.prazo && i.prazo < hoje).length;
    return { id: c.id, nome: c.name, status: c.status, total: lista.length, feitos, abertos: lista.length - feitos, vencidos, pct: pct(feitos, lista.length) };
  });
  const nomes = new Map(empresas.map((c) => [c.id, c.name]));
  const abertos = itens
    .filter((i) => !i.feitoEm && nomes.has(i.companyId))
    .map((i) => ({ empresaId: i.companyId, empresa: nomes.get(i.companyId), item: i.nome, responsavel: i.responsavel ? nomeDe(pessoas, i.responsavel) : "Sem responsável", prazo: i.prazo, vencido: !!(i.prazo && i.prazo < hoje) }))
    .sort((a, b) => (a.prazo || "9999").localeCompare(b.prazo || "9999") || a.empresa.localeCompare(b.empresa, "pt-BR"));
  return { porEmpresa: porEmpresa.filter((e) => e.total).sort((a, b) => b.vencidos - a.vencidos || (a.pct ?? 0) - (b.pct ?? 0)), abertos };
}
