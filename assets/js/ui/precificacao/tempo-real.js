// Precificação › Tempo real: quanto tempo cada serviço leva de verdade, a partir do tempo
// registrado nas tarefas das empresas (ligadas a um serviço em Tarefas). Mostra a média por
// empresa por mês, para comparar com o tempo cadastrado nos planos.
import { api } from "../../api.js";
import { colocar, h } from "../../dom.js";
import { formatarHoras, formatarNumero } from "../../shared/precificacao.js";
import { indicador } from "../comum.js";

const pct = (v) => `${formatarNumero(v, 0)}%`;

export async function renderTempoReal(ctx) {
  const { area } = ctx;
  const de = h("input", { class: "input", type: "month", "aria-label": "Mês inicial" });
  const ate = h("input", { class: "input", type: "month", "aria-label": "Mês final" });
  const corpo = h("div", { class: "stack" });
  const botao = h("button", { class: "btn", type: "button" }, "Atualizar");

  async function carregar(inicial = false) {
    botao.disabled = true;
    try {
      const q = inicial ? "" : `&from=${encodeURIComponent(de.value)}&to=${encodeURIComponent(ate.value)}`;
      const d = await api(`/api/pricing?time=1${q}`);
      de.value = d.from;
      ate.value = d.to;
      colocar(corpo, ...resultado(d.result));
    } catch (e) {
      colocar(corpo, h("div", { class: "alert alert-error", role: "alert" }, e.message || "Não foi possível carregar."));
    } finally {
      botao.disabled = false;
    }
  }
  botao.addEventListener("click", () => carregar());

  colocar(
    area,
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", {}, "Tempo real por serviço"),
          h(
            "p",
            { class: "muted small" },
            "Tempo registrado nas tarefas das empresas, somado pelo serviço da precificação ligado a cada tarefa. A média é por empresa, nos meses em que ela teve tempo no serviço. Use para conferir o tempo dos serviços nos planos.",
          ),
        ),
      ),
      h("div", { class: "card-body" }, h("div", { class: "row" }, h("label", { class: "field" }, h("span", {}, "De"), de), h("label", { class: "field" }, h("span", {}, "Até"), ate), h("div", { class: "field" }, h("span", {}, " "), botao))),
    ),
    corpo,
  );
  await carregar(true);
}

function resultado(r) {
  const avisos = [];
  if (!r.total) {
    avisos.push(
      h(
        "div",
        { class: "alert alert-warn" },
        "Nenhum tempo registrado no período. Para medir por serviço, registre o tempo nas tarefas (cronômetro na tarefa ou \"Quanto levou?\" ao concluir).",
      ),
    );
    return avisos;
  }
  if (r.coberturaPct < 80)
    avisos.push(
      h(
        "div",
        { class: "alert alert-warn" },
        `Só ${pct(r.coberturaPct)} do tempo do período está ligado a um serviço. Ligue as tarefas aos serviços em Tarefas › Configurações › Tarefas padrão ou nas tarefas de cada empresa, e registre o tempo na tarefa (não só na empresa).`,
      ),
    );
  return [
    h(
      "div",
      { class: "kpi-row" },
      indicador("Tempo registrado", formatarHoras(r.total)),
      indicador("Ligado a um serviço", formatarHoras(r.comServico), `${pct(r.coberturaPct)} do tempo`),
      indicador("Serviços com medição", String(r.servicos.length)),
    ),
    ...avisos,
    r.servicos.length ? tabelaServicos(r.servicos) : null,
    r.tarefasSemServico.length
      ? detalhe(
          `Tarefas sem serviço (${formatarHoras(r.tarefasSemServico.reduce((t, x) => t + x.minutos, 0))})`,
          "Tempo registrado em tarefas que ainda não estão ligadas a um serviço.",
          ["Empresa", "Tarefa", "Tempo"],
          r.tarefasSemServico.map((x) => [x.empresa, x.tarefa, formatarHoras(x.minutos)]),
        )
      : null,
    r.foraDeTarefa.length
      ? detalhe(
          `Tempo fora de tarefas (${formatarHoras(r.foraDeTarefa.reduce((t, x) => t + x.minutos, 0))})`,
          "Tempo registrado só na empresa, sem tarefa: entra na rentabilidade, mas não dá para saber o serviço.",
          ["Empresa", "Tempo"],
          r.foraDeTarefa.map((x) => [x.empresa, formatarHoras(x.minutos)]),
        )
      : null,
  ];
}


function tabelaServicos(servicos) {
  const linhas = servicos.flatMap((s) => {
    const aberto = { v: false };
    const filhos = s.empresas.map((e) =>
      h(
        "tr",
        { class: "sub-row", hidden: true },
        h("td", {}, h("span", { class: "muted" }, "↳ "), e.nome),
        h("td", { class: "num-col" }, `${e.meses} ${e.meses === 1 ? "mês" : "meses"}`),
        h("td", { class: "num-col" }, formatarHoras(e.mediaMes)),
        h("td", { class: "num-col" }, ""),
        h("td", { class: "num-col" }, formatarHoras(e.minutos)),
      ),
    );
    const seta = h("span", { "aria-hidden": "true" }, "▸ ");
    const botao = h(
      "button",
      { class: "btn btn-ghost btn-sm", type: "button", "aria-expanded": "false" },
      seta,
      s.nome,
    );
    botao.addEventListener("click", () => {
      aberto.v = !aberto.v;
      botao.setAttribute("aria-expanded", String(aberto.v));
      seta.textContent = aberto.v ? "▾ " : "▸ ";
      filhos.forEach((f) => (f.hidden = !aberto.v));
    });
    return [
      h(
        "tr",
        {},
        h("td", {}, botao),
        h("td", { class: "num-col" }, String(s.empresas.length)),
        h("td", { class: "num-col" }, h("strong", {}, formatarHoras(s.mediaMes))),
        h("td", { class: "num-col" }, s.empresas.length > 1 ? `${formatarHoras(s.minMes)} a ${formatarHoras(s.maxMes)}` : "—"),
        h("td", { class: "num-col" }, formatarHoras(s.minutos)),
      ),
      ...filhos,
    ];
  });
  return h(
    "div",
    { class: "card" },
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
            h("th", {}, "Serviço"),
            h("th", { class: "num-col" }, "Empresas"),
            h("th", { class: "num-col" }, "Média por empresa/mês"),
            h("th", { class: "num-col" }, "Menor a maior"),
            h("th", { class: "num-col" }, "Total no período"),
          ),
        ),
        h("tbody", {}, linhas),
      ),
    ),
  );
}

function detalhe(titulo, dica, cabecalho, linhas) {
  return h(
    "details",
    { class: "card" },
    h("summary", { class: "card-head" }, h("strong", {}, titulo)),
    h(
      "div",
      { class: "card-body stack-sm" },
      h("p", { class: "muted small" }, dica),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "companies" },
          h("thead", {}, h("tr", {}, cabecalho.map((c, i) => h("th", { class: i === cabecalho.length - 1 ? "num-col" : null }, c)))),
          h("tbody", {}, linhas.slice(0, 100).map((l) => h("tr", {}, l.map((c, i) => h("td", { class: i === l.length - 1 ? "num-col" : null }, c))))),
        ),
      ),
    ),
  );
}
