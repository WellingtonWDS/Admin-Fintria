// Estrutura da aplicação: carrega o usuário, monta o menu conforme os módulos liberados
// e troca as páginas pelo endereço (#/inicio, #/usuarios, #/saude, #/conta, #/ajuda, #/m/<módulo>).
import { api, irParaLogin } from "./api.js";
import { MODULE_ICONS, colocar, confirmarSaida, h, icon, initials, registrarPendencias, toast } from "./dom.js";
import { iniciarAvisos } from "./ui/avisos.js";
import { renderAjuda } from "./ui/ajuda.js";
import { renderConta } from "./ui/conta.js";
import { renderInicio } from "./ui/inicio.js";
import { iniciarSino, renderNotificacoes, sino } from "./ui/notificacoes.js";
import { barraTempo, ligarAtalho } from "./ui/barra-tempo.js";
import { iniciarCronometro } from "./ui/cronometro.js";
import { renderModulo } from "./ui/modulo.js";
import { alternarTema, aoMudarTema, temaEscuro } from "./ui/tema.js";
import { renderUsuarios } from "./ui/usuarios.js";
import { renderSaude } from "./ui/saude.js";

const state = { user: null, expiresAt: 0 };
// Só Minha conta: senha provisória ou verificação em duas etapas exigida e ainda não ativada.
const travado = (u) => u.mustChangePassword || !!u.mfa?.setupRequired;
const CHAVE_MENU = "fintria.menu-recolhido";
const lerMenuRecolhido = () => {
  try {
    return localStorage.getItem(CHAVE_MENU) === "1";
  } catch {
    return false;
  }
};
const root = document.getElementById("app");
let desligarTema;

function rotaAtual() {
  const [, pagina = "inicio", param, ...resto] = location.hash.replace(/^#/, "").split("/").map(decodeURIComponent);
  return { pagina, param, resto };
}

function link(href, iconName, label, extra) {
  return h("a", { href, title: label, dataset: { route: href } }, icon(iconName), h("span", {}, label), extra);
}

function layout() {
  const u = state.user;
  const bloqueado = travado(u);
  const nav = h(
    "nav",
    { class: "nav", "aria-label": "Menu principal" },
    bloqueado ? null : link("#/inicio", "home", "Início"),
    !bloqueado && u.modules.length ? h("div", { class: "nav-title" }, "Módulos") : null,
    bloqueado
      ? null
      : u.modules.map((m) =>
          link(`#/m/${m.key}`, MODULE_ICONS[m.key] || "box", m.name, m.available ? null : h("span", { class: "badge" }, "em breve")),
        ),
    !bloqueado && u.isAdmin ? [h("div", { class: "nav-title" }, "Administração"), link("#/usuarios", "users", "Usuários"), link("#/saude", "monitor", "Saúde do sistema")] : null,
  );
  const sair = h("button", { class: "btn btn-sm", type: "button", title: "Sair", onclick: sair_ }, icon("logout"), h("span", {}, "Sair"));
  const tema = h("button", { class: "btn btn-sm theme-toggle", type: "button", onclick: alternarTema });
  const rotularTema = () => {
    const escuro = temaEscuro();
    colocar(tema, icon(escuro ? "sun" : "moon"));
    tema.title = escuro ? "Usar o modo claro" : "Usar o modo escuro";
    tema.setAttribute("aria-label", tema.title);
  };
  rotularTema();
  desligarTema?.();
  desligarTema = aoMudarTema(rotularTema);
  const app = h("div", { class: "app" });
  const recolher = h("button", { class: "sidebar-toggle", type: "button", onclick: () => menuRecolhido(!app.classList.contains("sidebar-mini")) }, icon("recolher"));
  const menuRecolhido = (sim, guardar = true) => {
    app.classList.toggle("sidebar-mini", sim);
    recolher.title = sim ? "Expandir o menu" : "Recolher o menu";
    recolher.setAttribute("aria-label", recolher.title);
    recolher.setAttribute("aria-expanded", String(!sim));
    if (guardar)
      try {
        localStorage.setItem(CHAVE_MENU, sim ? "1" : "0");
      } catch {}
  };
  menuRecolhido(lerMenuRecolhido(), false);
  const sidebar = h(
    "aside",
    { class: "sidebar" },
    h(
      "div",
      { class: "sidebar-head" },
      h(
        "a",
        { class: "sidebar-logo", href: "#/inicio", title: "Início" },
        h("img", { src: "/assets/img/fintria-logo-branco.svg", alt: "Fintria" }),
        h("small", {}, "Sistema administrativo"),
      ),
      h("img", { class: "sidebar-mark", src: "/assets/img/logo-mark.svg", alt: "Fintria" }),
      recolher,
    ),
    nav,
    h(
      "div",
      { class: "sidebar-foot" },
      bloqueado ? null : h("nav", { class: "nav", "aria-label": "Ajuda" }, link("#/ajuda", "ajuda", "Central de Soluções")),
      h(
        "div",
        { class: "me-linha" },
        h("a", { href: "#/conta", class: "me", style: "text-decoration:none", title: "Minha conta" }, h("span", { class: "avatar" }, initials(u.name)), h("div", {}, h("strong", {}, u.name), h("span", {}, u.email))),
        bloqueado ? null : sino(),
      ),
      h("div", { class: "row nowrap" }, sair, tema),
    ),
  );
  const topbar = h(
    "header",
    { class: "topbar" },
    h("button", { class: "btn btn-ghost btn-sm", type: "button", "aria-label": "Abrir menu", onclick: () => app.classList.toggle("menu-open") }, icon("menu")),
    h("a", { href: "#/inicio", "aria-label": "Início" }, h("img", { class: "topbar-logo logo-claro", src: "/assets/img/fintria-logo.svg", alt: "Fintria" }), h("img", { class: "topbar-logo logo-escuro", src: "/assets/img/fintria-logo-branco.svg", alt: "Fintria" })),
    bloqueado ? null : barraTempo({ compacto: true }),
    bloqueado ? null : sino("sino-topo"),
  );
  const main = h("main", { class: "main" }, topbar, bloqueado ? null : barraTempo(), h("div", { class: "page", id: "page" }));
  app.append(sidebar, main);
  root.replaceChildren(app);
  sidebar.addEventListener("click", (e) => {
    if (e.target.closest("a")) app.classList.remove("menu-open");
  });
}

async function sair_() {
  try {
    await api("/api/auth", { action: "logout" });
  } catch {}
  location.replace("/login.html");
}

async function render() {
  const page = document.getElementById("page");
  if (!page) return;
  let { pagina, param, resto } = rotaAtual();
  const u = state.user;
  if (travado(u)) pagina = "conta";
  const atual = `#/${pagina}${param ? "/" + param : ""}`;
  for (const a of document.querySelectorAll(".nav a"))
    if (a.dataset.route === atual || (pagina === "ajuda" && a.dataset.route === "#/ajuda")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  const ctx = { user: u, refreshUser, page, rota: resto };
  registrarPendencias(null);
  page.replaceChildren();
  window.scrollTo(0, 0);
  await desenharPagina(ctx, pagina, param, u);
  mostrarAbaAtiva(page);
}

function desenharPagina(ctx, pagina, param, u) {
  if (pagina === "usuarios" && u.isAdmin) return renderUsuarios(ctx);
  if (pagina === "saude" && u.isAdmin) return renderSaude(ctx);
  if (pagina === "conta") return renderConta(ctx);
  if (pagina === "notificacoes") return renderNotificacoes(ctx);
  if (pagina === "ajuda") return renderAjuda(ctx, param);
  if (pagina === "m") {
    const modulo = u.modules.find((m) => m.key === param);
    if (modulo) return renderModulo(ctx, modulo);
  }
  if (location.hash && location.hash !== "#/inicio") history.replaceState(null, "", "#/inicio");
  return renderInicio(ctx);
}

// No celular as abas rolam para o lado: centraliza a aba atual para a pessoa ver onde está.
function mostrarAbaAtiva(page) {
  for (const el of page.querySelectorAll(".tabs [aria-current=page], .subnav [aria-current=page]")) {
    const barra = el.parentElement;
    if (barra.scrollWidth <= barra.clientWidth) continue;
    const a = el.getBoundingClientRect(), b = barra.getBoundingClientRect();
    barra.scrollLeft += a.left - b.left - (barra.clientWidth - a.width) / 2;
  }
}

async function refreshUser() {
  const data = await api("/api/auth");
  state.user = data.user;
  state.expiresAt = data.expiresAt;
  document.title = "Fintria Admin";
  layout();
  if (!travado(state.user)) {
    iniciarSino(state.user.isAdmin);
    if (iniciarCronometro(state.user)) ligarAtalho();
  }
  await render();
}

async function iniciar() {
  try {
    await refreshUser();
  } catch (e) {
    if (e.status !== 401)
      root.replaceChildren(h("div", { class: "loading" }, h("div", { class: "empty" }, h("h2", {}, "Não foi possível carregar"), h("p", {}, e.message), h("button", { class: "btn", onclick: () => location.reload() }, "Tentar de novo"))));
    return;
  }
  let hashAnterior = location.hash;
  window.addEventListener("hashchange", () => {
    // Alterações não salvas: confirma antes de trocar de página.
    if (!confirmarSaida()) {
      history.replaceState(null, "", hashAnterior);
      return;
    }
    hashAnterior = location.hash;
    render().catch((e) => toast(e.message, "error"));
  });
  // Ao vencer as 12 h da sessão, volta para o login.
  setInterval(() => {
    if (state.expiresAt && Date.now() >= state.expiresAt) irParaLogin();
  }, 30000);
}

iniciarAvisos();
iniciar();
