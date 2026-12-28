// Central de Soluções: artigos de ajuda por módulo (com busca) e trilha para iniciantes.
// #/ajuda            artigos (busca e grupos; os módulos liberados vêm primeiro, em destaque)
// #/ajuda/trilha     trilha para iniciantes, adaptada ao acesso da pessoa
// #/ajuda/base-conhecimento  busca na Base de Conhecimento da Fintria (Notion)
// #/ajuda/quiz      quiz da trilha (perguntas sorteadas por tema, 80% para passar), antes do certificado
// #/ajuda/certificado  certificado de conclusão do onboarding (trilha toda feita), para imprimir ou salvar em PDF
// #/ajuda/<artigo>   artigos, com aquele já aberto
import { api } from "../api.js";
import { MODULE_ICONS, anexar, colocar, h, icon, toast } from "../dom.js";
import { FUSO } from "../shared/agenda.js";
import { ARTIGOS, GRUPOS, buscar, certificadoDe, grupoLiberado, trilhaDe } from "../shared/ajuda.js";
import { buscaBase } from "./base-conhecimento.js";
import { imprimir } from "./documentos.js";
import { NOTA_MINIMA, corrigir, montarQuiz } from "../shared/quiz.js";

const ICONES = { central: "ajuda", inicio: "home", usuarios: "users", saude: "monitor", conta: "user", notificacoes: "bell", ...MODULE_ICONS };

export function renderAjuda(ctx, secao) {
  const { page, user } = ctx;
  if (secao === "certificado") return certificado(page, user);
  if (secao === "quiz") return quiz(page, user);
  const naTrilha = secao === "trilha";
  const naBase = secao === "base-conhecimento";
  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Central de Soluções"), h("p", { class: "page-desc" }, "Tire dúvidas sobre as telas do sistema ou siga a trilha para começar."))),
    h(
      "nav",
      { class: "tabs", "aria-label": "Seções da Central" },
      h("a", { href: "#/ajuda", "aria-current": naTrilha || naBase ? null : "page" }, "Artigos"),
      h("a", { href: "#/ajuda/trilha", "aria-current": naTrilha ? "page" : null }, "Trilha para iniciantes"),
      h("a", { href: "#/ajuda/base-conhecimento", "aria-current": naBase ? "page" : null }, "Base de Conhecimento"),
    ),
  );
  if (naBase) return void page.append(buscaBase());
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
        // Grupos fechados para a página não ficar longa; abertos na busca ou com o artigo pedido.
        h(
          "details",
          { class: `card ajuda-grupo${grupoLiberado(g, user) ? " liberado" : ""}`, open: !!busca.value.trim() || as.some((a) => a.id === aberto) },
          h(
            "summary",
            { class: "ajuda-grupo-titulo" },
            icon(ICONES[g.chave] || "box"),
            h("strong", {}, g.nome),
            h("span", { class: "muted small" }, `${as.length} ${as.length === 1 ? "artigo" : "artigos"}`),
            grupoLiberado(g, user) ? h("span", { class: "badge badge-brand" }, "Liberado para você") : h("span", { class: "badge badge-off" }, g.admin ? "Só administrador" : "Não liberado"),
            icon("chevron"),
          ),
          h("div", { class: "card-body ajuda-grupo-corpo" }, as.map((a) => artigo(a, a.id === aberto || (!!busca.value.trim() && achados.length <= 3)))),
        ),
      );
    colocar(lista, blocos.length ? blocos : h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("search")), h("h2", {}, "Nada encontrado"), h("p", {}, "Tente outra palavra."))));
  };
  busca.addEventListener("input", desenhar);
  desenhar();
  anexar(page, busca, lista);
  if (aberto && ARTIGOS.some((a) => a.id === aberto)) document.getElementById(`ajuda-${aberto}`)?.scrollIntoView({ block: "start" });
}

async function trilha(page, user) {
  const passos = trilhaDe(user);
  // Progresso guardado na conta da pessoa (migração 045), igual em qualquer aparelho.
  const feitos = new Set((await api("/api/account?view=help")).steps);
  const progresso = h("p", { class: "muted" });
  const barra = h("div", { class: "ajuda-progresso", role: "progressbar", "aria-label": "Progresso da trilha", "aria-valuemin": "0", "aria-valuemax": String(passos.length) }, h("span"));
  const verCertificado = h("a", { class: "btn btn-primary", href: feitos.has("quiz") ? "#/ajuda/certificado" : "#/ajuda/quiz", hidden: true, style: "justify-self:start" }, icon("check"), feitos.has("quiz") ? "Ver o certificado de conclusão" : "Fazer o quiz e receber o certificado");
  const atualizar = () => {
    const n = passos.filter((p) => feitos.has(p.id)).length;
    progresso.textContent = n === passos.length ? (feitos.has("quiz") ? "Trilha concluída. Você já conhece o essencial!" : "Trilha concluída! Agora responda o quiz para receber o certificado.") : `${n} de ${passos.length} passos feitos.`;
    verCertificado.hidden = n !== passos.length;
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
    marca.addEventListener("change", async () => {
      marca.disabled = true;
      try {
        const { steps } = await api("/api/account", { action: "helpStep", step: p.id, done: marca.checked });
        feitos.clear();
        for (const s of steps) feitos.add(s);
      } catch (e) {
        toast(e.message, "error");
      }
      marca.checked = feitos.has(p.id);
      marca.disabled = false;
      li.classList.toggle("feito", marca.checked);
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
      h("div", { class: "card-body" }, h("h2", {}, "Seus primeiros passos"), h("p", {}, "Os passos seguem o que está liberado para você. Marque cada um ao terminar: o progresso fica guardado na sua conta."), barra, progresso, verCertificado, h("ol", { class: "ajuda-trilha" }, itens)),
    ),
  );
}

async function certificado(page, user) {
  const { completo, quiz: aprovado, topicos } = certificadoDe(user, new Set((await api("/api/account?view=help")).steps));
  const voltar = h("a", { class: "btn", href: "#/ajuda/trilha" }, "Voltar à trilha");
  if (!completo)
    return void anexar(
      page,
      h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Certificado ainda não liberado"), h("p", {}, "Conclua todos os passos da trilha para iniciantes para receber o certificado."), voltar)),
    );
  if (!aprovado)
    return void anexar(
      page,
      h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Falta o quiz"), h("p", {}, "Responda o quiz da trilha e acerte pelo menos 80% para receber o certificado."), h("a", { class: "btn btn-primary", href: "#/ajuda/quiz" }, "Fazer o quiz"))),
    );
  const hoje = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: FUSO }).format(new Date());
  anexar(
    page,
    h("div", { class: "row no-print" }, voltar, h("button", { class: "btn btn-primary", type: "button", onclick: () => imprimir(`Certificado de onboarding - ${user.name}`) }, icon("download"), "Imprimir / PDF")),
    h(
      "article",
      { class: "certificado" },
      ["tl", "tr", "bl", "br"].map((c) => h("span", { class: `cert-canto cert-canto-${c}`, "aria-hidden": "true" })),
      h("span", { class: "cert-marca", "aria-hidden": "true" }),
      h("img", { class: "cert-logo", src: "/assets/img/fintria-logo-branco.svg", alt: "Fintria" }),
      h("p", { class: "cert-tipo" }, "Certificado de conclusão"),
      h("h1", { class: "cert-titulo" }, "Onboarding no Fintria Admin"),
      h("span", { class: "cert-divisor", "aria-hidden": "true" }),
      h("p", { class: "cert-texto" }, "Certificamos que"),
      h("p", { class: "cert-nome" }, user.name),
      h("p", { class: "cert-texto" }, "concluiu a trilha para iniciantes do sistema administrativo da Fintria, passando pelos seguintes tópicos:"),
      h("ul", { class: "cert-topicos" }, topicos.map((t) => h("li", {}, icon("check"), h("span", {}, t)))),
      h(
        "footer",
        { class: "cert-rodape" },
        h("div", { class: "cert-assina" }, h("strong", {}, hoje), h("span", {}, "Data de emissão")),
        h("div", { class: "cert-selo", "aria-hidden": "true" }, icon("check"), h("span", {}, "Onboarding"), h("span", {}, "concluído")),
        h("div", { class: "cert-assina" }, h("strong", {}, "Fintria - Finanças Inteligentes Ltda"), h("span", {}, "Sistema administrativo")),
      ),
    ),
  );
}

// shortcut: a correção é feita no navegador (o gabarito vai junto com a página). Serve para um onboarding
// interno; se o certificado passar a valer como avaliação formal, corrigir no servidor.
async function quiz(page, user) {
  const feitos = new Set((await api("/api/account?view=help")).steps);
  const { completo } = certificadoDe(user, feitos);
  if (!completo)
    return void anexar(
      page,
      h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Quiz ainda não liberado"), h("p", {}, "Conclua todos os passos da trilha para iniciantes para fazer o quiz."), h("a", { class: "btn", href: "#/ajuda/trilha" }, "Voltar à trilha"))),
    );
  const perguntas = montarQuiz(user);
  const area = h("div", {});
  const lista = perguntas.map((q, i) =>
    h(
      "fieldset",
      { class: "quiz-pergunta" },
      h("legend", {}, h("span", { class: "ajuda-num" }, String(i + 1)), q.pergunta),
      h("p", { class: "muted small" }, `Tema: ${q.titulo}`),
      q.alternativas.map((alt) => h("label", { class: "quiz-alt" }, h("input", { type: "radio", name: `q${i}`, value: alt, required: true }), h("span", {}, alt))),
      h("p", { class: "quiz-retorno", hidden: true }),
    ),
  );
  const form = h(
    "form",
    { class: "quiz" },
    lista,
    h("div", { class: "row" }, h("button", { class: "btn btn-primary", type: "submit" }, "Corrigir")),
  );
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const dados = new FormData(form);
    const respostas = perguntas.map((_, i) => dados.get(`q${i}`));
    const r = corrigir(perguntas, respostas);
    perguntas.forEach((q, i) => {
      const certo = respostas[i] === q.certa;
      const fs = lista[i];
      fs.classList.toggle("certo", certo);
      fs.classList.toggle("errado", !certo);
      fs.disabled = true;
      const ret = fs.querySelector(".quiz-retorno");
      ret.hidden = false;
      colocar(ret, certo ? "Certo!" : [`Resposta certa: ${q.certa} `, h("a", { href: `#/ajuda/${q.artigo}` }, "Saiba mais")]);
    });
    form.querySelector("button[type=submit]").remove();
    const pct = Math.round((100 * r.acertos) / r.total);
    let fim;
    if (r.aprovado) {
      try {
        await api("/api/account", { action: "helpStep", step: "quiz", done: true });
        fim = h("div", { class: "alert alert-ok" }, h("strong", {}, `Parabéns! Você acertou ${r.acertos} de ${r.total} (${pct}%).`), " ", h("a", { class: "btn btn-primary", href: "#/ajuda/certificado" }, icon("check"), "Ver o certificado"));
      } catch (e) {
        toast(e.message, "error");
        fim = h("div", { class: "alert alert-warn" }, `Você passou (${pct}%), mas não foi possível guardar o resultado. Tente de novo.`);
      }
    } else {
      const novo = h("button", { class: "btn btn-primary", type: "button" }, "Tentar de novo com outras perguntas");
      novo.addEventListener("click", () => {
        page.replaceChildren();
        renderAjuda({ page, user }, "quiz");
      });
      fim = h("div", { class: "alert alert-warn" }, h("strong", {}, `Você acertou ${r.acertos} de ${r.total} (${pct}%). Para passar, são ${Math.round(NOTA_MINIMA * 100)}%.`), " Revise os temas que errou. ", novo);
    }
    colocar(area, fim);
    area.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  anexar(
    page,
    h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "card-body" },
        h("h2", {}, "Quiz da trilha"),
        h("p", {}, `São ${perguntas.length} perguntas, uma de cada tema da sua trilha. Para receber o certificado, acerte pelo menos ${Math.round(NOTA_MINIMA * 100)}%. A cada tentativa, as perguntas mudam.`),
        form,
        area,
      ),
    ),
  );
}
