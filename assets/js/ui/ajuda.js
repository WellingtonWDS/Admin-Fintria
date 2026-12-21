// Central de Soluções: artigos de ajuda por módulo (com busca) e trilha para iniciantes.
// #/ajuda            artigos (busca e grupos; os módulos liberados vêm primeiro, em destaque)
// #/ajuda/trilha     trilha para iniciantes, adaptada ao acesso da pessoa
// #/ajuda/<artigo>   artigos, com aquele já aberto
import { MODULE_ICONS, anexar, colocar, h, icon } from "../dom.js";
import { ARTIGOS, GRUPOS, buscar, grupoLiberado, trilhaDe } from "../shared/ajuda.js";

const ICONES = { inicio: "home", usuarios: "users", conta: "user", notificacoes: "bell", ...MODULE_ICONS };

// shortcut: progresso da trilha só neste navegador; levar ao banco se pedirem em vários aparelhos.
const chaveTrilha = (user) => `fintria.trilha.${user.id}`;
function lerFeitos(user) {
  try {
    return new Set(JSON.parse(localStorage.getItem(chaveTrilha(user)) || "[]"));
  } catch {
    return new Set();
  }
}
function guardarFeitos(user, feitos) {
  try {
    localStorage.setItem(chaveTrilha(user), JSON.stringify([...feitos]));
  } catch {}
}

export function renderAjuda(ctx, secao) {
  const { page, user } = ctx;
  const naTrilha = secao === "trilha";
  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Central de Soluções"), h("p", { class: "page-desc" }, "Tire dúvidas sobre as telas do sistema ou siga a trilha para começar."))),
    h(
      "nav",
      { class: "tabs", "aria-label": "Seções da Central" },
      h("a", { href: "#/ajuda", "aria-current": naTrilha ? null : "page" }, "Artigos"),
      h("a", { href: "#/ajuda/trilha", "aria-current": naTrilha ? "page" : null }, "Trilha para iniciantes"),
    ),
  );
  return naTrilha ? trilha(page, user) : artigos(page, user, secao);
}

function artigo(a, aberto) {
  return h(
    "details",
    { class: "ajuda-artigo", id: `ajuda-${a.id}`, open: aberto },
    h("summary", {}, h("strong", {}, a.titulo), h("span", { class: "muted small" }, a.caminho)),
    h(
      "div",
      { class: "ajuda-corpo" },
      h("p", {}, a.resumo),
      h("p", { class: "small" }, h("strong", {}, "Onde fica: "), a.caminho),
      h("ol", {}, a.passos.map((p) => h("li", {}, p))),
      a.duvidas.length ? [h("h4", {}, "Dúvidas comuns"), h("dl", {}, a.duvidas.map(([p, r]) => [h("dt", {}, p), h("dd", {}, r)]))] : null,
      h("a", { class: "btn btn-sm", href: a.rota }, "Abrir a tela", icon("seta")),
    ),
  );
}

function artigos(page, user, aberto) {
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar por palavra (ex.: senha, rotina, reajuste)", "aria-label": "Buscar na Central" });
  const lista = h("div", { class: "stack" });
  // Liberados primeiro, na ordem da Central; os demais continuam consultáveis.
  const grupos = [...GRUPOS.filter((g) => grupoLiberado(g, user)), ...GRUPOS.filter((g) => !grupoLiberado(g, user))];
  const desenhar = () => {
    const achados = buscar(busca.value);
    const blocos = grupos
      .map((g) => [g, achados.filter((a) => a.grupo === g.chave)])
      .filter(([, as]) => as.length)
      .map(([g, as]) =>
        h(
          "section",
          { class: `card ajuda-grupo${grupoLiberado(g, user) ? " liberado" : ""}` },
          h(
            "div",
            { class: "card-body" },
            h(
              "h2",
              { class: "ajuda-grupo-titulo" },
              icon(ICONES[g.chave] || "box"),
              g.nome,
              grupoLiberado(g, user) ? h("span", { class: "badge badge-brand" }, "Liberado para você") : h("span", { class: "badge badge-off" }, g.admin ? "Só administrador" : "Não liberado"),
            ),
            as.map((a) => artigo(a, a.id === aberto || (!!busca.value.trim() && achados.length <= 3))),
          ),
        ),
      );
    colocar(lista, blocos.length ? blocos : h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("search")), h("h2", {}, "Nada encontrado"), h("p", {}, "Tente outra palavra."))));
  };
  busca.addEventListener("input", desenhar);
  desenhar();
  anexar(page, busca, lista);
  if (aberto && ARTIGOS.some((a) => a.id === aberto)) document.getElementById(`ajuda-${aberto}`)?.scrollIntoView({ block: "start" });
}

function trilha(page, user) {
  const passos = trilhaDe(user);
  const feitos = lerFeitos(user);
  const progresso = h("p", { class: "muted" });
  const barra = h("div", { class: "ajuda-progresso", role: "progressbar", "aria-label": "Progresso da trilha", "aria-valuemin": "0", "aria-valuemax": String(passos.length) }, h("span"));
  const atualizar = () => {
    const n = passos.filter((p) => feitos.has(p.id)).length;
    progresso.textContent = n === passos.length ? "Trilha concluída. Você já conhece o essencial!" : `${n} de ${passos.length} passos feitos.`;
    barra.setAttribute("aria-valuenow", String(n));
    barra.firstChild.style.width = `${(100 * n) / passos.length}%`;
  };
  const itens = passos.map((p, i) => {
    const marca = h("input", { type: "checkbox", checked: feitos.has(p.id), "aria-label": `Marcar "${p.titulo}" como feito` });
    const li = h(
      "li",
      { class: `ajuda-passo${feitos.has(p.id) ? " feito" : ""}` },
      h("label", { class: "ajuda-marca" }, marca, h("span", { class: "ajuda-num" }, String(i + 1))),
      h("div", {}, h("strong", {}, p.titulo), h("p", { class: "muted small" }, p.texto)),
      h("div", { class: "row nowrap" }, h("a", { class: "btn btn-sm btn-primary", href: p.rota }, "Ir para a tela"), h("a", { class: "btn btn-sm", href: `#/ajuda/${p.artigo}` }, "Saiba mais")),
    );
    marca.addEventListener("change", () => {
      if (marca.checked) feitos.add(p.id);
      else feitos.delete(p.id);
      li.classList.toggle("feito", marca.checked);
      guardarFeitos(user, feitos);
      atualizar();
    });
    return li;
  });
  atualizar();
  anexar(
    page,
    h(
      "section",
      { class: "card" },
      h("div", { class: "card-body" }, h("h2", {}, "Seus primeiros passos"), h("p", {}, "Os passos seguem o que está liberado para você. Marque cada um ao terminar: o progresso fica guardado neste navegador."), barra, progresso, h("ol", { class: "ajuda-trilha" }, itens)),
    ),
  );
}
