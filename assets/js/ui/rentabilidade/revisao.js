// Revisar planos (Fase 12): empresas acima ou muito abaixo do tempo do plano há vários meses
// seguidos, com a margem real, o preço que a tabela daria pelo tempo real e o plano sugerido.
// Os números vêm de /api/profit?view=review (assets/js/shared/revisao-planos.js no servidor).
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, toast } from "../../dom.js";
import { formatarMoeda } from "../../shared/precificacao.js";
import { rotuloMes } from "../../shared/rentabilidade.js";
import { REVISAO_PADRAO } from "../../shared/revisao-planos.js";
import { mostrarTempo } from "../campos.js";
import { indicador } from "../comum.js";
import { botaoExportar } from "../exportar.js";
import { pct } from "./mes.js";

const CHAVE = "fintria.rentabilidade.revisao";

function lerGuardado() {
  try {
    return { ...REVISAO_PADRAO, ...JSON.parse(localStorage.getItem(CHAVE)) };
  } catch {
    return { ...REVISAO_PADRAO };
  }
}

const SITUACAO = {
  acima: ["badge badge-danger", "acima do plano"],
  abaixo: ["badge badge-warn", "abaixo do plano"],
  dentro: ["badge badge-off", "dentro do plano"],
};

function celulaMes(m, previsto) {
  if (m.situacao === "sem-dado") return h("td", { class: "num-col muted", title: "Sem receita nem tempo no mês" }, "—");
  const [classe, texto] = SITUACAO[m.situacao];
  return h(
    "td",
    { class: "num-col", title: `${rotuloMes(m.mes)}: ${mostrarTempo(m.real)} de ${mostrarTempo(previsto)} (${texto})` },
    h("span", { class: classe }, pct(m.pct)),
  );
}

// Proposta já preenchida: empresa, plano sugerido e, quando o plano é o mesmo, o preço pelo tempo real.
function linkProposta(e) {
  const s = e.sugestao;
  if (!s) return null;
  const preco = s.mesmoPlano && e.precoPeloReal ? `/${e.precoPeloReal}` : "";
  return `#/m/propostas/nova/${e.id}/${encodeURIComponent(s.planoId)}${preco}`;
}

function sugestaoTexto(e) {
  const s = e.sugestao;
  if (!s) return h("span", { class: "muted small" }, e.tableId ? "Tabela por projeto" : "Sem plano vinculado");
  if (s.mesmoPlano) {
    return h(
      "div",
      { class: "who" },
      h("strong", {}, s.cobre ? "Manter o plano" : "Manter o plano e reajustar"),
      h("span", {}, e.precoPeloReal ? `Preço pelo tempo real: ${formatarMoeda(e.precoPeloReal)}` : "Sem Custo da hora"),
    );
  }
  return h(
    "div",
    { class: "who" },
    h("strong", {}, s.planoNome),
    h("span", {}, `${mostrarTempo(s.minutos)} por mês${s.preco ? ` · a partir de ${formatarMoeda(s.preco)}` : ""}`),
    s.cobre ? null : h("span", { class: "chips" }, h("span", { class: "badge badge-warn" }, "Nenhum plano cobre o tempo real")),
  );
}

function tabelaEmpresas(lista, r, { podePropor, vazio }) {
  if (!lista.length) return h("div", { class: "empty" }, h("p", {}, vazio));
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "companies rent-table" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", {}, "Empresa"),
          r.janela.map((m) => h("th", { class: "num-col" }, rotuloMes(m))),
          h("th", { class: "num-col", title: "Média do tempo real nos meses analisados × tempo previsto" }, "Real × previsto"),
          h("th", { class: "num-col", title: "Resultado ÷ receita nos meses analisados (como na Visão do mês)" }, "Margem real"),
          h("th", {}, "Sugestão"),
        ),
      ),
      h(
        "tbody",
        {},
        lista.map((e) =>
          h(
            "tr",
            {},
            h(
              "td",
              {},
              h(
                "div",
                { class: "who" },
                h("strong", {}, e.nome),
                h("span", {}, [e.plano, e.responsavel].filter(Boolean).join(" · ") || "Tempo previsto informado"),
                h(
                  "span",
                  { class: "chips" },
                  e.seqAcima ? h("span", { class: "badge badge-danger" }, `${e.seqAcima} ${e.seqAcima === 1 ? "mês" : "meses"} acima`) : null,
                  e.seqAbaixo ? h("span", { class: "badge badge-warn" }, `${e.seqAbaixo} ${e.seqAbaixo === 1 ? "mês" : "meses"} abaixo`) : null,
                  e.previstoManual ? h("span", { class: "badge badge-off", title: "Tempo previsto ajustado na Visão do mês" }, "Previsto ajustado") : null,
                ),
              ),
            ),
            e.meses.map((m) => celulaMes(m, e.previsto)),
            h("td", { class: "num-col nowrap" }, `${mostrarTempo(e.mediaReal)} / ${mostrarTempo(e.previsto)}`, h("span", { class: "muted small block" }, pct(e.mediaPct))),
            h("td", { class: `num-col ${e.margemPct !== null && e.margemPct < 0 ? "text-danger" : ""}` }, pct(e.margemPct, 1)),
            h(
              "td",
              { class: "rev-sugestao" },
              sugestaoTexto(e),
              h(
                "p",
                { class: "muted small" },
                `Hoje ${e.mensalidade ? formatarMoeda(e.mensalidade) : "sem mensalidade"}`,
                e.precoPeloReal && !e.sugestao?.mesmoPlano ? ` · pelo tempo real ${formatarMoeda(e.precoPeloReal)}` : "",
              ),
              h(
                "div",
                { class: "row" },
                h("button", { class: "btn btn-sm", type: "button", onclick: () => dialogoServicos(e, r) }, "Por serviço"),
                podePropor && e.sugestao && (e.seqAcima >= r.limites.meses || e.seqAbaixo >= r.limites.meses)
                  ? h("a", { class: "btn btn-sm btn-primary", href: linkProposta(e) }, icon("plus"), "Propor novo plano")
                  : null,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function dialogoServicos(e, r) {
  openDialog((close) =>
    h(
      "div",
      { class: "dialog dialog-wide dialog-revisao" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Tempo por serviço"), h("p", { class: "muted small" }, `${e.nome} · ${rotuloMes(r.janela[0])} a ${rotuloMes(r.janela.at(-1))}`)),
      h(
        "div",
        { class: "dialog-body stack-sm" },
        h(
          "p",
          { class: "hint" },
          "Previsto = tempo de cada serviço no plano vendido. O real vem das tarefas ligadas a um serviço (na tarefa ou na tarefa padrão).",
          e.previstoManual ? ` O total previsto foi ajustado na Visão do mês para ${mostrarTempo(e.previsto)}.` : "",
        ),
        e.servicos.length
          ? h(
              "div",
              { class: "table-wrap" },
              h(
                "table",
                { class: "companies" },
                h(
                  "thead",
                  {},
                  h("tr", {}, h("th", {}, "Serviço"), h("th", { class: "num-col" }, "Previsto"), r.janela.map((m) => h("th", { class: "num-col" }, rotuloMes(m))), h("th", { class: "num-col" }, "Média")),
                ),
                h(
                  "tbody",
                  {},
                  e.servicos.map((s) =>
                    h(
                      "tr",
                      {},
                      h("td", {}, s.nome, s.previsto === null && !s.id.startsWith("sem-") ? h("span", { class: "muted small block" }, "Fora do plano") : null),
                      h("td", { class: "num-col" }, s.previsto === null ? "—" : mostrarTempo(s.previsto)),
                      s.meses.map((m) =>
                        h("td", { class: `num-col ${s.previsto && m > s.previsto * (r.limites.acimaPct / 100) ? "text-danger" : ""}` }, m ? mostrarTempo(m) : "—"),
                      ),
                      h("td", { class: "num-col" }, h("strong", {}, mostrarTempo(s.media))),
                    ),
                  ),
                ),
              ),
            )
          : h("div", { class: "empty" }, h("p", {}, "Nenhum tempo registrado nos meses analisados.")),
        e.servicos.some((s) => s.id === "sem-servico")
          ? h("p", { class: "hint" }, "Para separar o tempo de “Tarefas sem serviço ligado”, ligue cada tarefa a um serviço em Tarefas.")
          : null,
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar")),
    ),
  );
}

export async function renderRevisao(ctx) {
  const { area, dados } = ctx;
  const limites = lerGuardado();
  colocar(area, h("p", { class: "muted" }, "Carregando…"));

  const q = new URLSearchParams({ view: "review", month: dados.month.slice(0, 7), above: limites.acimaPct, below: limites.abaixoPct, months: limites.meses });
  if (dados.options.horasAdmin) q.set("admin", "1");
  if (dados.options.desativadas) q.set("inactive", "1");
  let resp;
  try {
    resp = await api(`/api/profit?${q}`);
  } catch (e) {
    colocar(area, h("div", { class: "alert alert-error" }, e.message));
    return;
  }
  const r = resp.review;

  const numero = (campo, min, max, largura) => {
    const input = h("input", { class: "input num", type: "number", min, max, step: 1, value: r.limites[campo], style: `width:${largura}` });
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (!Number.isInteger(v) || v < min || v > max) {
        toast(`Use um número inteiro de ${min} a ${max}.`, "error");
        input.value = r.limites[campo];
        return;
      }
      localStorage.setItem(CHAVE, JSON.stringify({ ...r.limites, [campo]: v }));
      renderRevisao(ctx);
    });
    return input;
  };

  const abas = () => [
    {
      nome: "Revisar planos",
      linhas: [
        ["Empresa", "Plano", ...r.janela.map((m) => `${rotuloMes(m)} %`), "Média real (min)", "Previsto (min)", "Real/previsto %", "Meses acima", "Meses abaixo", "Margem real %", "Mensalidade", "Preço pelo tempo real", "Plano sugerido", "Preço do plano sugerido"],
        ...r.empresas.map((e) => [
          e.nome,
          e.plano || "",
          ...e.meses.map((m) => (m.pct === null ? "" : Math.round(m.pct))),
          Math.round(e.mediaReal),
          e.previsto,
          Math.round(e.mediaPct),
          e.seqAcima,
          e.seqAbaixo,
          e.margemPct === null ? "" : Math.round(e.margemPct * 10) / 10,
          e.mensalidade || "",
          e.precoPeloReal ?? "",
          e.sugestao?.planoNome || "",
          e.sugestao?.preco ?? "",
        ]),
      ],
    },
  ];

  const opcoes = { podePropor: resp.canPropose };
  colocar(
    area,
    !resp.hasCosts ? h("div", { class: "alert alert-warn" }, "Sem o Custo da hora na Precificação, a margem e os preços sugeridos não podem ser calculados.") : null,
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", {}, "Revisar planos"),
          h(
            "p",
            { class: "muted small" },
            `Tempo real × tempo previsto de ${rotuloMes(r.janela[0])} a ${rotuloMes(r.janela.at(-1))} (meses fechados). A lista mostra quem está fora do plano há vários meses seguidos, para renegociar antes do prejuízo — ou antes de o cliente achar caro.`,
          ),
        ),
        botaoExportar({ arquivo: `revisar-planos-${r.janela.at(-1).slice(0, 7)}`, abas }),
      ),
      h(
        "div",
        { class: "card-body stack-sm" },
        h(
          "div",
          { class: "row" },
          h("label", { class: "row nowrap" }, "Acima de", numero("acimaPct", 101, 300, "5.5em"), "% do plano"),
          h("label", { class: "row nowrap" }, "ou abaixo de", numero("abaixoPct", 10, 99, "5em"), "%"),
          h("label", { class: "row nowrap" }, "por", numero("meses", 2, 6, "4em"), "meses seguidos"),
        ),
        h(
          "div",
          { class: "kpi-row" },
          indicador("Acima do plano", String(r.acima.length), `${r.limites.meses}+ meses acima de ${r.limites.acimaPct}%`, r.acima.length > 0),
          indicador("Muito abaixo", String(r.abaixo.length), `${r.limites.meses}+ meses abaixo de ${r.limites.abaixoPct}%`),
          indicador("Em observação", String(r.observar.length), "Começaram a sair do plano"),
          indicador("Sem tempo previsto", String(r.semPrevisto.length), "Fora da análise"),
        ),
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Clientes para revisar"), h("p", { class: "muted small" }, "Acima do plano: o tempo gasto já não cabe no preço. Proponha o plano sugerido ou um reajuste."))),
      tabelaEmpresas(r.acima, r, { ...opcoes, vazio: "Nenhuma empresa acima do plano por tantos meses seguidos." }),
    ),
    h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Muito abaixo do plano"), h("p", { class: "muted small" }, "Risco de o cliente achar caro e cancelar: vale conversar, ajustar o escopo ou oferecer um plano menor."))),
      tabelaEmpresas(r.abaixo, r, { ...opcoes, vazio: "Nenhuma empresa muito abaixo do plano por tantos meses seguidos." }),
    ),
    r.observar.length
      ? h(
          "div",
          { class: "card" },
          h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Em observação"), h("p", { class: "muted small" }, "Saíram do plano nos últimos meses, mas ainda não pelo número de meses escolhido."))),
          tabelaEmpresas(r.observar, r, { ...opcoes, vazio: "" }),
        )
      : null,
    h(
      "details",
      { class: "card" },
      h("summary", { class: "card-head" }, h("h2", {}, `Todas as empresas com tempo previsto (${r.empresas.length})`)),
      tabelaEmpresas(r.empresas, r, { ...opcoes, vazio: "Nenhuma empresa com tempo previsto." }),
    ),
    r.semPrevisto.length
      ? h(
          "p",
          { class: "hint" },
          `Sem tempo previsto (fora da análise): ${r.semPrevisto.map((e) => e.nome).join(", ")}. Vincule um plano à empresa ou informe o previsto em Visão do mês › Previsto.`,
        )
      : null,
  );
}
