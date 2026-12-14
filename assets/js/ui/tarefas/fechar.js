// Fechar o dia: horas registradas × jornada, linha do tempo e sugestões prontas para lançar
// (compromissos da Agenda, tarefas concluídas sem tempo e lacunas). A pessoa confere,
// ajusta empresa e horários e lança tudo de uma vez.
// #/m/tarefas/fechar[/AAAA-MM-DD]
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { formatarDataLonga, hojeBrasil, isoValida, somarDias } from "../../shared/tarefas.js";
import { deHora, formatarDuracao, paraHora, sugerirFechamento } from "../../shared/tempo.js";
import { atualizarResumo } from "../barra-tempo.js";
import { navegadorData, vazio } from "./comum.js";

const TIPOS = {
  agenda: ["Compromisso", "calendar", "badge-brand"],
  tarefa: ["Tarefa concluída", "check", "badge-ok"],
  lacuna: ["Sem registro", "alerta", "badge-warn"],
  manual: ["Novo período", "plus", ""],
};
const dur = (min) => formatarDuracao(min * 60);

export async function renderFechar(ctx, dataRota) {
  const { area } = ctx;
  const hoje = hojeBrasil();
  let data = isoValida(dataRota) && dataRota <= hoje ? dataRota : hoje;
  const topo = h("div", { class: "section-head" });
  const corpo = h("div", { class: "stack" });
  colocar(area, topo, corpo);

  async function carregar() {
    let d;
    try {
      d = await api(`/api/time?view=day&date=${data}`);
    } catch (e) {
      colocar(corpo, h("div", { class: "card" }, vazio("Não foi possível abrir o dia", e.message, "clock")));
      return;
    }
    desenhar(d);
  }
  const irPara = (nova) => {
    if (nova > hoje) nova = hoje;
    if (nova < somarDias(hoje, -62)) return toast("Dá para fechar até 62 dias para trás.", "error");
    history.replaceState(null, "", `#/m/tarefas/fechar/${nova}`);
    data = nova;
    carregar();
  };

  function desenhar(d) {
    const { registrado, sugestoes, limite } = sugerirFechamento(d);
    const jornada = d.dailyHours ? Math.round(d.dailyHours * 60) : 0;
    const linhas = sugestoes.map((s) => ({ ...s, fim: Math.min(s.fim, 1439), marcado: s.tipo !== "lacuna" }));

    colocar(
      topo,
      h(
        "div",
        { class: "stack-sm" },
        navegadorData(data, hoje, irPara, (x) => (x === hoje ? `Hoje, ${formatarDataLonga(x).toLowerCase()}` : formatarDataLonga(x)), "passado"),
        h("p", { class: "muted small" }, "Confira o que falta registrar: as sugestões vêm da sua Agenda e das tarefas que você concluiu."),
      ),
    );

    const kRegistrado = h("strong", {}, dur(registrado));
    const kCom = h("strong", {});
    const kFalta = h("strong", {});
    const kpis = h(
      "div",
      { class: "kpi-row" },
      h("div", { class: "kpi" }, h("span", {}, "Registrado"), kRegistrado, h("small", {}, jornada ? `de ${dur(jornada)} de jornada` : "neste dia")),
      h("div", { class: "kpi kpi-strong" }, h("span", {}, "Com as sugestões marcadas"), kCom, h("small", {}, "depois de lançar")),
      jornada ? h("div", { class: "kpi" }, h("span", {}, "Falta para a jornada"), kFalta, h("small", {}, `Jornada de referência: ${dur(jornada)}`)) : null,
    );
    const linhaDoTempo = h("div", { class: "card fd-timeline" });
    const lista = h("div", { class: "fd-list" });
    const total = h("span", { class: "muted small" });
    const lancar = h("button", { class: "btn btn-primary", type: "button" }, icon("check"), "Lançar selecionados");
    const barra = d.canEdit ? h("div", { class: "save-bar" }, h("div", { class: "save-info" }, h("strong", {}, "Fechar o dia"), total), lancar) : null;

    const marcadas = () => linhas.filter((l) => l.marcado);
    const valida = (l) => l.companyId && l.fim > l.inicio && l.fim <= limite;
    const atualizar = () => {
      const sel = marcadas();
      const soma = sel.filter(valida).reduce((t, l) => t + (l.fim - l.inicio), 0);
      kCom.textContent = dur(registrado + soma);
      kFalta.textContent = jornada ? dur(Math.max(0, jornada - registrado - soma)) : "";
      const ruins = sel.filter((l) => !valida(l)).length;
      total.textContent = sel.length
        ? `${sel.length} período${sel.length > 1 ? "s" : ""} · ${dur(soma)}${ruins ? ` · ${ruins} sem empresa ou com horário inválido` : ""}`
        : "Marque os períodos que quer lançar.";
      lancar.disabled = !sel.length || ruins > 0;
      desenharLinha(linhaDoTempo, d, limite, linhas);
    };

    const opcoesEmpresa = (sel) => {
      const s = h("select", { class: "input", "aria-label": "Empresa" }, h("option", { value: "" }, "Escolha a empresa…"), d.companies.map((c) => h("option", { value: c.id }, c.name)));
      // Empresa sugerida que não está na lista (ex.: encerrada): mostra mesmo assim.
      if (sel && !d.companies.some((c) => c.id === sel.companyId)) s.append(h("option", { value: sel.companyId }, sel.empresa || "Empresa"));
      s.value = sel?.companyId || "";
      return s;
    };
    const linhaSugestao = (l) => {
      const [rotulo, ic, cls] = TIPOS[l.tipo];
      const cb = h("input", { type: "checkbox", checked: l.marcado, disabled: !d.canEdit, "aria-label": `Lançar ${l.titulo}` });
      const empresa = opcoesEmpresa(l);
      const ini = h("input", { class: "input tempo", type: "time", value: paraHora(l.inicio), disabled: !d.canEdit, "aria-label": "Início" });
      const fim = h("input", { class: "input tempo", type: "time", value: paraHora(Math.min(l.fim, 1439)), disabled: !d.canEdit, "aria-label": "Fim" });
      const duracao = h("span", { class: "num muted small fd-dur" });
      const el = h(
        "div",
        { class: `fd-row${l.marcado ? " on" : ""}` },
        h("label", { class: "fd-check" }, cb),
        h("div", { class: "fd-info" }, h("span", { class: `badge ${cls}` }, icon(ic), rotulo), h("strong", {}, l.titulo), l.tipo === "lacuna" ? h("span", { class: "muted small" }, "Se foi pausa ou almoço, deixe desmarcado.") : null),
        h("div", { class: "fd-fields" }, empresa, h("div", { class: "row nowrap" }, ini, h("span", { class: "muted" }, "–"), fim, duracao)),
      );
      const ler = () => {
        l.companyId = empresa.value || null;
        l.empresa = empresa.selectedOptions[0]?.textContent || null;
        if (ini.value) l.inicio = deHora(ini.value);
        if (fim.value) l.fim = deHora(fim.value);
        duracao.textContent = l.fim > l.inicio ? dur(l.fim - l.inicio) : "—";
        el.classList.toggle("invalid", l.marcado && !valida(l));
        atualizar();
      };
      cb.addEventListener("change", () => {
        l.marcado = cb.checked;
        el.classList.toggle("on", cb.checked);
        ler();
      });
      for (const x of [empresa, ini, fim]) x.addEventListener("change", ler);
      empresa.disabled = !d.canEdit;
      ler();
      return el;
    };
    const desenharLista = () => colocar(lista, ...linhas.map(linhaSugestao));
    const novoPeriodo = () => {
      const fimUlt = Math.max(0, ...d.entries.map((e) => (e.end.slice(0, 10) === data ? deHora(e.end.slice(11, 16)) : 0)), ...linhas.map((l) => l.fim));
      const inicio = Math.min(fimUlt || 8 * 60, limite - 30);
      linhas.push({ tipo: "manual", titulo: "Período de trabalho", companyId: null, inicio: Math.max(0, inicio), fim: Math.min(Math.max(0, inicio) + 30, limite), marcado: true });
      desenharLista();
      lista.lastElementChild?.querySelector("select")?.focus();
    };

    lancar.addEventListener("click", async () => {
      const itens = marcadas().map((l) => ({
        company: l.companyId,
        date: data,
        start: paraHora(l.inicio),
        end: paraHora(l.fim),
        ...(l.routineId ? { routine: l.routineId, key: l.key } : {}),
        note: l.tipo === "agenda" ? l.titulo : l.tipo === "tarefa" ? "" : "Fechar o dia",
      }));
      lancar.disabled = true;
      try {
        const r = await api("/api/time", { action: "fill", items: itens });
        toast(`${r.count} período${r.count > 1 ? "s" : ""} lançado${r.count > 1 ? "s" : ""}.`);
        atualizarResumo();
        await carregar();
      } catch (e) {
        toast(e.message, "error");
        lancar.disabled = false;
      }
    });

    const registros = h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Já registrado"), h("p", { class: "muted small" }, "Para ajustar ou excluir, use Registros e relatórios.")), h("a", { class: "btn btn-sm", href: "#/m/tarefas/tempo" }, "Abrir registros")),
      d.entries.length
        ? h(
            "ul",
            { class: "dash-list" },
            d.entries.map((e) =>
              h(
                "li",
                { class: "fd-entry" },
                h("span", { class: "num fd-hora" }, `${e.start.slice(11, 16)} – ${e.endedAt ? e.end.slice(11, 16) : "agora"}`),
                h("div", { class: "dash-item" }, h("strong", {}, e.companyName), h("span", {}, [e.taskName, e.note].filter(Boolean).join(" · ") || (e.source === "timer" ? "Cronômetro" : "Lançamento manual"))),
                h("span", { class: "num small" }, formatarDuracao(e.seconds)),
              ),
            ),
          )
        : h("p", { class: "muted small dash-msg" }, "Nenhum registro neste dia."),
    );

    const fechado = !linhas.length;
    colocar(
      corpo,
      kpis,
      linhaDoTempo,
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "card-head" },
          h("div", {}, h("h2", {}, "Sugestões para lançar"), h("p", { class: "muted small" }, "Confira a empresa e os horários. Nada é lançado sem você confirmar.")),
          d.canEdit ? h("button", { class: "btn btn-sm", type: "button", onclick: novoPeriodo }, icon("plus"), "Adicionar período") : null,
        ),
        fechado
          ? h(
              "div",
              { class: "empty" },
              h("div", { class: "icon" }, icon("check")),
              h("h2", {}, jornada && registrado >= jornada * 0.9 ? "Dia fechado" : "Nada a sugerir"),
              h("p", {}, jornada && registrado < jornada * 0.9 ? `Faltam ${dur(jornada - registrado)} para a jornada. Se trabalhou nesse tempo, use "Adicionar período".` : "Não há compromissos nem tarefas concluídas sem tempo registrado."),
            )
          : null,
        lista,
      ),
      registros,
      barra,
    );
    desenharLista();
    if (fechado) atualizar();
  }

  await carregar();
}

// Linha do tempo do dia: registros (cheio), sugestões marcadas (tracejado) e lacunas.
function desenharLinha(el, d, limite, linhas) {
  const min = (t) => (t.slice(0, 10) < d.date ? 0 : t.slice(0, 10) > d.date ? 1440 : deHora(t.slice(11, 16)));
  const reg = d.entries.map((e) => ({ a: min(e.start), b: Math.min(min(e.end), 1440), titulo: `${e.companyName}${e.taskName ? ` · ${e.taskName}` : ""}` }));
  const sug = linhas.filter((l) => l.fim > l.inicio).map((l) => ({ a: l.inicio, b: l.fim, titulo: l.titulo, tipo: l.tipo, on: l.marcado }));
  const todos = [...reg, ...sug];
  let ini = Math.min(7 * 60, ...todos.map((x) => x.a));
  let fim = Math.max(19 * 60, ...todos.map((x) => x.b));
  ini = Math.floor(ini / 60) * 60;
  fim = Math.min(1440, Math.ceil(fim / 60) * 60);
  const pos = (m) => `${(((m - ini) / (fim - ini)) * 100).toFixed(2)}%`;
  const larg = (a, b) => `${(((b - a) / (fim - ini)) * 100).toFixed(2)}%`;
  const bloco = (x, cls) => h("span", { class: `fd-block ${cls}`, style: `left:${pos(x.a)};width:${larg(x.a, x.b)}`, title: `${paraHora(x.a)}–${paraHora(Math.min(x.b, 1439))} · ${x.titulo}` });
  const marcas = [];
  const passo = fim - ini > 12 * 60 ? 120 : 60;
  for (let m = ini; m <= fim; m += passo) marcas.push(h("span", { class: "fd-tick", style: `left:${pos(m)}` }, paraHora(Math.min(m, 1439)).slice(0, 2) + "h"));
  colocar(
    el,
    h("div", { class: "fd-track" }, limite < fim ? h("span", { class: "fd-future", style: `left:${pos(Math.max(limite, ini))};right:0`, title: "Ainda não aconteceu" }) : null, reg.map((x) => bloco(x, "reg")), sug.map((x) => bloco(x, `${x.tipo}${x.on ? " on" : ""}`))),
    h("div", { class: "fd-ticks" }, marcas),
    h(
      "div",
      { class: "fd-legend" },
      h("span", {}, h("i", { class: "fd-block reg" }), "Registrado"),
      h("span", {}, h("i", { class: "fd-block agenda on" }), "Sugestão marcada"),
      h("span", {}, h("i", { class: "fd-block lacuna" }), "Sem registro"),
    ),
  );
}
