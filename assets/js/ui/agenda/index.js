// Módulo Agenda: compromissos, tarefas e eventos do Google no mesmo calendário.
// #/m/agenda                    agenda geral (semana ou mês)
// #/m/agenda/empresa/<id>       já filtrada por uma empresa
// #/m/agenda/google/<situação>  volta da conexão com o Google (mostra o aviso e limpa o endereço)
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { dataDe, diasDoEvento, distribuirDia, gradeMes, horaDe, inicioSemana, noTopoDoDia, somarMes } from "../../shared/agenda.js";
import { formatarDataCurta, hojeBrasil, somarDias } from "../../shared/tarefas.js";
import { abrirTarefa, vazio } from "../tarefas/comum.js";
import { editarEvento, quando, verEvento, verGoogle } from "./evento.js";

const CHAVE = "fintria.agenda";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const HORA_PX = 44;
const AVISOS = {
  conectado: ["Google Agenda conectado. Seus compromissos daqui vão para lá.", "info"],
  negado: ["A conexão com o Google foi cancelada.", "error"],
  escopo: ["Para conectar, marque a permissão de ver e editar os eventos da agenda na tela do Google.", "error"],
  expirado: ["O pedido de conexão expirou. Tente de novo.", "error"],
  falha: ["Não foi possível conectar ao Google agora. Tente de novo.", "error"],
  config: ["A conexão com o Google ainda não foi configurada pelo administrador.", "error"],
  cofre: ["A chave do cofre (VAULT_KEY) não está configurada: sem ela não dá para guardar a conexão.", "error"],
  "sem-acesso": ["O módulo Agenda não está liberado para você.", "error"],
};

const mesTitulo = (mes) => {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} de ${a}`;
};
const semanaTitulo = (de) => {
  const ate = somarDias(de, 6);
  const [a1, m1, d1] = de.split("-").map(Number);
  const [a2, m2, d2] = ate.split("-").map(Number);
  if (m1 === m2) return `${d1} a ${d2} de ${MESES[m2 - 1]} de ${a2}`;
  return `${d1} de ${MESES[m1 - 1]}${a1 !== a2 ? ` de ${a1}` : ""} a ${d2} de ${MESES[m2 - 1]} de ${a2}`;
};
const estreita = () => window.matchMedia("(max-width: 720px)").matches;

export async function renderAgenda(ctx) {
  const [secao, arg] = ctx.rota || [];
  if (secao === "google") {
    const [msg, tipo] = AVISOS[arg] || AVISOS.falha;
    toast(msg, tipo);
    history.replaceState(null, "", "#/m/agenda");
  }
  const guardado = (() => {
    try {
      return { ...JSON.parse(localStorage.getItem(CHAVE)), ...JSON.parse(sessionStorage.getItem(CHAVE)) };
    } catch {
      return {};
    }
  })();
  const hoje = hojeBrasil();
  const estado = {
    modo: guardado.modo === "mes" ? "mes" : "semana",
    ref: guardado.ref || hoje,
    pessoa: guardado.pessoa || "todos",
    empresa: secao === "empresa" && arg ? arg : guardado.empresa || "",
    tarefas: guardado.tarefas !== false,
    google: guardado.google !== false,
  };
  const guardar = () => {
    localStorage.setItem(CHAVE, JSON.stringify({ modo: estado.modo, tarefas: estado.tarefas, google: estado.google }));
    sessionStorage.setItem(CHAVE, JSON.stringify({ ref: estado.ref, pessoa: estado.pessoa, empresa: secao === "empresa" ? "" : estado.empresa }));
  };
  let dados;

  const area = ctx.page.appendChild(h("div", { class: "stack" }));
  const conexao = h("div");
  const barra = h("div", { class: "toolbar agenda-bar" });
  const corpo = h("div", { class: "agenda-body" });
  colocar(area, conexao, h("div", { class: "card" }, barra, corpo));

  const periodo = () => {
    if (estado.modo === "mes") return gradeMes(estado.ref.slice(0, 7));
    const de = inicioSemana(estado.ref);
    return { de, ate: somarDias(de, 6) };
  };

  async function carregar() {
    const { de, ate } = periodo();
    guardar();
    try {
      dados = await api(`/api/agenda?view=range&from=${de}&to=${ate}`);
    } catch (e) {
      colocar(conexao);
      colocar(barra);
      return colocar(corpo, vazio("Não foi possível abrir a agenda", e.message, "calendar"));
    }
    if (estado.empresa && estado.empresa !== "geral" && !dados.companies.some((c) => c.id === estado.empresa)) estado.empresa = "";
    desenhar();
  }

  // ------------------------------------------------------------ filtros ---
  function filtrados() {
    const p = estado.pessoa === "eu" ? dados.me : estado.pessoa;
    const daPessoa = (ev) => p === "todos" || ev.ownerId === p || ev.participants.includes(p);
    const daEmpresa = (id) => !estado.empresa || (estado.empresa === "geral" ? !id : id === estado.empresa);
    return {
      eventos: dados.events.filter((ev) => daPessoa(ev) && daEmpresa(ev.companyId)),
      tarefas: estado.tarefas && dados.hasTasks ? dados.tasks.filter((t) => (p === "todos" || t.responsavel === p) && daEmpresa(t.empresaId)) : [],
      google: estado.google && !estado.empresa && (p === "todos" || p === dados.me) ? dados.googleEvents : [],
    };
  }

  // ------------------------------------------------------------ desenho ---
  function desenhar() {
    desenharConexao();
    desenharBarra();
    const f = filtrados();
    if (estado.modo === "mes") desenharMes(f);
    else if (estreita()) desenharLista(f);
    else desenharSemana(f);
  }

  function desenharConexao() {
    const g = dados.google;
    if (!dados.googleReady) {
      return colocar(
        conexao,
        dados.isAdmin
          ? h("div", { class: "alert alert-warn" }, "A conexão com o Google Agenda ainda não está configurada. Veja o passo a passo em docs/implantacao.md (GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET na Vercel).")
          : null,
      );
    }
    const conectar = h("a", { class: "btn btn-sm btn-primary", href: "/api/google?action=connect" }, "Conectar Google Agenda");
    if (!g)
      return colocar(
        conexao,
        h(
          "div",
          { class: "card agenda-google" },
          h("span", { class: "agenda-google-icon" }, icon("calendar")),
          h("div", {}, h("strong", {}, "Conecte o seu Google Agenda"), h("span", { class: "muted small" }, "Os compromissos em que você participa vão para o seu Google, e os eventos de lá aparecem aqui (só para você).")),
          conectar,
        ),
      );
    const desconectar = h(
      "button",
      {
        class: "btn btn-sm btn-ghost",
        type: "button",
        onclick: async () => {
          if (!confirm("Desconectar o Google Agenda? Os compromissos já enviados continuam no seu Google, mas deixam de ser atualizados.")) return;
          try {
            await api("/api/google", { action: "disconnect" });
            toast("Google Agenda desconectado.");
            await carregar();
          } catch (e) {
            toast(e.message, "error");
          }
        },
      },
      "Desconectar",
    );
    if (g.status === "erro")
      return colocar(
        conexao,
        h(
          "div",
          { class: "alert alert-warn agenda-google-alert" },
          h("span", {}, h("strong", {}, `Google Agenda (${g.email}): `), g.error || "a conexão precisa ser refeita."),
          h("span", { class: "row" }, h("a", { class: "btn btn-sm", href: "/api/google?action=connect" }, "Conectar de novo"), desconectar),
        ),
      );
    colocar(
      conexao,
      h(
        "div",
        { class: "agenda-google-ok" },
        h("span", { class: "dot-ok", "aria-hidden": "true" }),
        h("span", { class: "muted small" }, `Google Agenda conectado: ${g.email}`),
        dados.googleError ? h("span", { class: "text-warn small" }, ` · ${dados.googleError}`) : null,
        desconectar,
      ),
    );
  }

  function desenharBarra() {
    const { de } = periodo();
    const passo = (n) => {
      estado.ref = estado.modo === "mes" ? `${somarMes(estado.ref.slice(0, 7), n)}-01` : somarDias(inicioSemana(estado.ref), 7 * n);
      carregar();
    };
    const titulo = estado.modo === "mes" ? mesTitulo(estado.ref.slice(0, 7)) : semanaTitulo(de);
    const seg = h(
      "div",
      { class: "seg", role: "radiogroup", "aria-label": "Visualização" },
      [
        ["semana", "Semana"],
        ["mes", "Mês"],
      ].map(([k, t]) =>
        h(
          "label",
          {},
          h("input", {
            type: "radio",
            name: "agenda-modo",
            checked: estado.modo === k,
            onchange: () => {
              estado.modo = k;
              carregar();
            },
          }),
          h("span", {}, t),
        ),
      ),
    );
    const pessoa = h(
      "select",
      {
        class: "input",
        "aria-label": "Pessoa",
        onchange: (e) => {
          estado.pessoa = e.target.value;
          guardar();
          desenhar();
        },
      },
      h("option", { value: "todos" }, "Todas as pessoas"),
      h("option", { value: "eu" }, "Só os meus"),
      dados.team.filter((t) => t.id !== dados.me).map((t) => h("option", { value: t.id }, t.name)),
    );
    pessoa.value = estado.pessoa;
    if (pessoa.value !== estado.pessoa) pessoa.value = estado.pessoa = "todos";
    const empresa = h(
      "select",
      {
        class: "input",
        "aria-label": "Empresa",
        onchange: (e) => {
          estado.empresa = e.target.value;
          guardar();
          desenhar();
        },
      },
      h("option", { value: "" }, "Todas as empresas"),
      h("option", { value: "geral" }, "Só compromissos gerais"),
      dados.companies.map((c) => h("option", { value: c.id }, c.name)),
    );
    empresa.value = estado.empresa;
    const chave = (rotulo, k, visivel = true) =>
      visivel
        ? h(
            "label",
            { class: "switch small" },
            h("input", {
              type: "checkbox",
              checked: estado[k],
              onchange: (e) => {
                estado[k] = e.target.checked;
                guardar();
                desenhar();
              },
            }),
            rotulo,
          )
        : null;
    colocar(
      barra,
      h(
        "div",
        { class: "row nowrap agenda-nav" },
        h("button", { class: "btn btn-sm", type: "button", "aria-label": estado.modo === "mes" ? "Mês anterior" : "Semana anterior", onclick: () => passo(-1) }, "‹"),
        h(
          "button",
          {
            class: "btn btn-sm",
            type: "button",
            onclick: () => {
              estado.ref = hoje;
              carregar();
            },
          },
          "Hoje",
        ),
        h("button", { class: "btn btn-sm", type: "button", "aria-label": estado.modo === "mes" ? "Próximo mês" : "Próxima semana", onclick: () => passo(1) }, "›"),
        h("strong", { class: "date-title" }, titulo),
      ),
      seg,
      pessoa,
      empresa,
      h("div", { class: "row" }, chave("Tarefas", "tarefas", dados.hasTasks), chave("Google", "google", !!dados.google)),
      dados.canEdit
        ? h("button", { class: "btn btn-sm btn-primary agenda-new", type: "button", onclick: () => novo({ date: estado.modo === "semana" && hoje >= de && hoje <= somarDias(de, 6) ? hoje : estado.modo === "mes" ? (estado.ref.slice(0, 7) === hoje.slice(0, 7) ? hoje : `${estado.ref.slice(0, 7)}-01`) : de }) }, icon("plus"), "Novo compromisso")
        : null,
    );
  }

  // Itens de um dia, na ordem: dia inteiro, com horário, tarefas, Google.
  function doDia(f, dia) {
    const evs = f.eventos.filter((ev) => diasDoEvento(ev).includes(dia));
    const gs = f.google.filter((g) => diasDoEvento(g).includes(dia));
    const ordem = (a, b) => (a.allDay === b.allDay ? (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) : a.allDay ? -1 : 1);
    return {
      eventos: evs.sort(ordem),
      tarefas: f.tarefas.filter((t) => t.data === dia),
      google: gs.sort(ordem),
    };
  }

  const horaCurta = (ev, dia) => (ev.allDay || noTopoDoDia(ev, dia) ? "" : dataDe(ev.start) === dia ? horaDe(ev.start) : "↳");

  function chipEvento(ev, dia) {
    return h(
      "button",
      { class: `ag-chip ag-ev${ev.private ? " ag-private" : ""}${ev.sync.some((s) => s.state === "erro") ? " ag-warn" : ""}`, type: "button", title: `${ev.title} · ${quando(ev)}`, onclick: (e) => (e.stopPropagation(), abrirEvento(ev)) },
      horaCurta(ev, dia) ? h("span", { class: "ag-time" }, horaCurta(ev, dia)) : null,
      ev.private ? icon("lock") : null,
      ev.title,
    );
  }
  // Compromissos e eventos do Google juntos, por horário; tarefas no fim.
  const chipsDoDia = (x, d) => [
    ...[...x.eventos, ...x.google].sort((a, b) => (a.allDay === b.allDay ? (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) : a.allDay ? -1 : 1)).map((ev) => (ev.sync ? chipEvento(ev, d) : chipGoogle(ev, d))),
    ...grupoTarefas(x.tarefas),
  ];
  // Muitas tarefas no mesmo dia viram um resumo ("6 tarefas · 2 atrasadas") que abre a lista.
  function grupoTarefas(tarefas) {
    if (tarefas.length <= 2) return tarefas.map(chipTarefa);
    const atrasadas = tarefas.filter((t) => t.situacao === "atrasada").length;
    const feitas = tarefas.filter((t) => t.situacao === "feita").length;
    const grupo = h(
      "details",
      { class: `ag-task-group${atrasadas ? " tem-atraso" : ""}`, onclick: (e) => e.stopPropagation() },
      h(
        "summary",
        { class: "ag-chip ag-task", title: "Mostrar as tarefas do dia" },
        icon("check"),
        `${tarefas.length} tarefas`,
        atrasadas ? h("span", { class: "ag-count atraso" }, `${atrasadas} atrasada${atrasadas > 1 ? "s" : ""}`) : feitas ? h("span", { class: "ag-count" }, `${feitas} feita${feitas > 1 ? "s" : ""}`) : null,
      ),
      h("div", { class: "ag-task-items" }, tarefas.map(chipTarefa)),
    );
    return [grupo];
  }
  function chipGoogle(g, dia) {
    return h(
      "button",
      { class: "ag-chip ag-google", type: "button", title: `${g.title} · Google Agenda`, onclick: (e) => (e.stopPropagation(), verGoogle(g)) },
      horaCurta(g, dia) ? h("span", { class: "ag-time" }, horaCurta(g, dia)) : null,
      g.title,
    );
  }
  function chipTarefa(t) {
    return h(
      "button",
      { class: `ag-chip ag-task cal-${t.situacao}`, type: "button", title: `Tarefa: ${t.nome} · ${t.empresa}`, onclick: (e) => (e.stopPropagation(), abrirTarefa(t, { podeEditar: dados.tasksWrite, team: dados.taskTeam, aoMudar: carregar })) },
      icon("check"),
      t.nome,
    );
  }

  // ------------------------------------------------------------ mês ---
  function desenharMes(f) {
    const { de, ate } = periodo();
    const mes = estado.ref.slice(0, 7);
    const celulas = [];
    for (let d = de; d <= ate; d = somarDias(d, 1)) {
      const x = doDia(f, d);
      const chips = chipsDoDia(x, d);
      const feriado = dados.holidays[d];
      const dia = d;
      celulas.push(
        h(
          "div",
          {
            class: `cal-day ag-day${d.startsWith(mes) ? "" : " out"}${d === dados.today ? " today" : ""}${feriado ? " holiday" : ""}${dados.canEdit || estreita() ? " ag-click" : ""}`,
            // No celular os itens do mês são só marcas: tocar no dia abre a semana.
            onclick: () => {
              if (estreita()) {
                estado.ref = dia;
                estado.modo = "semana";
                carregar();
              } else if (dados.canEdit) novo({ date: dia });
            },
          },
          h(
            "button",
            {
              class: "cal-num",
              type: "button",
              title: "Ver a semana",
              onclick: (e) => {
                e.stopPropagation();
                estado.ref = dia;
                estado.modo = "semana";
                carregar();
              },
            },
            String(Number(d.slice(8))),
          ),
          feriado ? h("span", { class: "cal-holiday" }, feriado) : null,
          chips.slice(0, 4),
          chips.length > 4
            ? h(
                "button",
                {
                  class: "ag-more",
                  type: "button",
                  onclick: (e) => {
                    e.stopPropagation();
                    estado.ref = dia;
                    estado.modo = "semana";
                    carregar();
                  },
                },
                `+${chips.length - 4} mais`,
              )
            : null,
        ),
      );
    }
    colocar(
      corpo,
      h("div", { class: "cal ag-month" }, SEMANA.map((s) => h("div", { class: "cal-head" }, s)), celulas),
      legenda(),
    );
  }

  // ------------------------------------------------------------ semana ---
  function desenharSemana(f) {
    const { de } = periodo();
    const dias = Array.from({ length: 7 }, (_, i) => somarDias(de, i));
    const topo = dias.map((d) => {
      const x = doDia(f, d);
      return h(
        "div",
        { class: `ag-allday${d === dados.today ? " today" : ""}` },
        dados.holidays[d] ? h("span", { class: "cal-holiday" }, dados.holidays[d]) : null,
        x.eventos.filter((ev) => noTopoDoDia(ev, d)).map((ev) => chipEvento(ev, d)),
        grupoTarefas(x.tarefas),
        x.google.filter((g) => noTopoDoDia(g, d)).map((g) => chipGoogle(g, d)),
      );
    });
    const colunas = dias.map((d) => {
      const x = doDia(f, d);
      // Compromissos do sistema e do Google dividem a coluna quando se sobrepõem.
      const juntos = distribuirDia([...x.eventos, ...x.google], d);
      const col = h(
        "div",
        {
          class: `ag-col${d === dados.today ? " today" : ""}${dados.canEdit ? " ag-click" : ""}`,
          style: `height:${24 * HORA_PX}px`,
          onclick: dados.canEdit
            ? (e) => {
                if (e.target !== col) return;
                const min = Math.floor(((e.offsetY / HORA_PX) * 60) / 30) * 30;
                novo({ date: d, startTime: `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}` });
              }
            : null,
        },
        juntos.map((b) => {
          const g = !b.ev.sync; // eventos do Google não têm "sync"
          const altura = Math.max(((b.fim - b.ini) / 60) * HORA_PX, 20);
          return h(
            "button",
            {
              class: `ag-block ${g ? "ag-google" : "ag-ev"}${b.ev.private ? " ag-private" : ""}${!g && b.ev.sync.some((s) => s.state === "erro") ? " ag-warn" : ""}${altura < 34 ? " ag-short" : ""}`,
              type: "button",
              style: `top:${(b.ini / 60) * HORA_PX}px;height:${altura - 2}px;left:calc(${(b.col / b.cols) * 100}% + 2px);width:calc(${100 / b.cols}% - 4px)`,
              title: `${b.ev.title} · ${quando(b.ev)}${g ? " · Google Agenda" : ""}`,
              onclick: () => (g ? verGoogle(b.ev) : abrirEvento(b.ev)),
            },
            h("strong", {}, b.ev.title),
            h("span", {}, `${dataDe(b.ev.start) === d ? horaDe(b.ev.start) : "00:00"} – ${dataDe(b.ev.end) === d ? horaDe(b.ev.end) : "24:00"}`),
            !g && b.ev.company ? h("span", {}, b.ev.company) : null,
          );
        }),
        d === dados.today ? linhaAgora() : null,
      );
      return col;
    });
    const horas = h("div", { class: "ag-hours" }, Array.from({ length: 24 }, (_, i) => h("span", { style: `top:${i * HORA_PX}px` }, i ? `${String(i).padStart(2, "0")}:00` : "")));
    const grade = h("div", { class: "ag-scroll" }, h("div", { class: "ag-grid", style: `height:${24 * HORA_PX}px` }, horas, colunas));
    colocar(
      corpo,
      h(
        "div",
        { class: "ag-week" },
        h(
          "div",
          { class: "ag-week-head" },
          h("div"),
          dias.map((d, i) =>
            h(
              "div",
              { class: `ag-dayname${d === dados.today ? " today" : ""}${dados.holidays[d] ? " holiday" : ""}` },
              h("span", {}, SEMANA[i]),
              h("strong", {}, String(Number(d.slice(8)))),
            ),
          ),
        ),
        h("div", { class: "ag-week-top" }, h("div", { class: "ag-hours-label muted small" }, "dia todo"), topo),
        grade,
      ),
      legenda(),
    );
    // Começa mostrando a manhã (7h), ou o primeiro compromisso, se for antes.
    const primeiro = Math.min(7 * 60, ...colunas.flatMap((c) => [...c.querySelectorAll(".ag-block")].map((b) => parseFloat(b.style.top) / HORA_PX * 60)));
    requestAnimationFrame(() => (grade.scrollTop = (primeiro / 60) * HORA_PX - 8));
  }

  function linhaAgora() {
    const agora = new Date();
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(agora).map((x) => [x.type, x.value]));
    const min = Number(p.hour) * 60 + Number(p.minute);
    return h("div", { class: "ag-now", style: `top:${(min / 60) * HORA_PX}px`, "aria-hidden": "true" });
  }

  // Semana no celular: lista por dia.
  function desenharLista(f) {
    const { de } = periodo();
    const dias = Array.from({ length: 7 }, (_, i) => somarDias(de, i));
    colocar(
      corpo,
      h(
        "div",
        { class: "ag-list" },
        dias.map((d, i) => {
          const x = doDia(f, d);
          const itens = chipsDoDia(x, d);
          return h(
            "section",
            { class: `ag-list-day${d === dados.today ? " today" : ""}` },
            h(
              "div",
              { class: "ag-list-head" },
              h("strong", {}, `${SEMANA[i]}, ${formatarDataCurta(d).slice(0, 5)}`),
              dados.holidays[d] ? h("span", { class: "cal-holiday" }, dados.holidays[d]) : null,
              dados.canEdit ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": `Novo compromisso em ${formatarDataCurta(d)}`, onclick: () => novo({ date: d }) }, icon("plus")) : null,
            ),
            itens.length ? h("div", { class: "ag-list-items" }, itens) : h("p", { class: "muted small" }, "Nada marcado."),
          );
        }),
      ),
      legenda(),
    );
  }

  function legenda() {
    return h(
      "div",
      { class: "ag-legend muted small" },
      h("span", {}, h("i", { class: "ag-ev" }), "Compromisso"),
      dados.hasTasks && estado.tarefas ? h("span", {}, h("i", { class: "cal-hoje" }), "Tarefa", h("i", { class: "cal-atrasada" }), "atrasada", h("i", { class: "cal-feita" }), "concluída") : null,
      dados.google && estado.google ? h("span", {}, h("i", { class: "ag-google" }), "Seu Google Agenda") : null,
      dados.canEdit ? h("span", {}, estado.modo === "mes" && estreita() ? "Toque num dia para ver a semana." : estado.modo === "mes" ? "Clique num dia para marcar um compromisso." : estreita() ? "Toque em + para marcar um compromisso." : "Clique num horário vazio para marcar um compromisso.") : null,
    );
  }

  // ------------------------------------------------------------ ações ---
  async function novo(inicial) {
    const salvo = await editarEvento(null, dados, { ...inicial, company: estado.empresa && estado.empresa !== "geral" ? estado.empresa : null });
    if (salvo) await carregar();
  }
  async function abrirEvento(ev) {
    if (await verEvento(ev, dados)) await carregar();
  }

  await carregar();
  // Muda entre grade e lista ao girar o celular ou redimensionar.
  const mq = window.matchMedia("(max-width: 720px)");
  const aoMudar = () => {
    if (!area.isConnected) return mq.removeEventListener("change", aoMudar);
    if (dados && estado.modo === "semana") desenhar();
  };
  mq.addEventListener("change", aoMudar);
}
