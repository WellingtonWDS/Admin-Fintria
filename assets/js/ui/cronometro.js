// Cronômetro: estado compartilhado entre o indicador do menu e o ambiente da empresa.
// Os horários são do servidor; aqui só se conta o tempo na tela entre uma consulta e outra.
import { api } from "../api.js";
import { h, icon, toast } from "../dom.js";
import { formatarDuracao } from "../shared/tempo.js";

let atual = null; // { session, settings, canEdit, canManage, toReview }
let base = 0; // segundos trabalhados na última consulta
let baseEm = 0; // Date.now() da última consulta
const ouvintes = new Set();
let ativo = false;

export const cronometro = () => atual;
export function segundosAgora() {
  const s = atual?.session;
  if (!s) return 0;
  return s.pausedSince ? base : base + Math.floor((Date.now() - baseEm) / 1000);
}
export function assinar(fn) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}
function publicar(dados) {
  atual = { ...(atual || {}), ...dados };
  base = atual.session?.seconds || 0;
  baseEm = Date.now();
  for (const fn of ouvintes) fn(atual);
}

export async function atualizarCronometro(ping = false) {
  try {
    publicar(await api(`/api/time?view=current${ping ? "&ping=1" : ""}`));
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) console.warn(e.message);
  }
  return atual;
}

// op: start | switch | pause | resume | stop
export async function acaoCronometro(op, extra = {}) {
  const r = await api("/api/time", { action: "timer", op, ...extra });
  publicar({ session: r.session });
  if (r.finished) toast(`Tempo registrado: ${formatarDuracao(r.finished.seconds)} em ${r.finished.companyName}.`);
  return r;
}

// Liga o acompanhamento (uma vez): consulta ao abrir, sinal a cada minuto e ao voltar para a aba.
export function iniciarCronometro(user) {
  const mod = user.modules.find((m) => m.key === "tarefas");
  if (!mod?.available || ativo) return false;
  ativo = true;
  atualizarCronometro(true);
  setInterval(() => {
    if (atual?.session && document.visibilityState === "visible") atualizarCronometro(true);
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") atualizarCronometro(true);
  });
  setInterval(() => {
    if (atual?.session && !atual.session.pausedSince) for (const fn of ouvintes) fn(atual, true);
  }, 1000);
  return true;
}

// Indicador do menu lateral / barra do topo: aparece só com sessão aberta.
export function indicadorCronometro(compacto = false) {
  const tempo = h("strong", { class: "num" });
  const nome = h("span", { class: "timer-company" });
  const el = h("a", { class: `timer-chip${compacto ? " compact" : ""}`, hidden: true }, h("span", { class: "timer-dot" }), compacto ? null : nome, tempo);
  const desenhar = (d) => {
    const s = d?.session;
    el.hidden = !s;
    if (!s) return;
    el.href = `#/m/tarefas/empresa/${s.companyId}`;
    el.title = `${s.pausedSince ? "Pausado" : "Cronômetro"}: ${s.companyName}${s.taskName ? ` · ${s.taskName}` : ""}`;
    el.classList.toggle("paused", !!s.pausedSince);
    nome.textContent = s.companyName;
    tempo.textContent = formatarDuracao(segundosAgora(), true);
  };
  assinar(desenhar);
  desenhar(atual);
  return el;
}

// Cartão do cronômetro no ambiente da empresa.
export function cartaoCronometro({ empresa, tarefasDoDia = [], aoMudar }) {
  const caixa = h("div", { class: "card timer-card" });
  let tarefa = "";
  const executar = async (op, extra) => {
    try {
      await acaoCronometro(op, extra);
      await aoMudar?.();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  const alvo = () => {
    const t = (typeof tarefasDoDia === "function" ? tarefasDoDia() : tarefasDoDia).find((i) => `${i.rotinaId}|${i.chave}` === tarefa);
    return { company: empresa.id, ...(t ? { routine: t.rotinaId, key: t.chave } : {}) };
  };
  const botao = (texto, op, classe = "", extra) => h("button", { class: `btn ${classe}`, type: "button", onclick: () => executar(op, extra?.()) }, texto);

  function desenhar(d, soTempo = false) {
    const s = d?.session;
    const aqui = s && s.companyId === empresa.id;
    if (soTempo && aqui) {
      const t = caixa.querySelector(".timer-time");
      if (t) t.textContent = formatarDuracao(segundosAgora(), true);
      return;
    }
    if (soTempo) return;
    const podeEditar = d?.canEdit;
    const lista = typeof tarefasDoDia === "function" ? tarefasDoDia() : tarefasDoDia;
    const porTarefa = d?.settings?.perTask && lista.length;
    const seletor = porTarefa
      ? (() => {
          const sel = h(
            "select",
            { class: "input", "aria-label": "Tarefa (opcional)" },
            h("option", { value: "" }, "Sem tarefa específica"),
            lista.filter((i) => i.situacao !== "feita").map((i) => h("option", { value: `${i.rotinaId}|${i.chave}` }, i.nome)),
          );
          sel.value = tarefa;
          sel.addEventListener("change", () => {
            tarefa = sel.value;
            if (aqui) executar("switch", alvo());
          });
          return sel;
        })()
      : null;
    let estado, acoes;
    if (aqui) {
      estado = h(
        "div",
        { class: "timer-state" },
        h("span", { class: `timer-dot${s.pausedSince ? " paused" : ""}` }),
        h("strong", { class: "timer-time num" }, formatarDuracao(segundosAgora(), true)),
        h("span", { class: "muted small" }, s.pausedSince ? "Pausado" : s.taskName ? `Em: ${s.taskName}` : "Trabalhando nesta empresa"),
      );
      acoes = [s.pausedSince ? botao("Retomar", "resume", "btn-primary") : botao("Pausar", "pause"), botao("Finalizar", "stop")];
    } else if (s) {
      estado = h("div", { class: "timer-state" }, h("span", { class: "muted" }, `Seu cronômetro está em ${s.companyName}.`));
      acoes = [botao("Trocar para esta empresa", "switch", "btn-primary", alvo)];
    } else {
      estado = h("div", { class: "timer-state" }, h("span", { class: "timer-dot off" }), h("span", { class: "muted" }, "Cronômetro parado."));
      acoes = [botao("Iniciar", "start", "btn-primary", alvo)];
    }
    caixa.replaceChildren(icon("clock"), estado, h("div", { class: "row" }, podeEditar ? [seletor, acoes] : h("span", { class: "muted small" }, "Somente leitura")));
  }
  const sair = assinar(desenhar);
  desenhar(atual);
  // Ao sair da tela, para de ouvir.
  const obs = new MutationObserver(() => {
    if (!caixa.isConnected) {
      sair();
      obs.disconnect();
    }
  });
  queueMicrotask(() => caixa.parentNode && obs.observe(document.getElementById("page") || document.body, { childList: true }));
  return caixa;
}

// Ao entrar no ambiente da empresa: inicia sozinho se configurado e não houver sessão aberta.
export async function iniciarAoEntrar(empresaId) {
  const d = atual || (await atualizarCronometro());
  if (!d?.canEdit || !d.settings?.startOnEnter || d.session) return;
  try {
    await acaoCronometro("start", { company: empresaId });
    toast("Cronômetro iniciado nesta empresa.");
  } catch {}
}
