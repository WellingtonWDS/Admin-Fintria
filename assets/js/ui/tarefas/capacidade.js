// Capacidade da equipe (Fase 17): horas disponíveis no mês (carga − feriados, férias e ausências),
// carga prevista (planos das empresas de que a pessoa é responsável) × real (tempo registrado),
// simulação de cliente novo e cadastro de férias e ausências.
// Os números vêm de /api/profit?view=capacity (assets/js/shared/capacidade.js no servidor).
import { api } from "../../api.js";
import { colocar, h, toast } from "../../dom.js";
import {
  LIMITE_CONTRATAR,
  TIPOS_AUSENCIA,
  simular,
} from "../../shared/capacidade.js";
import { rotuloMesLongo, somarMeses } from "../../shared/rentabilidade.js";
import { campoSelect, rotulo } from "../campos.js";
import { indicador } from "../comum.js";
import { dataBr } from "../documentos.js";
import { horas, pct } from "../rentabilidade/mes.js";

const barra = (p) =>
  h(
    "span",
    { class: `progress-mini${p >= LIMITE_CONTRATAR ? " progress-alta" : ""}` },
    h("span", { style: `width:${Math.min(100, p || 0)}%` }),
  );
const tipoDe = (k) => TIPOS_AUSENCIA.find(([x]) => x === k)?.[1] || k;

// Em Tarefas › Capacidade (#/m/tarefas/capacidade[/<AAAA-MM>]); só gestores e quem vê a Rentabilidade.
export async function renderCapacidade(ctx, mes) {
  const { area } = ctx;
  let d;
  try {
    d = await api(`/api/profit?view=capacity${/^\d{4}-\d{2}$/.test(mes || "") ? `&month=${mes}` : ""}${ctx.admin ? "&admin=1" : ""}`);
  } catch (e) {
    return colocar(area, h("div", { class: "card" }, h("div", { class: "card-body" }, h("p", { class: "muted" }, e.message))));
  }
  const cap = d.capacity;
  const t = cap.total;
  const recarregar = () => renderCapacidade(ctx, d.month.slice(0, 7));
  const irMes = (n) => `#/m/tarefas/capacidade/${somarMeses(d.month, n).slice(0, 7)}`;
  const admin = h("input", { type: "checkbox", checked: !!ctx.admin });
  admin.addEventListener("change", () => renderCapacidade({ ...ctx, admin: admin.checked }, d.month.slice(0, 7)));
  const barraMes = h(
    "div",
    { class: "rent-bar" },
    h(
      "div",
      { class: "row nowrap" },
      h("a", { class: "btn btn-sm", href: irMes(-1), "aria-label": "Mês anterior" }, "‹"),
      h("strong", { class: "date-title" }, rotuloMesLongo(d.month)),
      h("a", { class: "btn btn-sm", href: irMes(1), "aria-label": "Próximo mês" }, "›"),
      d.month !== `${d.today.slice(0, 7)}-01` ? h("a", { class: "btn btn-sm btn-ghost", href: "#/m/tarefas/capacidade" }, "Mês atual") : null,
    ),
    h("label", { class: "switch small", title: "Conta o tempo apontado por administradores na carga real." }, admin, "Incluir horas do admin"),
  );
  const nomeDe = new Map(d.people.map((p) => [p.id, p.name]));

  colocar(
    area,
    barraMes,
    h(
      "div",
      { class: "kpi-row" },
      indicador(
        "Horas disponíveis",
        horas(t.disponivel),
        "Carga menos feriados, férias e ausências",
        true,
      ),
      indicador(
        "Carga prevista",
        horas(t.previsto),
        `${pct(t.previstoPct)} do disponível (tempo dos planos)`,
      ),
      indicador(
        "Carga real",
        horas(t.real),
        `${pct(t.realPct)} do disponível até hoje`,
      ),
      indicador(
        "Folga prevista",
        horas(Math.max(0, t.folga)),
        t.folga < 0 ? `Faltam ${horas(-t.folga)}` : "Cabe cliente novo",
      ),
    ),
    cap.contratar
      ? h(
          "div",
          { class: "alert alert-warn" },
          `A carga prevista está em ${pct(t.previstoPct)} das horas disponíveis (limite ${LIMITE_CONTRATAR}%). É hora de planejar uma contratação ou redistribuir empresas.`,
        )
      : null,
    tabelaEquipe(cap),
    cartaoSimulacao(cap, d.tables),
    cartaoAusencias(d, nomeDe, recarregar),
  );
}

function tabelaEquipe(cap) {
  const cab = [
    "Pessoa",
    "Carga mensal",
    "Ausente",
    "Disponível",
    "Prevista",
    "% prevista",
    "Real",
    "% real",
    "Folga",
  ];
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-head" },
      h(
        "div",
        {},
        h("h2", {}, `Equipe em ${rotuloMesLongo(cap.mes).toLowerCase()}`),
        h(
          "p",
          { class: "muted small" },
          "Prevista: tempo do plano das empresas de que a pessoa é a responsável principal. Real: tempo registrado no mês, em qualquer empresa.",
        ),
      ),
    ),
    h(
      "div",
      { class: "card-body" },
      cap.equipe.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "mini-table" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  cab.map((c, i) => h("th", { class: i ? "num-col" : "" }, c)),
                ),
              ),
              h(
                "tbody",
                {},
                cap.equipe.map((p) =>
                  h(
                    "tr",
                    {},
                    h(
                      "td",
                      {
                        title: p.empresas.length
                          ? p.empresas
                              .map((c) => `${c.nome}: ${horas(c.horas)}`)
                              .join("\n")
                          : "Nenhuma empresa como responsável principal",
                      },
                      p.nome,
                      h(
                        "span",
                        { class: "muted small" },
                        ` · ${p.empresas.length} empresa${p.empresas.length === 1 ? "" : "s"}`,
                      ),
                    ),
                    h("td", { class: "num-col" }, horas(p.carga)),
                    h(
                      "td",
                      { class: "num-col" },
                      p.diasAusente
                        ? `${p.diasAusente} dia${p.diasAusente === 1 ? "" : "s"}`
                        : "—",
                    ),
                    h("td", { class: "num-col" }, horas(p.disponivel)),
                    h("td", { class: "num-col" }, horas(p.previsto)),
                    h(
                      "td",
                      { class: "num-col nowrap" },
                      barra(p.previstoPct),
                      pct(p.previstoPct),
                    ),
                    h("td", { class: "num-col" }, horas(p.real)),
                    h("td", { class: "num-col" }, pct(p.realPct)),
                    h(
                      "td",
                      { class: `num-col ${p.folga < 0 ? "text-danger" : ""}` },
                      p.folga < 0 ? `−${horas(-p.folga)}` : horas(p.folga),
                    ),
                  ),
                ),
              ),
            ),
          )
        : h(
            "p",
            { class: "muted" },
            "Ninguém com carga mensal cadastrada. Defina a carga de cada pessoa em Usuários (perfil de equipe).",
          ),
      cap.semResponsavel.length
        ? h(
            "p",
            { class: "hint" },
            `Sem responsável principal na equipe (entram só no total): ${cap.semResponsavel.map((c) => `${c.nome} ${horas(c.horas)}`).join(", ")}.`,
          )
        : null,
      cap.semPrevisto.length
        ? h(
            "p",
            { class: "hint" },
            `Sem plano nem tempo contratado (fora da carga prevista): ${cap.semPrevisto.map((c) => c.nome).join(", ")}.`,
          )
        : null,
    ),
  );
}

function cartaoSimulacao(cap, tabelas) {
  const opcoes = [
    ["", "Informar as horas"],
    ...tabelas.flatMap((tb) =>
      tb.plans
        .filter((p) => p.minutes > 0)
        .map((p) => [
          `${p.minutes}`,
          `${tb.name} · ${p.name} (${horas(p.minutes / 60)})`,
        ]),
    ),
  ];
  const manual = h("input", {
    class: "input",
    type: "number",
    min: 0,
    max: 400,
    step: 0.5,
    value: "10",
    "aria-label": "Horas por mês",
  });
  const resultado = h("div", { class: "stack-sm" });
  let minutos = 600;
  const plano = campoSelect({
    valor: "",
    opcoes,
    aoMudar: (v) => {
      manual.disabled = !!v;
      if (v) manual.value = String(Math.round(Number(v) / 6) / 10);
      minutos = v ? Number(v) : Number(manual.value || 0) * 60;
      desenhar();
    },
  });
  manual.addEventListener("input", () => {
    minutos = Number(manual.value || 0) * 60;
    desenhar();
  });
  function desenhar() {
    const s = simular(cap, minutos);
    colocar(
      resultado,
      s.quemPode.length
        ? h(
            "div",
            { class: "alert alert-ok" },
            `Cabe em ${s.quemPode.length === 1 ? "1 pessoa" : `${s.quemPode.length} pessoas`} sem passar de ${LIMITE_CONTRATAR}% da capacidade: ${s.quemPode.map((p) => p.nome).join(", ")}.`,
          )
        : h(
            "div",
            { class: "alert alert-warn" },
            `Ninguém tem folga para ${horas(s.horas)} por mês sem passar de ${LIMITE_CONTRATAR}%.`,
          ),
      s.contratar
        ? h(
            "p",
            {},
            h(
              "strong",
              {},
              `Contratar: cerca de ${s.contratar} pessoa${s.contratar === 1 ? "" : "s"}`,
            ),
            ` (faltam ${horas(s.horasFaltando)} para a equipe ficar em ${LIMITE_CONTRATAR}%; a equipe iria a ${pct(s.depoisPct)}).`,
          )
        : h(
            "p",
            { class: "muted small" },
            `Com este cliente, a equipe iria a ${pct(s.depoisPct)} da capacidade prevista.`,
          ),
      s.pessoas.length
        ? h(
            "table",
            { class: "mini-table" },
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                h("th", {}, "Pessoa"),
                h("th", { class: "num-col" }, "Folga"),
                h("th", { class: "num-col" }, "Prevista depois"),
              ),
            ),
            h(
              "tbody",
              {},
              s.pessoas.map((p) =>
                h(
                  "tr",
                  {},
                  h(
                    "td",
                    {},
                    p.nome,
                    p.cabe
                      ? h(
                          "span",
                          { class: "badge badge-ok", style: "margin-left:6px" },
                          "pode atender",
                        )
                      : null,
                  ),
                  h(
                    "td",
                    { class: "num-col" },
                    p.folga < 0 ? `−${horas(-p.folga)}` : horas(p.folga),
                  ),
                  h(
                    "td",
                    { class: "num-col nowrap" },
                    barra(p.depoisPct),
                    pct(p.depoisPct),
                  ),
                ),
              ),
            ),
          )
        : null,
    );
  }
  desenhar();
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-head" },
      h(
        "div",
        {},
        h("h2", {}, "Simular cliente novo"),
        h(
          "p",
          { class: "muted small" },
          "Se entrar um cliente deste plano, quem pode atender? Considera a carga prevista do mês.",
        ),
      ),
    ),
    h(
      "div",
      { class: "card-body" },
      h(
        "div",
        { class: "row" },
        rotulo("Plano", plano),
        rotulo("Horas por mês", manual),
      ),
      resultado,
    ),
  );
}

function cartaoAusencias(d, nomeDe, recarregar) {
  const lista = d.absences;
  const form = h("div", { class: "row", hidden: true });
  if (d.canEdit) {
    let pessoa = d.people[0]?.id || "";
    let tipo = "ferias";
    const de = h("input", { class: "input", type: "date", value: d.today });
    const ate = h("input", { class: "input", type: "date", value: d.today });
    const nota = h("input", {
      class: "input",
      maxlength: 200,
      placeholder: "Opcional",
    });
    const salvar = h(
      "button",
      { class: "btn btn-primary btn-sm", type: "button" },
      "Salvar",
    );
    salvar.addEventListener("click", async () => {
      salvar.disabled = true;
      try {
        await api("/api/profit", {
          action: "absenceSave",
          user: pessoa,
          kind: tipo,
          from: de.value,
          to: ate.value,
          note: nota.value,
        });
        toast("Ausência salva.");
        recarregar();
      } catch (e) {
        toast(e.message, "error");
        salvar.disabled = false;
      }
    });
    colocar(
      form,
      rotulo(
        "Pessoa",
        campoSelect({
          valor: pessoa,
          opcoes: d.people.map((p) => [p.id, p.name]),
          aoMudar: (v) => (pessoa = v),
        }),
      ),
      rotulo(
        "Tipo",
        campoSelect({
          valor: tipo,
          opcoes: TIPOS_AUSENCIA,
          aoMudar: (v) => (tipo = v),
        }),
      ),
      rotulo("De", de),
      rotulo("Até", ate),
      rotulo("Observação", nota),
      salvar,
    );
  }
  const apagar = async (a) => {
    if (
      !confirm(
        `Remover ${tipoDe(a.kind).toLowerCase()} de ${nomeDe.get(a.userId) || "—"} (${dataBr(a.from)} a ${dataBr(a.to)})?`,
      )
    )
      return;
    try {
      await api("/api/profit", { action: "absenceDelete", id: a.id });
      recarregar();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-head" },
      h(
        "div",
        {},
        h("h2", {}, "Férias e ausências"),
        h(
          "p",
          { class: "muted small" },
          "Deste mês em diante. Dias úteis ausentes saem das horas disponíveis.",
        ),
      ),
      d.canEdit
        ? h(
            "button",
            {
              class: "btn btn-sm",
              type: "button",
              onclick: () => (form.hidden = !form.hidden),
            },
            "Adicionar",
          )
        : null,
    ),
    h(
      "div",
      { class: "card-body" },
      form,
      lista.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "mini-table" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  h("th", {}, "Pessoa"),
                  h("th", {}, "Tipo"),
                  h("th", {}, "Período"),
                  h("th", {}, "Observação"),
                  h("th", {}, ""),
                ),
              ),
              h(
                "tbody",
                {},
                lista.map((a) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, nomeDe.get(a.userId) || "Pessoa inativa"),
                    h("td", {}, tipoDe(a.kind)),
                    h(
                      "td",
                      { class: "nowrap" },
                      a.from === a.to
                        ? dataBr(a.from)
                        : `${dataBr(a.from)} a ${dataBr(a.to)}`,
                    ),
                    h("td", {}, a.note || "—"),
                    h(
                      "td",
                      { class: "num-col" },
                      d.canEdit
                        ? h(
                            "button",
                            {
                              class: "btn btn-sm btn-ghost",
                              type: "button",
                              onclick: () => apagar(a),
                            },
                            "Remover",
                          )
                        : null,
                    ),
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "Nenhuma férias ou ausência cadastrada."),
    ),
  );
}
