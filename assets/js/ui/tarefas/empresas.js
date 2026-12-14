// Painel de empresas: tarefas do dia, atrasadas, checklist e tempo trabalhado.
// Atualiza sozinho a cada 5 minutos enquanto a tela está aberta.
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { PRIORIDADES } from "../../shared/empresas.js";
import { formatarDuracao } from "../../shared/tempo.js";
import { CORES_PRIORIDADE, CORES_SITUACAO } from "../empresas/lista.js";
import { vazio } from "./comum.js";

const CHAVE_COLUNAS = "fintria.painel.colunas";
const CHAVE_FILTROS = "fintria.painel.filtros";
const COLUNAS = [
  ["situacao", "Situação"],
  ["hoje", "Hoje"],
  ["atrasadas", "Atrasadas"],
  ["checklist", "Checklist"],
  ["tempoHoje", "Tempo hoje"],
  ["tempoMes", "Tempo no mês"],
  ["media", "Média/mês (90 dias)"],
  ["trabalhando", "Trabalhando agora"],
  ["rotinas", "Rotinas"],
];
const PADRAO = ["situacao", "hoje", "atrasadas", "checklist", "tempoMes", "media", "trabalhando"];
const INTERVALO = 5 * 60 * 1000;

const ler = (chave, padrao) => {
  try {
    return JSON.parse(localStorage.getItem(chave)) ?? padrao;
  } catch {
    return padrao;
  }
};

export async function renderResumo(ctx) {
  const { area } = ctx;
  let dados = await api("/api/tasks?view=summary");
  let colunas = ler(CHAVE_COLUNAS, PADRAO).filter((k) => COLUNAS.some(([c]) => c === k));
  const filtros = { busca: "", situacao: "", pessoa: "", prioridade: "", soAtrasadas: false, ...ler(CHAVE_FILTROS, {}) };
  const guardar = () => localStorage.setItem(CHAVE_FILTROS, JSON.stringify({ ...filtros, busca: "" }));

  const kpis = h("div", { class: "kpi-row" });
  const cabeca = h("thead");
  const corpo = h("tbody");
  const atualizado = h("span", { class: "muted small" });

  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar empresa", "aria-label": "Buscar empresa" });
  busca.addEventListener("input", () => ((filtros.busca = busca.value), desenhar()));
  const select = (campo, rotulo, opcoes) => {
    const s = h("select", { class: "input", "aria-label": rotulo }, opcoes.map(([v, t]) => h("option", { value: v }, t)));
    s.value = filtros[campo];
    s.addEventListener("change", () => ((filtros[campo] = s.value), guardar(), desenhar()));
    return s;
  };
  const filtroPessoa = h("select", { class: "input", "aria-label": "Pessoa da equipe" });
  filtroPessoa.addEventListener("change", () => ((filtros.pessoa = filtroPessoa.value), guardar(), desenhar()));
  const soAtrasadas = h("input", { type: "checkbox", checked: filtros.soAtrasadas });
  soAtrasadas.addEventListener("change", () => ((filtros.soAtrasadas = soAtrasadas.checked), guardar(), desenhar()));

  const menuColunas = h(
    "details",
    { class: "menu" },
    h("summary", { class: "btn btn-sm" }, icon("columns"), "Colunas"),
    h(
      "div",
      { class: "menu-body" },
      COLUNAS.map(([k, t]) => {
        const cb = h("input", { type: "checkbox", checked: colunas.includes(k) });
        cb.addEventListener("change", () => {
          colunas = COLUNAS.map(([c]) => c).filter((c) => (c === k ? cb.checked : colunas.includes(c)));
          localStorage.setItem(CHAVE_COLUNAS, JSON.stringify(colunas));
          desenhar();
        });
        return h("label", { class: "switch" }, cb, t);
      }),
    ),
  );

  const tabela = h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "toolbar" },
      busca,
      select("situacao", "Situação", [["", "Todas as situações"], ["ativa", "Ativa"], ["implantacao", "Em implantação"]]),
      filtroPessoa,
      select("prioridade", "Prioridade", [["", "Todas as prioridades"], ...PRIORIDADES]),
      h("label", { class: "switch small" }, soAtrasadas, "Só com atrasadas"),
      menuColunas,
      h("span", { class: "grow" }),
      atualizado,
    ),
    h("div", { class: "table-wrap" }, h("table", { class: "companies panel" }, cabeca, corpo)),
  );

  async function recarregar() {
    try {
      dados = await api("/api/tasks?view=summary");
      desenhar();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const timer = setInterval(() => {
    if (!area.isConnected) return clearInterval(timer);
    if (document.visibilityState === "visible") recarregar();
  }, INTERVALO);

  const lider = (c) => c.members.find((m) => m.lead)?.name || "Sem responsável principal";
  const celula = {
    situacao: (c) =>
      h(
        "td",
        { class: "nowrap" },
        h("span", { class: `badge ${CORES_SITUACAO[c.status] || ""}` }, c.status === "implantacao" ? "Em implantação" : "Ativa"),
        c.priority !== "media" ? [" ", h("span", { class: `badge ${CORES_PRIORIDADE[c.priority]}` }, PRIORIDADES.find(([k]) => k === c.priority)?.[1])] : null,
      ),
    hoje: (c) => h("td", { class: "num-col" }, `${c.doneToday}/${c.today + c.doneToday}`),
    atrasadas: (c) => h("td", { class: "num-col" }, c.overdue ? h("span", { class: "badge badge-danger" }, String(c.overdue)) : "0"),
    checklist: (c) => {
      const pct = c.checklistTotal ? Math.round(((c.checklistTotal - c.checklistOpen) / c.checklistTotal) * 100) : null;
      return h(
        "td",
        { class: "nowrap" },
        pct === null ? "—" : [h("span", { class: "progress-mini" }, h("span", { style: `width:${pct}%` })), `${pct}%`],
        c.checklistLate ? h("span", { class: "badge badge-danger", style: "margin-left:6px" }, `${c.checklistLate} vencido${c.checklistLate > 1 ? "s" : ""}`) : null,
      );
    },
    tempoHoje: (c) => h("td", { class: "num-col" }, c.timeToday ? formatarDuracao(c.timeToday) : "—"),
    tempoMes: (c) => h("td", { class: "num-col" }, c.timeMonth ? formatarDuracao(c.timeMonth) : "—"),
    media: (c) => h("td", { class: "num-col" }, c.timeAvgMonth ? formatarDuracao(c.timeAvgMonth) : "—"),
    trabalhando: (c) => h("td", {}, c.working.length ? h("span", { class: "chips" }, c.working.map((n) => h("span", { class: "badge badge-ok" }, h("span", { class: "timer-dot" }), n))) : h("span", { class: "muted" }, "—")),
    rotinas: (c) => h("td", { class: "num-col" }, c.routines ? String(c.routines) : h("a", { href: `#/m/tarefas/empresa/${c.id}/rotinas` }, dados.canEdit ? "Configurar" : "0")),
  };
  const titulos = Object.fromEntries(COLUNAS);
  const numericas = new Set(["hoje", "atrasadas", "tempoHoje", "tempoMes", "media", "rotinas"]);

  function filtrar() {
    const t = filtros.busca.trim().toLocaleLowerCase("pt-BR");
    return dados.companies.filter(
      (c) =>
        (!t || c.name.toLocaleLowerCase("pt-BR").includes(t)) &&
        (!filtros.situacao || c.status === filtros.situacao) &&
        (!filtros.prioridade || c.priority === filtros.prioridade) &&
        (!filtros.pessoa || (filtros.pessoa === "-" ? !c.members.length : c.members.some((m) => m.userId === filtros.pessoa))) &&
        (!filtros.soAtrasadas || c.overdue > 0 || c.checklistLate > 0),
    );
  }

  function desenhar() {
    const pessoas = [...new Map(dados.companies.flatMap((c) => c.members).map((m) => [m.userId, m.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
    colocar(filtroPessoa, h("option", { value: "" }, "Toda a equipe"), h("option", { value: "-" }, "Sem equipe vinculada"), pessoas.map(([id, nome]) => h("option", { value: id }, nome)));
    filtroPessoa.value = pessoas.some(([id]) => id === filtros.pessoa) || filtros.pessoa === "-" ? filtros.pessoa : "";

    const lista = filtrar();
    const soma = (k) => lista.reduce((a, c) => a + (c[k] || 0), 0);
    const trabalhando = new Set(lista.flatMap((c) => c.working));
    colocar(
      kpis,
      h("div", { class: "kpi" }, h("span", {}, "Tarefas pendentes hoje"), h("strong", {}, String(soma("today"))), h("small", {}, `${soma("doneToday")} concluídas`)),
      h("div", { class: `kpi${soma("overdue") ? " kpi-danger" : ""}` }, h("span", {}, "Atrasadas"), h("strong", {}, String(soma("overdue")))),
      h("div", { class: `kpi${soma("checklistLate") ? " kpi-danger" : ""}` }, h("span", {}, "Checklists a fazer"), h("strong", {}, String(soma("checklistOpen"))), h("small", {}, `${soma("checklistLate")} com prazo vencido`)),
      h("div", { class: "kpi" }, h("span", {}, "Tempo hoje"), h("strong", {}, formatarDuracao(soma("timeToday"))), h("small", {}, trabalhando.size ? `${trabalhando.size} trabalhando agora` : "Ninguém com cronômetro aberto")),
      h("div", { class: "kpi" }, h("span", {}, "Tempo no mês"), h("strong", {}, formatarDuracao(soma("timeMonth"))), h("small", {}, `${lista.length} empresa${lista.length === 1 ? "" : "s"}`)),
    );
    colocar(
      cabeca,
      h("tr", {}, h("th", {}, "Empresa"), colunas.map((k) => h("th", { class: numericas.has(k) ? "num-col" : null }, titulos[k])), h("th", {})),
    );
    colocar(
      corpo,
      lista.length
        ? lista.map((c) =>
            h(
              "tr",
              {},
              h("td", {}, h("div", { class: "who" }, h("a", { class: "link-strong", href: `#/m/tarefas/empresa/${c.id}` }, c.name), h("span", {}, lider(c)))),
              colunas.map((k) => celula[k](c)),
              h("td", { class: "actions" }, h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${c.id}` }, "Abrir")),
            ),
          )
        : h("tr", {}, h("td", { colspan: colunas.length + 2, class: "muted" }, "Nenhuma empresa com esses filtros.")),
    );
    atualizado.textContent = `Atualizado às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  }

  if (!dados.companies.length) {
    colocar(area, h("div", { class: "card" }, vazio("Nenhuma empresa em atendimento", dados.seesAll ? "Empresas com situação Ativa ou Em implantação aparecem aqui." : "Você ainda não está na equipe de nenhuma empresa.", "building")));
    return;
  }
  colocar(area, kpis, tabela);
  desenhar();
}
