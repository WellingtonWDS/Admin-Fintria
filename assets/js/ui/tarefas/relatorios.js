// Relatórios de Tarefas: cumprimento de prazos (por empresa e por pessoa), reaberturas com
// motivo e andamento dos checklists. Exporta em Excel, CSV ou impressão (PDF).
import { api } from "../../api.js";
import { colocar, h, toast } from "../../dom.js";
import { formatarNumero } from "../../shared/precificacao.js";
import { formatarDataCurta, hojeBrasil } from "../../shared/tarefas.js";
import { atalhosPara, periodoDoAtalho } from "../../shared/datas.js";
import { partesBrasil, validarPeriodo } from "../../shared/tempo.js";
import { indicador } from "../comum.js";
import { botaoExportar } from "../exportar.js";
import { vazio } from "./comum.js";

// Atalhos de período (passado e futuro: o relatório também mostra o que está a vencer).
const PERIODOS = [...atalhosPara().map(([k, t]) => [k, t]), ["outro", "Outro período"]];
const VISOES = [
  ["prazos", "Prazos"],
  ["reaberturas", "Reaberturas"],
  ["checklists", "Checklists"],
];
const CHAVE = "fintria.relatorios";
const pct = (v) => (v === null || v === undefined ? "—" : `${formatarNumero(v, 0)}%`);
const intervalo = (tipo, hoje) => periodoDoAtalho(tipo, hoje);

export async function renderRelatorios(ctx) {
  const { area } = ctx;
  const hoje = hojeBrasil();
  const salvo = JSON.parse(sessionStorage.getItem(CHAVE) || "{}");
  const f = { tipo: PERIODOS.some(([k]) => k === salvo.tipo) ? salvo.tipo : "este_mes", empresa: salvo.empresa || "", pessoa: salvo.pessoa || "all", visao: salvo.visao || "prazos" };
  let { de, ate } = salvo.tipo === "outro" && salvo.de ? { de: salvo.de, ate: salvo.ate } : intervalo(f.tipo, hoje);
  let dados;
  const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify({ ...f, de, ate }));

  const selPeriodo = h("select", { class: "input", "aria-label": "Período" }, PERIODOS.map(([k, t]) => h("option", { value: k, selected: k === f.tipo }, t)));
  const inicio = h("input", { class: "input", type: "date", value: de, "aria-label": "De" });
  const fim = h("input", { class: "input", type: "date", value: ate, "aria-label": "Até" });
  const selEmpresa = h("select", { class: "input", "aria-label": "Empresa" });
  const selPessoa = h("select", { class: "input", "aria-label": "Responsável" });
  const conteudo = h("div", { class: "stack" });
  const titulo = h("div", { class: "print-only print-title" });

  selPeriodo.addEventListener("change", () => {
    f.tipo = selPeriodo.value;
    if (f.tipo !== "outro") ({ de, ate } = intervalo(f.tipo, hoje));
    inicio.value = de;
    fim.value = ate;
    carregar();
  });
  for (const i of [inicio, fim])
    i.addEventListener("change", () => {
      if (!inicio.value || !fim.value) return;
      f.tipo = "outro";
      selPeriodo.value = "outro";
      de = inicio.value;
      ate = fim.value;
      carregar();
    });
  selEmpresa.addEventListener("change", () => ((f.empresa = selEmpresa.value), carregar()));
  selPessoa.addEventListener("change", () => ((f.pessoa = selPessoa.value), carregar()));

  colocar(
    area,
    h(
      "div",
      { class: "card no-print" },
      h(
        "div",
        { class: "toolbar" },
        selPeriodo,
        h("span", { class: "row nowrap" }, inicio, "a", fim),
        selEmpresa,
        selPessoa,
        h("span", { class: "grow" }),
        botaoExportar({ arquivo: "relatorio-tarefas", abas: () => abas() }),
      ),
    ),
    titulo,
    conteudo,
  );

  async function carregar() {
    try {
      validarPeriodo(de, ate, 400);
    } catch (e) {
      return toast(e.message, "error");
    }
    guardar();
    const q = new URLSearchParams({ view: "report", from: de, to: ate, user: f.pessoa });
    if (f.empresa) q.set("company", f.empresa);
    try {
      dados = await api(`/api/tasks?${q}`);
    } catch (e) {
      if (f.empresa && e.status === 404) {
        f.empresa = "";
        return carregar();
      }
      return toast(e.message, "error");
    }
    if (!selEmpresa.dataset.ok) {
      colocar(selEmpresa, h("option", { value: "" }, "Todas as empresas"), dados.companies.map((c) => h("option", { value: c.id }, c.name)));
      colocar(
        selPessoa,
        h("option", { value: "all" }, "Todos os responsáveis"),
        h("option", { value: "none" }, "Sem responsável"),
        dados.team.map((p) => h("option", { value: p.id }, p.name)),
      );
      selEmpresa.dataset.ok = "1";
    }
    selEmpresa.value = f.empresa;
    selPessoa.value = f.pessoa;
    desenhar();
  }

  function desenhar() {
    const t = dados.tasks.total;
    const nomeEmpresa = f.empresa ? dados.companies.find((c) => c.id === f.empresa)?.name : "Todas as empresas";
    colocar(titulo, h("h2", {}, "Relatório de tarefas"), h("p", {}, `${formatarDataCurta(de)} a ${formatarDataCurta(ate)} · ${nomeEmpresa} · ${selPessoa.selectedOptions[0]?.textContent || ""}`));
    const seg = h(
      "div",
      { class: "seg no-print", role: "radiogroup", "aria-label": "Relatório" },
      VISOES.map(([k, texto]) => {
        const r = h("input", { type: "radio", name: "visao-rel", value: k, checked: k === f.visao });
        r.addEventListener("change", () => ((f.visao = k), guardar(), desenhar()));
        const n = k === "reaberturas" ? dados.reopens.length : k === "checklists" ? dados.checklists.abertos.length : null;
        return h("label", {}, r, h("span", {}, n === null ? texto : `${texto} (${n})`));
      }),
    );
    colocar(
      conteudo,
      h(
        "div",
        { class: "kpi-row" },
        h("div", { class: "kpi kpi-strong" }, h("span", {}, "Cumpridas no prazo"), h("strong", {}, pct(t.pctNoPrazo)), h("small", {}, `${t.noPrazo} de ${t.feitas + t.atrasadas} com prazo vencido`)),
        indicador("Tarefas no período", String(t.total), `${t.pendentes} ainda no prazo`),
        indicador("Concluídas", String(t.feitas), `${t.comAtraso} depois do dia previsto`),
        h("div", { class: `kpi${t.atrasadas ? " kpi-danger" : ""}` }, h("span", {}, "Atrasadas"), h("strong", {}, String(t.atrasadas)), h("small", {}, "Pendentes com data vencida")),
        indicador("Atraso do cliente", String(t.atrasoCliente), `Esperando documento · sem elas, ${pct(t.pctNoPrazoFintria)} no prazo`),
        indicador("Reaberturas", String(t.reaberturas), "Retrabalho no período"),
      ),
      h("div", { class: "row" }, seg),
      f.visao === "reaberturas" ? reaberturas() : f.visao === "checklists" ? checklists() : prazos(),
    );
  }

  // ------------------------------------------------------------------------- tabelas ---
  const barra = (p) => h("span", { class: "progress-mini" }, h("span", { style: `width:${Math.min(100, Math.round(p || 0))}%` }));
  function tabelaPrazos(titulo, lista, rotulo) {
    return h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, titulo)),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "companies" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              h("th", {}, rotulo),
              ...["Tarefas", "Concluídas", "No prazo", "Com atraso", "Atrasadas", "Atraso do cliente", "A vencer", "Reaberturas"].map((c) => h("th", { class: "num-col" }, c)),
              h("th", {}, "% no prazo"),
              h("th", { class: "num-col", title: "Sem contar os atrasos por falta de documento do cliente" }, "% Fintria"),
            ),
          ),
          h(
            "tbody",
            {},
            lista.map((g) =>
              h(
                "tr",
                {},
                h("td", {}, g.nome),
                h("td", { class: "num-col" }, String(g.total)),
                h("td", { class: "num-col" }, String(g.feitas)),
                h("td", { class: "num-col" }, String(g.noPrazo)),
                h("td", { class: "num-col" }, String(g.comAtraso)),
                h("td", { class: `num-col ${g.atrasadas ? "text-danger" : ""}` }, String(g.atrasadas)),
                h("td", { class: "num-col" }, String(g.atrasoCliente)),
                h("td", { class: "num-col" }, String(g.pendentes)),
                h("td", { class: "num-col" }, String(g.reaberturas)),
                h("td", { class: "nowrap" }, barra(g.pctNoPrazo), pct(g.pctNoPrazo)),
                h("td", { class: "num-col" }, pct(g.pctNoPrazoFintria)),
              ),
            ),
          ),
        ),
      ),
    );
  }
  function prazos() {
    if (!dados.tasks.total.total) return h("div", { class: "card" }, vazio("Nenhuma tarefa no período", "Ajuste o período ou os filtros.", "check"));
    return h(
      "div",
      { class: "stack" },
      h("p", { class: "hint" }, "No prazo: concluída até o fim do dia previsto. O percentual considera as concluídas e as atrasadas (as que ainda vão vencer ficam fora). Atraso do cliente: passou do dia esperando um documento pedido até o dia previsto; o \"% Fintria\" desconta esses casos."),
      tabelaPrazos("Por empresa", dados.tasks.porEmpresa, "Empresa"),
      tabelaPrazos("Por responsável", dados.tasks.porPessoa, "Responsável"),
    );
  }
  function reaberturas() {
    if (!dados.reopens.length) return h("div", { class: "card" }, vazio("Nenhuma reabertura no período", "Ótimo sinal: nada precisou ser refeito.", "check"));
    return h(
      "div",
      { class: "card table-wrap" },
      h(
        "table",
        { class: "companies" },
        h("thead", {}, h("tr", {}, h("th", {}, "Reaberta em"), h("th", {}, "Empresa"), h("th", {}, "Tarefa"), h("th", {}, "Data prevista"), h("th", {}, "Motivo"), h("th", {}, "Por"))),
        h(
          "tbody",
          {},
          dados.reopens.map((r) =>
            h(
              "tr",
              {},
              h("td", { class: "nowrap" }, formatarDataCurta(partesBrasil(r.em).data), " ", h("span", { class: "muted small" }, partesBrasil(r.em).hora)),
              h("td", {}, r.empresa),
              h("td", {}, r.tarefa),
              h("td", { class: "nowrap" }, formatarDataCurta(r.prevista)),
              h("td", {}, r.motivo || h("span", { class: "muted" }, "Sem motivo")),
              h("td", {}, r.por),
            ),
          ),
        ),
      ),
    );
  }
  function checklists() {
    const c = dados.checklists;
    if (!c.porEmpresa.length) return h("div", { class: "card" }, vazio("Nenhum checklist", "As empresas ainda não têm itens de checklist.", "check"));
    return h(
      "div",
      { class: "stack" },
      h(
        "div",
        { class: "card table-wrap" },
        h(
          "table",
          { class: "companies" },
          h(
            "thead",
            {},
            h("tr", {}, h("th", {}, "Empresa"), h("th", {}, "Andamento"), h("th", { class: "num-col" }, "Feitos"), h("th", { class: "num-col" }, "Em aberto"), h("th", { class: "num-col" }, "Vencidos")),
          ),
          h(
            "tbody",
            {},
            c.porEmpresa.map((e) =>
              h(
                "tr",
                {},
                h("td", {}, e.nome),
                h("td", { class: "nowrap" }, barra(e.pct), pct(e.pct)),
                h("td", { class: "num-col" }, `${e.feitos}/${e.total}`),
                h("td", { class: "num-col" }, String(e.abertos)),
                h("td", { class: `num-col ${e.vencidos ? "text-danger" : ""}` }, String(e.vencidos)),
              ),
            ),
          ),
        ),
      ),
      c.abertos.length
        ? h(
            "div",
            { class: "card" },
            h("div", { class: "card-head" }, h("h2", {}, "Itens em aberto")),
            h(
              "div",
              { class: "table-wrap" },
              h(
                "table",
                { class: "companies" },
                h("thead", {}, h("tr", {}, h("th", {}, "Prazo"), h("th", {}, "Empresa"), h("th", {}, "Item"), h("th", {}, "Responsável"))),
                h(
                  "tbody",
                  {},
                  c.abertos.map((i) =>
                    h(
                      "tr",
                      { class: i.vencido ? "row-warn" : null },
                      h("td", { class: `nowrap ${i.vencido ? "text-danger" : ""}` }, i.prazo ? formatarDataCurta(i.prazo) : "Sem prazo"),
                      h("td", {}, i.empresa),
                      h("td", {}, i.item),
                      h("td", {}, i.responsavel),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    );
  }

  // ----------------------------------------------------------------------- exportação ---
  function abas() {
    const cabPrazos = (r) => [r, "Tarefas", "Concluídas", "No prazo", "Com atraso", "Atrasadas", "Atraso do cliente", "A vencer", "Reaberturas", "% no prazo", "% Fintria"];
    const umaCasa = (v) => (v === null ? "" : Math.round(v * 10) / 10);
    const linhaPrazos = (g) => [g.nome, g.total, g.feitas, g.noPrazo, g.comAtraso, g.atrasadas, g.atrasoCliente, g.pendentes, g.reaberturas, umaCasa(g.pctNoPrazo), umaCasa(g.pctNoPrazoFintria)];
    const todas = {
      prazos: [
        { nome: "Prazos por empresa", linhas: [cabPrazos("Empresa"), ...dados.tasks.porEmpresa.map(linhaPrazos), linhaPrazos({ ...dados.tasks.total, nome: "Total" })] },
        { nome: "Prazos por responsável", linhas: [cabPrazos("Responsável"), ...dados.tasks.porPessoa.map(linhaPrazos)] },
      ],
      reaberturas: [
        {
          nome: "Reaberturas",
          linhas: [
            ["Reaberta em", "Empresa", "Tarefa", "Data prevista", "Motivo", "Por"],
            ...dados.reopens.map((r) => [`${formatarDataCurta(partesBrasil(r.em).data)} ${partesBrasil(r.em).hora}`, r.empresa, r.tarefa, formatarDataCurta(r.prevista), r.motivo, r.por]),
          ],
        },
      ],
      checklists: [
        {
          nome: "Checklists",
          linhas: [["Empresa", "Itens", "Feitos", "Em aberto", "Vencidos", "% feito"], ...dados.checklists.porEmpresa.map((e) => [e.nome, e.total, e.feitos, e.abertos, e.vencidos, e.pct === null ? "" : Math.round(e.pct)])],
        },
        {
          nome: "Itens em aberto",
          linhas: [["Prazo", "Empresa", "Item", "Responsável", "Vencido"], ...dados.checklists.abertos.map((i) => [i.prazo ? formatarDataCurta(i.prazo) : "", i.empresa, i.item, i.responsavel, i.vencido ? "Sim" : ""])],
        },
      ],
    };
    // A visão aberta vem primeiro (é a que vai para o CSV).
    return [...todas[f.visao], ...Object.entries(todas).filter(([k]) => k !== f.visao).flatMap(([, v]) => v)];
  }

  await carregar();
}
