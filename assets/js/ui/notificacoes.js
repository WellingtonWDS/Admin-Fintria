// Sino de notificações (barra lateral e topo no celular) e a tela #/notificacoes.
// Mostra os avisos do sistema para a pessoa; dá para marcar como lida, nunca excluir.
import { api } from "../api.js";
import { anexar, colocar, h, icon, toast } from "../dom.js";
import { rotaDoAviso, textoDoAviso } from "../shared/notificacoes.js";

let naoLidas = 0;
let timer;
let admin = false; // administrador: a conferência do sino também abre os alertas do sistema

function pintar(sinos = document.querySelectorAll(".sino")) {
  for (const s of sinos) {
    const conta = s.querySelector(".sino-conta");
    conta.textContent = naoLidas > 99 ? "99+" : String(naoLidas);
    conta.hidden = naoLidas === 0;
    s.title = naoLidas ? `Notificações: ${naoLidas} não lida${naoLidas > 1 ? "s" : ""}` : "Notificações";
    s.setAttribute("aria-label", s.title);
  }
}

function definir(n) {
  naoLidas = Number(n) || 0;
  pintar();
}

export async function atualizarSino() {
  try {
    definir((await api(`/api/account?view=unread${admin ? "&alerts=1" : ""}`)).unread);
  } catch {}
}

export function sino(extra = "") {
  const s = h("a", { href: "#/notificacoes", class: `sino ${extra}`.trim(), dataset: { route: "#/notificacoes" } }, icon("bell"), h("span", { class: "sino-conta", hidden: true }));
  pintar([s]);
  return s;
}

// Confere o contador a cada minuto e quando a pessoa volta para a aba.
export function iniciarSino(eAdmin = false) {
  admin = !!eAdmin;
  if (timer) return;
  atualizarSino();
  timer = setInterval(() => document.visibilityState === "visible" && atualizarSino(), 60000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && atualizarSino());
}

const quando = (iso) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export async function renderNotificacoes({ page }) {
  let soNaoLidas = false;
  let ultimo = null;
  const lista = h("div", { class: "notif-lista" });
  const mais = h("button", { class: "btn", type: "button", hidden: true, onclick: () => carregar(false) }, "Carregar mais");
  const todas = h("button", { class: "btn btn-sm", type: "button", onclick: lerTodas }, icon("check"), h("span", {}, "Marcar todas como lidas"));
  const filtro = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Mostrar" },
    ...[["Todas", false], ["Não lidas", true]].map(([rot, v]) =>
      h("label", {}, h("input", { type: "radio", name: "notif-filtro", checked: v === soNaoLidas, onchange: () => ((soNaoLidas = v), carregar(true)) }), h("span", {}, rot)),
    ),
  );

  async function marcar(ids) {
    const r = await api("/api/account", { action: "notificationsRead", ids });
    definir(r.unread);
    todas.disabled = !r.unread;
  }

  async function lerTodas() {
    todas.disabled = true;
    try {
      await marcar(null);
      await carregar(true);
    } catch (e) {
      toast(e.message, "error");
      todas.disabled = false;
    }
  }

  function item(n) {
    const { titulo, texto } = textoDoAviso(n.type, n.data);
    const lida = !!n.readAt;
    const el = h("article", { class: `notif${lida ? "" : " notif-nova"}` });
    const botaoLida = h("button", { class: "btn btn-sm", type: "button" }, "Marcar como lida");
    botaoLida.onclick = async () => {
      botaoLida.disabled = true;
      try {
        await marcar([n.id]);
        n.readAt = new Date().toISOString();
        el.replaceWith(soNaoLidas ? h("span", { hidden: true }) : item(n));
      } catch (e) {
        toast(e.message, "error");
        botaoLida.disabled = false;
      }
    };
    // Abrir também marca como lida.
    const abrir = h("a", { class: "btn btn-sm", href: rotaDoAviso(n.type, n.data), onclick: () => !lida && marcar([n.id]).catch(() => {}) }, "Abrir");
    return anexar(
      el,
      h("span", { class: "notif-ponto", "aria-hidden": "true" }),
      h("div", { class: "notif-corpo" }, h("strong", {}, titulo), texto ? h("p", {}, texto) : null, h("small", { class: "muted" }, `${quando(n.createdAt)}${lida ? "" : " · não lida"}`)),
      h("div", { class: "row nowrap" }, lida ? null : botaoLida, abrir),
    );
  }

  async function carregar(doZero) {
    if (doZero) ultimo = null;
    mais.disabled = true;
    try {
      const q = new URLSearchParams({ view: "notifications" });
      if (ultimo) q.set("before", String(ultimo));
      if (soNaoLidas) q.set("unread", "1");
      const r = await api(`/api/account?${q}`);
      definir(r.unread);
      todas.disabled = !r.unread;
      if (doZero) lista.replaceChildren();
      for (const n of r.items) lista.append(item(n));
      if (r.items.length) ultimo = r.items.at(-1).id;
      if (!lista.children.length)
        colocar(lista, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("bell")), h("h2", {}, soNaoLidas ? "Nada pendente" : "Nenhuma notificação"), h("p", {}, "Os avisos do sistema para você aparecem aqui.")));
      mais.hidden = !r.more;
    } catch (e) {
      toast(e.message, "error");
    } finally {
      mais.disabled = false;
    }
  }

  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Notificações"), h("p", {}, "Avisos do sistema para você. Abra para ver o detalhe ou marque como lida.")), h("div", { class: "row" }, filtro, todas)),
    h("div", { class: "card" }, lista),
    h("div", { class: "row", style: "justify-content:center;margin-top:12px" }, mais),
  );
  await carregar(true);
}
