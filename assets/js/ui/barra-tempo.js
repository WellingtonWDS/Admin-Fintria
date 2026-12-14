// Controle de tempo sempre à mão: barra fixa no topo de todas as telas (no celular, um botão
// na barra superior), seletor rápido de empresa/tarefa, atalho de teclado "T", pergunta
// "Quanto levou?" ao concluir uma tarefa sem cronômetro e o resumo de horas do dia.
import { api } from "../api.js";
import { colocar, h, icon, toast } from "../dom.js";
import { formatarDuracao } from "../shared/tempo.js";
import { acaoCronometro, assinar, cronometro, segundosAgora } from "./cronometro.js";

const CHAVE_RECENTES = "fintria.tempo.recentes";

// ------------------------------------------------------------------ resumo de horas ---
let resumo = null; // resposta de /api/time?view=overview
let resumoBase = 0; // segundosAgora() no momento da consulta
const ouvintesResumo = new Set();

export const resumoTempo = () => resumo;
export function assinarResumo(fn) {
  ouvintesResumo.add(fn);
  return () => ouvintesResumo.delete(fn);
}
export async function atualizarResumo() {
  try {
    resumo = await api("/api/time?view=overview");
    resumoBase = segundosAgora();
    for (const fn of ouvintesResumo) fn(resumo);
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) console.warn(e.message);
  }
  return resumo;
}
// Segundos de hoje da própria pessoa, somando o que o cronômetro contou desde a consulta.
export function meuHojeAgora() {
  const eu = resumo?.people.find((p) => p.me);
  if (!eu) return 0;
  const s = cronometro()?.session;
  return eu.today + (s && !s.pausedSince ? Math.max(0, segundosAgora() - resumoBase) : 0);
}
export const meuResumo = () => resumo?.people.find((p) => p.me) || null;

// --------------------------------------------------------- empresas e tarefas do dia ---
let lista = null;
let listaEm = 0;
async function empresasETarefas() {
  if (lista && Date.now() - listaEm < 5 * 60000) return lista;
  const d = await api("/api/tasks?view=day&user=mine");
  lista = {
    empresas: d.companies.map((c) => ({ id: c.id, nome: c.name })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    tarefas: d.items.filter((i) => i.situacao === "atrasada" || (i.data === d.date && i.situacao !== "feita")),
  };
  listaEm = Date.now();
  return lista;
}
export const esquecerTarefasDoDia = () => (lista = null);

function recentes() {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_RECENTES) || "[]").filter((x) => typeof x === "string");
  } catch {
    return [];
  }
}
function lembrar(id) {
  try {
    localStorage.setItem(CHAVE_RECENTES, JSON.stringify([id, ...recentes().filter((x) => x !== id)].slice(0, 5)));
  } catch {}
}

async function executar(op, extra = {}) {
  try {
    await acaoCronometro(op, extra);
    if (extra.company) lembrar(extra.company);
    if (op === "start" || op === "switch") toast(`Cronômetro em ${extra.nome || "andamento"}.`);
  } catch (e) {
    toast(e.message, "error");
  }
}
const iniciarEm = (alvo) => executar(cronometro()?.session ? "switch" : "start", alvo);

// ------------------------------------------------------------------ seletor rápido ---
let aberto = null;
function fecharSeletor() {
  aberto?.remove();
  aberto = null;
  document.removeEventListener("pointerdown", foraDoSeletor, true);
  document.removeEventListener("keydown", escSeletor, true);
}
function foraDoSeletor(e) {
  if (aberto && !aberto.contains(e.target) && !e.target.closest?.("[data-abre-seletor]")) fecharSeletor();
}
function escSeletor(e) {
  if (e.key === "Escape") fecharSeletor();
}

export async function abrirSeletor(ancora) {
  if (aberto) return fecharSeletor();
  const d = cronometro();
  if (!d?.canEdit) return toast("Você tem acesso só de leitura ao módulo Tarefas.", "error");
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar empresa…", "aria-label": "Buscar empresa" });
  const corpo = h("div", { class: "tempo-pop-body" }, h("p", { class: "muted small tempo-pop-msg" }, "Carregando…"));
  const s = d.session;
  const atual = s
    ? h(
        "div",
        { class: "tempo-pop-atual" },
        h("span", { class: `timer-dot${s.pausedSince ? " paused" : ""}` }),
        h("div", {}, h("strong", {}, s.companyName), h("span", {}, s.pausedSince ? "Pausado" : s.taskName || "Em andamento")),
        h(
          "div",
          { class: "row nowrap" },
          s.pausedSince
            ? h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => (fecharSeletor(), executar("resume")) }, icon("play"), "Retomar")
            : h("button", { class: "btn btn-sm", type: "button", onclick: () => (fecharSeletor(), executar("pause")) }, icon("pause"), "Pausar"),
          h("button", { class: "btn btn-sm", type: "button", onclick: () => (fecharSeletor(), executar("stop")) }, icon("stop"), "Parar"),
        ),
      )
    : null;
  const pop = h(
    "div",
    { class: "tempo-pop", role: "dialog", "aria-label": s ? "Trocar o cronômetro" : "Iniciar o cronômetro" },
    atual,
    h("div", { class: "tempo-pop-head" }, h("strong", {}, s ? "Trocar para" : "Iniciar em"), busca),
    corpo,
    h("p", { class: "tempo-pop-dica" }, "Atalho: tecla T"),
  );
  document.body.append(pop);
  aberto = pop;
  posicionar(pop, ancora);
  document.addEventListener("pointerdown", foraDoSeletor, true);
  document.addEventListener("keydown", escSeletor, true);
  // No celular, não abre o teclado sozinho.
  if (matchMedia("(pointer: fine)").matches) busca.focus();

  let dados;
  try {
    dados = await empresasETarefas();
  } catch (e) {
    colocar(corpo, h("p", { class: "muted small tempo-pop-msg" }, e.message));
    return;
  }
  const escolher = (alvo) => {
    fecharSeletor();
    iniciarEm(alvo);
  };
  const botaoEmpresa = (c) =>
    h(
      "button",
      { class: `tempo-op${s?.companyId === c.id && !s.routineId ? " atual" : ""}`, type: "button", onclick: () => escolher({ company: c.id, nome: c.nome }) },
      icon("building"),
      h("span", {}, c.nome),
    );
  const desenhar = () => {
    const termo = busca.value.trim().toLowerCase();
    const filtradas = dados.empresas.filter((c) => !termo || c.nome.toLowerCase().includes(termo));
    const ids = recentes();
    const rec = termo ? [] : ids.map((id) => dados.empresas.find((c) => c.id === id)).filter(Boolean);
    const tarefas = termo ? dados.tarefas.filter((t) => `${t.nome} ${t.empresa}`.toLowerCase().includes(termo)) : dados.tarefas;
    const grupos = [
      tarefas.length
        ? [
            h("p", { class: "tempo-pop-grupo" }, "Suas tarefas de hoje"),
            tarefas.slice(0, 5).map((t) =>
              h(
                "button",
                {
                  class: `tempo-op${s?.routineId === t.rotinaId && s?.dueKey === t.chave ? " atual" : ""}`,
                  type: "button",
                  onclick: () => escolher({ company: t.empresaId, routine: t.rotinaId, key: t.chave, nome: `${t.empresa} · ${t.nome}` }),
                },
                icon("check"),
                h("span", {}, t.nome, h("small", {}, t.empresa)),
              ),
            ),
          ]
        : null,
      rec.length ? [h("p", { class: "tempo-pop-grupo" }, "Recentes"), rec.map(botaoEmpresa)] : null,
      filtradas.length ? [h("p", { class: "tempo-pop-grupo" }, termo ? "Empresas" : "Todas as empresas"), filtradas.map(botaoEmpresa)] : null,
    ].filter(Boolean);
    colocar(
      corpo,
      ...(grupos.length ? grupos.flat(2) : [h("p", { class: "muted small tempo-pop-msg" }, dados.empresas.length ? "Nada encontrado." : "Você ainda não está na equipe de nenhuma empresa.")]),
    );
  };
  busca.addEventListener("input", desenhar);
  busca.addEventListener("keydown", (e) => {
    if (e.key === "Enter") corpo.querySelector(".tempo-op")?.click();
  });
  desenhar();
}

function posicionar(pop, ancora) {
  const r = ancora?.getBoundingClientRect();
  const largura = Math.min(360, innerWidth - 16);
  pop.style.width = `${largura}px`;
  pop.style.top = `${r ? r.bottom + 8 : 64}px`;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - largura - 8, r ? r.right - largura : innerWidth - largura - 16))}px`;
}

// Tecla T (fora de campos de texto) abre o seletor.
export function ligarAtalho() {
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "t" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const alvo = e.target;
    if (alvo.closest?.("input, textarea, select, [contenteditable], dialog")) return;
    const ancora = document.querySelector(".timebar:not([hidden]) [data-abre-seletor], .topbar [data-abre-seletor]");
    if (!ancora || !ancora.offsetParent) return;
    e.preventDefault();
    abrirSeletor(ancora);
  });
}

// --------------------------------------------------------------------- barra fixa ---
// compacto: versão do celular (um botão na barra superior).
export function barraTempo({ compacto = false } = {}) {
  const tempo = h("strong", { class: "num" });
  const meuDia = h("span", { class: "num" });
  const progresso = h("span", {});
  let ultimo = null; // chave da última sessão vista (null = ainda não carregou)

  if (compacto) {
    const botao = h("button", { class: "tempo-mini", type: "button", "data-abre-seletor": "" });
    botao.addEventListener("click", () => abrirSeletor(botao));
    const desenhar = (d, soTempo) => {
      const s = d?.session;
      if (soTempo && s) return (tempo.textContent = formatarDuracao(segundosAgora(), true));
      botao.hidden = !d?.canEdit && !s;
      botao.classList.toggle("on", !!s);
      botao.classList.toggle("paused", !!s?.pausedSince);
      botao.title = s ? `${s.companyName}${s.pausedSince ? " (pausado)" : ""}` : "Iniciar o cronômetro";
      botao.setAttribute("aria-label", s ? `Cronômetro: ${botao.title}` : "Iniciar o cronômetro");
      if (s) {
        tempo.textContent = formatarDuracao(segundosAgora(), true);
        colocar(botao, h("span", { class: `timer-dot${s.pausedSince ? " paused" : ""}` }), tempo);
      } else colocar(botao, icon("play"), h("span", {}, "Iniciar"));
    };
    assinar(desenhar);
    desenhar(cronometro());
    return botao;
  }

  const estado = h("div", { class: "timebar-state" });
  const acoes = h("div", { class: "timebar-actions" });
  const dia = h(
    "a",
    { class: "timebar-day", href: "#/m/tarefas/tempo", title: "Ver meus registros de tempo" },
    icon("clock"),
    h("span", {}, "Meu tempo hoje"),
    meuDia,
    h("span", { class: "timebar-progress" }, progresso),
  );
  const fechar = h("a", { class: "timebar-close", href: "#/m/tarefas/fechar", title: "Conferir e lançar o tempo que faltou" }, "Fechar o dia");
  const bar = h("div", { class: "timebar", hidden: true }, h("div", { class: "timebar-left" }, dia, fechar), h("div", { class: "timebar-right" }, estado, acoes));

  const desenharDia = () => {
    const eu = meuResumo();
    if (!eu) {
      dia.hidden = true;
      return;
    }
    dia.hidden = false;
    const seg = meuHojeAgora();
    const meta = eu.dailyHours ? eu.dailyHours * 3600 : 0;
    meuDia.textContent = meta ? `${formatarDuracao(seg)} de ${formatarDuracao(meta)}` : formatarDuracao(seg);
    progresso.style.width = meta ? `${Math.min(100, Math.round((seg / meta) * 100))}%` : "0";
    dia.querySelector(".timebar-progress").hidden = !meta;
  };
  const desenhar = (d, soTempo) => {
    const s = d?.session;
    if (soTempo) {
      if (s) tempo.textContent = formatarDuracao(segundosAgora(), true);
      return desenharDia();
    }
    bar.hidden = !d;
    fechar.hidden = !d?.canEdit;
    // Mudou de sessão (iniciou, trocou, pausou, parou): atualiza o resumo do dia.
    const chave = s ? `${s.id}|${s.pausedSince || ""}` : "";
    if (d && chave !== ultimo) {
      ultimo = chave;
      atualizarResumo();
    }
    const abre = (texto, classe = "") => {
      const b = h("button", { class: `btn btn-sm ${classe}`, type: "button", "data-abre-seletor": "", title: "Atalho: tecla T" }, texto === "Iniciar" ? icon("play") : icon("swap"), texto, icon("chevron"));
      b.addEventListener("click", () => abrirSeletor(b));
      return b;
    };
    if (s) {
      tempo.textContent = formatarDuracao(segundosAgora(), true);
      colocar(
        estado,
        h("span", { class: `timer-dot${s.pausedSince ? " paused" : ""}` }),
        h("a", { class: "timebar-company", href: `#/m/tarefas/empresa/${s.companyId}`, title: "Abrir a empresa" }, s.companyName, s.taskName ? h("small", {}, ` · ${s.taskName}`) : null),
        tempo,
        s.pausedSince ? h("span", { class: "badge badge-warn" }, "Pausado") : null,
      );
      colocar(
        acoes,
        ...(d.canEdit
          ? [
              s.pausedSince
                ? h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => executar("resume") }, icon("play"), "Retomar")
                : h("button", { class: "btn btn-sm", type: "button", onclick: () => executar("pause") }, icon("pause"), "Pausar"),
              abre("Trocar"),
              h("button", { class: "btn btn-sm", type: "button", title: "Parar e registrar o tempo", onclick: () => executar("stop") }, icon("stop"), "Parar"),
            ]
          : []),
      );
    } else {
      colocar(estado, h("span", { class: "timer-dot off" }), h("span", { class: "muted" }, "Cronômetro parado"));
      colocar(acoes, ...(d?.canEdit ? [abre("Iniciar", "btn-primary")] : []));
    }
    desenharDia();
  };
  assinar(desenhar);
  assinarResumo(desenharDia);
  desenhar(cronometro());
  return bar;
}

// ----------------------------------------------------------------- "Quanto levou?" ---
let pergunta = null;
// item: tarefa recém-concluída ({ empresaId, empresa, rotinaId, chave, nome }).
export function perguntarTempo(item) {
  const d = cronometro();
  if (!d?.canEdit || d.session) return; // com cronômetro ligado, o tempo já está sendo contado
  pergunta?.remove();
  let fechou = false;
  const fechar = () => {
    fechou = true;
    caixa.remove();
    if (pergunta === caixa) pergunta = null;
  };
  const lancar = async (minutos) => {
    if (fechou) return;
    fechar();
    try {
      await api("/api/time", { action: "quick", company: item.empresaId, routine: item.rotinaId, key: item.chave, minutes: minutos });
      toast(`${minutos < 60 ? `${minutos} min` : `${formatarDuracao(minutos * 60)} h`} registrado${minutos > 1 ? "s" : ""} em ${item.empresa}.`);
      atualizarResumo();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  const outro = h("input", { class: "input num", type: "number", min: 1, max: 480, placeholder: "min", "aria-label": "Outro tempo, em minutos" });
  outro.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && Number(outro.value) > 0) lancar(Math.round(Number(outro.value)));
  });
  const caixa = h(
    "div",
    { class: "ask-time", role: "dialog", "aria-label": "Quanto tempo levou?" },
    h("div", { class: "ask-time-head" }, h("strong", {}, "Quanto tempo levou?"), h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: fechar, "aria-label": "Pular" }, "Pular")),
    h("p", { class: "small muted" }, `${item.nome} · ${item.empresa}`),
    h(
      "div",
      { class: "ask-time-chips" },
      [5, 15, 30, 60].map((m) => h("button", { class: "btn btn-sm", type: "button", onclick: () => lancar(m) }, m === 60 ? "1 h" : `${m} min`)),
      outro,
      h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => Number(outro.value) > 0 && lancar(Math.round(Number(outro.value))) }, "Lançar"),
    ),
  );
  document.body.append(caixa);
  pergunta = caixa;
  // Some sozinho depois de 25 s sem resposta (a menos que a pessoa esteja digitando).
  setTimeout(() => {
    if (!fechou && document.activeElement !== outro) fechar();
  }, 25000);
}
