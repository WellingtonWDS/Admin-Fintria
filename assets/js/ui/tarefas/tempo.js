// Tempo: relatório por empresa, por colaborador (com pausas) e registros, com lançamento
// manual, ajuste e exclusão (tudo auditado). Quem não é gestor vê e ajusta só o próprio tempo.
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { formatarDataCurta, hojeBrasil } from "../../shared/tarefas.js";
import { atalhosPara, periodoDoAtalho } from "../../shared/datas.js";
import { formatarDuracao, partesBrasil, validarLancamento } from "../../shared/tempo.js";
import { atualizarResumo } from "../barra-tempo.js";
import { atualizarCronometro } from "../cronometro.js";
import { botaoExportar } from "../exportar.js";
import { vazio } from "./comum.js";

// Atalhos de período (só o que já passou: não há tempo registrado no futuro).
const PERIODOS = [...atalhosPara("passado").map(([k, t]) => [k, t]), ["outro", "Outro período"]];
const periodo = (tipo, hoje) => periodoDoAtalho(tipo, hoje);
const hora = (iso) => (iso ? partesBrasil(iso).hora : "—");
const dataDe = (iso) => partesBrasil(iso).data;

export async function renderTempo(ctx) {
  const { area } = ctx;
  const hoje = hojeBrasil();
  let tipo = sessionStorage.getItem("fintria.tempo.periodo") || "este_mes";
  if (!PERIODOS.some(([k]) => k === tipo)) tipo = "este_mes";
  let { de, ate } = periodo(tipo === "outro" ? "este_mes" : tipo, hoje);
  let pessoa = "";
  let empresa = "";
  let visao = "empresas";
  let soRevisar = false;
  let dados;
  const resumo = await api("/api/tasks?view=summary");
  const empresas = resumo.companies;

  const selPeriodo = h("select", { class: "input", "aria-label": "Período" }, PERIODOS.map(([k, t]) => h("option", { value: k }, t)));
  selPeriodo.value = tipo;
  const inicio = h("input", { class: "input", type: "date", value: de, "aria-label": "De" });
  const fim = h("input", { class: "input", type: "date", value: ate, "aria-label": "Até" });
  const datas = h("span", { class: "row nowrap" }, inicio, "a", fim);
  const selPessoa = h("select", { class: "input", "aria-label": "Pessoa" });
  const selEmpresa = h("select", { class: "input", "aria-label": "Empresa" }, h("option", { value: "" }, "Todas as empresas"), empresas.map((c) => h("option", { value: c.id }, c.name)));
  const conteudo = h("div", { class: "stack" });

  selPeriodo.addEventListener("change", () => {
    tipo = selPeriodo.value;
    sessionStorage.setItem("fintria.tempo.periodo", tipo);
    if (tipo !== "outro") ({ de, ate } = periodo(tipo, hoje));
    inicio.value = de;
    fim.value = ate;
    carregar();
  });
  for (const i of [inicio, fim])
    i.addEventListener("change", () => {
      if (!inicio.value || !fim.value) return;
      tipo = "outro";
      selPeriodo.value = "outro";
      de = inicio.value;
      ate = fim.value;
      carregar();
    });
  selPessoa.addEventListener("change", () => ((pessoa = selPessoa.value), carregar()));
  selEmpresa.addEventListener("change", () => ((empresa = selEmpresa.value), carregar()));

  colocar(
    area,
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "toolbar" },
        selPeriodo,
        datas,
        selPessoa,
        selEmpresa,
        h("span", { class: "grow" }),
        botaoExportar({ arquivo: "tempo", abas: () => (dados ? abasExportacao() : [{ nome: "Tempo", linhas: [] }]) }),
        resumo.canEdit && empresas.length ? h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => editar(null) }, icon("plus"), "Lançar tempo") : null,
      ),
    ),
    conteudo,
  );

  async function carregar() {
    const q = new URLSearchParams({ view: "report", from: de, to: ate });
    if (pessoa) q.set("user", pessoa);
    if (empresa) q.set("company", empresa);
    try {
      dados = await api(`/api/time?${q}`);
    } catch (e) {
      return toast(e.message, "error");
    }
    if (!selPessoa.options.length || selPessoa.dataset.n !== String(dados.people.length)) {
      colocar(selPessoa, dados.canManage ? h("option", { value: "" }, "Toda a equipe") : null, dados.people.map((p) => h("option", { value: p.id }, p.name)));
      selPessoa.value = pessoa;
      selPessoa.dataset.n = String(dados.people.length);
    }
    selPessoa.hidden = !dados.canManage;
    desenhar();
  }

  function desenhar() {
    const s = dados.summary;
    const pausas = s.pessoas.reduce((a, p) => a + p.pausas, 0);
    const segPausa = s.pessoas.reduce((a, p) => a + p.segundosPausa, 0);
    const dias = s.dias.length;
    const abas = h(
      "div",
      { class: "seg", role: "radiogroup", "aria-label": "Visão" },
      [
        ["empresas", "Por empresa"],
        ["pessoas", "Por colaborador"],
        ["registros", `Registros (${s.sessoes})`],
      ].map(([k, t]) => {
        const r = h("input", { type: "radio", name: "visao-tempo", value: k, checked: k === visao });
        r.addEventListener("change", () => ((visao = k), desenhar()));
        return h("label", {}, r, h("span", {}, t));
      }),
    );
    colocar(
      conteudo,
      s.revisar
        ? h(
            "div",
            { class: "alert alert-warn row between" },
            h("span", {}, `${s.revisar} registro${s.revisar > 1 ? "s" : ""} encerrado${s.revisar > 1 ? "s" : ""} automaticamente (cronômetro esquecido aberto). Confira os horários.`),
            h("button", { class: "btn btn-sm", type: "button", onclick: () => ((visao = "registros"), (soRevisar = true), desenhar()) }, "Ver registros"),
          )
        : null,
      h(
        "div",
        { class: "kpi-row" },
        h("div", { class: "kpi kpi-strong" }, h("span", {}, "Tempo trabalhado"), h("strong", {}, formatarDuracao(s.total)), h("small", {}, `${formatarDataCurta(dados.from)} a ${formatarDataCurta(dados.to)}`)),
        h("div", { class: "kpi" }, h("span", {}, "Sessões"), h("strong", {}, String(s.sessoes))),
        h("div", { class: "kpi" }, h("span", {}, "Média por dia trabalhado"), h("strong", {}, formatarDuracao(dias ? s.total / dias : 0)), h("small", {}, `${dias} dia${dias === 1 ? "" : "s"} com registro`)),
        h("div", { class: "kpi" }, h("span", {}, "Pausas"), h("strong", {}, String(pausas)), h("small", {}, `${formatarDuracao(segPausa)} pausado`)),
      ),
      h("div", { class: "row" }, abas),
      !s.sessoes ? h("div", { class: "card" }, vazio("Nenhum tempo registrado no período", "Use o cronômetro no ambiente de cada empresa ou lance o tempo manualmente.", "clock")) : visao === "empresas" ? porEmpresa(s) : visao === "pessoas" ? porPessoa(s) : registros(),
    );
  }

  const barra = (seg, total) => h("span", { class: "progress-mini" }, h("span", { style: `width:${total ? Math.round((seg / total) * 100) : 0}%` }));

  function porEmpresa(s) {
    return h(
      "div",
      { class: "card table-wrap" },
      h(
        "table",
        { class: "companies" },
        h("thead", {}, h("tr", {}, h("th", {}, "Empresa"), h("th", { class: "num-col" }, "Tempo"), h("th", {}, "Participação"), h("th", { class: "num-col" }, "Sessões"), h("th", {}, "Quem trabalhou"))),
        h(
          "tbody",
          {},
          s.empresas.map((e) =>
            h(
              "tr",
              {},
              h("td", {}, h("a", { class: "link-strong", href: `#/m/tarefas/empresa/${e.id}` }, e.nome)),
              h("td", { class: "num-col" }, formatarDuracao(e.segundos)),
              h("td", { class: "nowrap" }, barra(e.segundos, s.total), `${s.total ? Math.round((e.segundos / s.total) * 100) : 0}%`),
              h("td", { class: "num-col" }, String(e.sessoes)),
              h("td", { class: "small" }, e.pessoas.join(", ")),
            ),
          ),
        ),
      ),
    );
  }

  function porPessoa(s) {
    return h(
      "div",
      { class: "card table-wrap" },
      h(
        "table",
        { class: "companies" },
        h(
          "thead",
          {},
          h("tr", {}, h("th", {}, "Colaborador"), h("th", { class: "num-col" }, "Tempo"), h("th", { class: "num-col" }, "Dias"), h("th", { class: "num-col" }, "Média/dia"), h("th", { class: "num-col" }, "Empresas"), h("th", { class: "num-col" }, "Pausas"), h("th", { class: "num-col" }, "Tempo pausado")),
        ),
        h(
          "tbody",
          {},
          s.pessoas.map((p) =>
            h(
              "tr",
              {},
              h("td", {}, h("strong", {}, p.nome)),
              h("td", { class: "num-col" }, formatarDuracao(p.segundos)),
              h("td", { class: "num-col" }, String(p.dias)),
              h("td", { class: "num-col" }, formatarDuracao(p.mediaDia)),
              h("td", { class: "num-col" }, String(p.empresas)),
              h("td", { class: "num-col" }, String(p.pausas)),
              h("td", { class: "num-col" }, formatarDuracao(p.segundosPausa)),
            ),
          ),
        ),
      ),
    );
  }

  function registros() {
    const lista = dados.entries.filter((e) => !soRevisar || e.review);
    const podeMexer = (e) => resumo.canEdit && e.endedAt && (dados.canManage || e.userId === dados.me);
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "toolbar" },
        h("label", { class: "switch small" }, (() => {
          const cb = h("input", { type: "checkbox", checked: soRevisar });
          cb.addEventListener("change", () => ((soRevisar = cb.checked), desenhar()));
          return cb;
        })(), "Só os que precisam de revisão"),
      ),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "companies" },
          h(
            "thead",
            {},
            h("tr", {}, h("th", {}, "Data"), h("th", {}, "Pessoa"), h("th", {}, "Empresa"), h("th", {}, "Horário"), h("th", { class: "num-col" }, "Pausas"), h("th", { class: "num-col" }, "Tempo"), h("th", {}), h("th", {})),
          ),
          h(
            "tbody",
            {},
            lista.length
              ? lista.map((e) =>
                  h(
                    "tr",
                    { class: e.review ? "row-warn" : null },
                    h("td", { class: "nowrap" }, formatarDataCurta(dataDe(e.startedAt))),
                    h("td", {}, e.userName),
                    h("td", {}, h("div", { class: "who" }, h("strong", {}, e.companyName), e.taskName ? h("span", {}, e.taskName) : null, e.note ? h("span", {}, e.note) : null)),
                    h("td", { class: "nowrap" }, `${hora(e.startedAt)} – ${e.endedAt ? hora(e.endedAt) : "agora"}`, e.endedAt && dataDe(e.endedAt) !== dataDe(e.startedAt) ? h("span", { class: "muted small" }, " (+1 dia)") : null),
                    h("td", { class: "num-col" }, e.pausedSeconds ? formatarDuracao(e.pausedSeconds) : "—"),
                    h("td", { class: "num-col" }, h("strong", {}, formatarDuracao(e.seconds))),
                    h(
                      "td",
                      { class: "nowrap" },
                      !e.endedAt ? h("span", { class: "badge badge-ok" }, e.pausedSince ? "Pausado" : "Em andamento") : null,
                      e.source === "manual" ? h("span", { class: "badge" }, "Manual") : null,
                      e.edited ? h("span", { class: "badge badge-warn" }, "Ajustado") : null,
                      e.review ? h("span", { class: "badge badge-danger", title: e.review }, "Revisar") : null,
                    ),
                    h(
                      "td",
                      { class: "actions" },
                      podeMexer(e)
                        ? [
                            e.review
                              ? h(
                                  "button",
                                  {
                                    class: "btn btn-sm",
                                    type: "button",
                                    title: "Os horários estão corretos",
                                    onclick: async () => {
                                      try {
                                        await api("/api/time", { action: "reviewOk", id: e.id });
                                        await carregar();
                                        atualizarCronometro();
                                      } catch (ex) {
                                        toast(ex.message, "error");
                                      }
                                    },
                                  },
                                  "Confirmar",
                                )
                              : null,
                            h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => editar(e) }, "Ajustar"),
                          ]
                        : null,
                    ),
                  ),
                )
              : h("tr", {}, h("td", { colspan: 8, class: "muted" }, "Nenhum registro.")),
          ),
        ),
      ),
    );
  }

  async function editar(e) {
    const ok = await openDialog((close) => {
      const erro = h("div", { class: "alert alert-error", hidden: true });
      const falhar = (m) => {
        erro.textContent = m;
        erro.hidden = false;
      };
      const comp = h("select", { class: "input", required: true }, h("option", { value: "" }, "Escolha a empresa"), empresas.map((c) => h("option", { value: c.id }, c.name)));
      comp.value = e?.companyId || (empresa || "");
      if (e && !empresas.some((c) => c.id === e.companyId)) comp.append(h("option", { value: e.companyId, selected: true }, e.companyName));
      const quem = dados.canManage && !e ? h("select", { class: "input" }, dados.people.map((p) => h("option", { value: p.id, selected: p.id === (pessoa || dados.me) }, p.name))) : null;
      const data = h("input", { class: "input", type: "date", required: true, value: e ? dataDe(e.startedAt) : hoje, max: hoje });
      const ini = h("input", { class: "input", type: "time", required: true, value: e ? hora(e.startedAt) : "" });
      const fimH = h("input", { class: "input", type: "time", required: true, value: e ? hora(e.endedAt) : "" });
      const pausas = h("input", { class: "input num", type: "number", min: 0, max: 1440, value: e ? Math.round(e.pausedSeconds / 60) : 0 });
      const obs = h("input", { class: "input", maxlength: 500, value: e?.note || "" });
      const total = h("span", { class: "muted small" });
      const calcular = () => {
        try {
          total.textContent = `Tempo trabalhado: ${formatarDuracao(validarLancamento({ data: data.value, inicio: ini.value, fim: fimH.value, pausas: pausas.value }).minutos * 60)}`;
        } catch {
          total.textContent = "";
        }
      };
      for (const c of [data, ini, fimH, pausas]) c.addEventListener("input", calcular);
      calcular();
      const enviar = async (fn) => {
        try {
          await fn();
          close(true);
        } catch (ex) {
          falhar(ex.message);
        }
      };
      const form = h(
        "form",
        { class: "dialog" },
        h(
          "div",
          { class: "dialog-head" },
          h("h2", {}, e ? "Ajustar registro" : "Lançar tempo"),
          h("p", { class: "muted small" }, e ? `${e.userName} · alterações ficam registradas no histórico.` : "Para quando o cronômetro não foi usado."),
        ),
        h(
          "div",
          { class: "dialog-body" },
          erro,
          e?.review ? h("div", { class: "alert alert-warn" }, e.review) : null,
          quem ? h("label", { class: "field" }, h("span", {}, "Pessoa"), quem) : null,
          h("label", { class: "field" }, h("span", {}, "Empresa"), comp),
          h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Data"), campoData(data, { sentido: "passado" })), h("label", { class: "field" }, h("span", {}, "Pausas (minutos)"), pausas)),
          h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Início"), ini), h("label", { class: "field" }, h("span", {}, "Término"), fimH)),
          h("span", { class: "hint" }, "Término menor que o início conta como dia seguinte (ex.: 22:00 às 01:00)."),
          h("label", { class: "field" }, h("span", {}, "Observação"), obs),
          total,
        ),
        h(
          "div",
          { class: "dialog-foot" },
          e
            ? h(
                "button",
                {
                  class: "btn btn-danger spacer",
                  type: "button",
                  onclick: () => confirm("Excluir este registro de tempo?") && enviar(() => api("/api/time", { action: "delete", id: e.id })),
                },
                icon("trash"),
                "Excluir",
              )
            : null,
          h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"),
          h("button", { class: "btn btn-primary", type: "submit" }, "Salvar"),
        ),
      );
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const entry = { data: data.value, inicio: ini.value, fim: fimH.value, pausas: pausas.value, observacao: obs.value };
        try {
          validarLancamento(entry);
        } catch (ex) {
          return falhar(ex.message);
        }
        enviar(() => api("/api/time", { action: "save", id: e?.id || null, user: quem?.value || null, company: comp.value, entry }));
      });
      return form;
    });
    if (ok) {
      toast(e ? "Registro ajustado." : "Tempo lançado.");
      await carregar();
      atualizarCronometro();
      atualizarResumo();
    }
  }

  function abasExportacao() {
    const linhas = dados.entries.map((e) => [
      formatarDataCurta(dataDe(e.startedAt)),
      e.userName,
      e.companyName,
      e.taskName || "",
      hora(e.startedAt),
      e.endedAt ? hora(e.endedAt) : "",
      Math.round(e.pausedSeconds / 60),
      formatarDuracao(e.seconds),
      Math.round((e.seconds / 3600) * 100) / 100,
      e.source === "manual" ? "Manual" : "Cronômetro",
      e.edited ? "Sim" : "",
      e.review ? "Sim" : "",
      e.note,
    ]);
    const cab = ["Data", "Pessoa", "Empresa", "Tarefa", "Início", "Término", "Pausas (min)", "Tempo (h:mm)", "Horas (decimal)", "Origem", "Ajustado", "Revisar", "Observação"];
    const s = dados.summary;
    return [
      { nome: "Registros", linhas: [cab, ...linhas] },
      { nome: "Por empresa", linhas: [["Empresa", "Horas", "Sessões"], ...s.empresas.map((e) => [e.nome, Math.round((e.segundos / 3600) * 100) / 100, e.sessoes])] },
      { nome: "Por colaborador", linhas: [["Pessoa", "Horas", "Sessões", "Pausas", "Minutos pausado"], ...s.pessoas.map((p) => [p.nome, Math.round((p.segundos / 3600) * 100) / 100, p.sessoes, p.pausas, Math.round(p.segundosPausa / 60)])] },
    ];
  }

  await carregar();
}
