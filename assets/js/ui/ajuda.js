// Central de Soluções: artigos de ajuda por módulo (com busca) e trilha para iniciantes.
// #/ajuda            artigos (busca e grupos; os módulos liberados vêm primeiro, em destaque)
// #/ajuda/trilha     trilha para iniciantes, adaptada ao acesso da pessoa
// #/ajuda/base-conhecimento  busca na Base de Conhecimento da Fintria (Notion)
// #/ajuda/quiz      quiz da trilha (perguntas sorteadas por tema, 80% para passar), antes do certificado
// #/ajuda/certificado  certificado de conclusão do onboarding (trilha toda feita), para imprimir ou salvar em PDF
// #/ajuda/fintria   trilha da Fintria: o administrador cadastra o que fica fora do sistema (manual, PLR...)
// #/ajuda/<artigo>   artigos, com aquele já aberto
import { api } from "../api.js";
import { MODULE_ICONS, anexar, colocar, h, icon, toast } from "../dom.js";
import { FUSO } from "../shared/agenda.js";
import { ARTIGOS, GRUPOS, buscar, certificadoDe, grupoLiberado, trilhaDe } from "../shared/ajuda.js";
import { buscaBase } from "./base-conhecimento.js";
import { imprimir } from "./documentos.js";
import { NOTA_MINIMA, corrigir, montarQuiz } from "../shared/quiz.js";
import { MAX_ITENS, MAX_PERGUNTAS, itensDe, novoIdItem, passoDoItem, validarOnboarding } from "../shared/onboarding.js";

// Itens da trilha da Fintria que valem para a pessoa, e os passos deles para o certificado.
async function daFintria() {
  const r = await api("/api/account?view=onboarding");
  const itens = itensDe(r.doc, r.profileId);
  return { itens, extras: itens.map((it) => ({ id: passoDoItem(it), titulo: it.titulo })) };
}

const ICONES = { central: "ajuda", inicio: "home", usuarios: "users", saude: "monitor", conta: "user", notificacoes: "bell", ...MODULE_ICONS };

export function renderAjuda(ctx, secao) {
  const { page, user } = ctx;
  if (secao === "certificado") return certificado(page, user);
  if (secao === "quiz") return quiz(page, user);
  const naTrilha = secao === "trilha";
  const naBase = secao === "base-conhecimento";
  const naFintria = secao === "fintria" && user.isAdmin;
  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Central de Soluções"), h("p", { class: "page-desc" }, "Tire dúvidas sobre as telas do sistema ou siga a trilha para começar."))),
    h(
      "nav",
      { class: "tabs", "aria-label": "Seções da Central" },
      h("a", { href: "#/ajuda", "aria-current": naTrilha || naBase || naFintria ? null : "page" }, "Artigos"),
      h("a", { href: "#/ajuda/trilha", "aria-current": naTrilha ? "page" : null }, "Trilha para iniciantes"),
      h("a", { href: "#/ajuda/base-conhecimento", "aria-current": naBase ? "page" : null }, "Base de Conhecimento"),
      user.isAdmin ? h("a", { href: "#/ajuda/fintria", "aria-current": naFintria ? "page" : null }, "Trilha da Fintria") : null,
    ),
  );
  if (naBase) return void page.append(buscaBase());
  if (naFintria) return editorFintria(page);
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
  const [ajuda, fintria] = await Promise.all([api("/api/account?view=help"), daFintria()]);
  const doSistema = trilhaDe(user).map((p) => ({ ...p, botoes: [h("a", { class: "btn btn-sm btn-primary", href: p.rota }, "Ir para a tela"), h("a", { class: "btn btn-sm", href: `#/ajuda/${p.artigo}` }, "Saiba mais")] }));
  const daEmpresa = fintria.itens.map((it) => ({
    id: passoDoItem(it),
    titulo: it.titulo,
    texto: it.descricao,
    botoes: it.link ? [h("a", { class: "btn btn-sm btn-primary", href: it.link, target: "_blank", rel: "noopener noreferrer" }, "Abrir", icon("seta"))] : [],
  }));
  const passos = [...doSistema, ...daEmpresa];
  // Progresso guardado na conta da pessoa (migração 045), igual em qualquer aparelho.
  const feitos = new Set(ajuda.steps);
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
  const item = (p, i) => {
    const marca = h("input", { type: "checkbox", checked: feitos.has(p.id), "aria-label": `Marcar "${p.titulo}" como feito` });
    const li = h(
      "li",
      { class: `ajuda-passo${feitos.has(p.id) ? " feito" : ""}` },
      h("label", { class: "ajuda-marca" }, marca, h("span", { class: "ajuda-num" }, String(i + 1))),
      h("div", {}, h("strong", {}, p.titulo), h("p", { class: "muted small" }, p.texto)),
      h("div", { class: "row nowrap" }, p.botoes),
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
  };
  atualizar();
  anexar(
    page,
    h(
      "section",
      { class: "card" },
      h("div", { class: "card-body" }, h("h2", {}, "Seus primeiros passos"), h("p", {}, "Os passos seguem o que está liberado para você. Marque cada um ao terminar: o progresso fica guardado na sua conta."), barra, progresso, verCertificado, h("ol", { class: "ajuda-trilha" }, doSistema.map(item))),
    ),
    daEmpresa.length
      ? h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body" },
            h("h2", {}, "Fintria (fora do sistema)"),
            h("p", {}, "O que todo funcionário da Fintria deve ler e conhecer. Abra cada item e marque quando terminar."),
            h("ol", { class: "ajuda-trilha", start: String(doSistema.length + 1) }, daEmpresa.map((p, i) => item(p, doSistema.length + i))),
          ),
        )
      : null,
  );
}

async function certificado(page, user) {
  const [ajuda, fintria] = await Promise.all([api("/api/account?view=help"), daFintria()]);
  const { completo, quiz: aprovado, topicos } = certificadoDe(user, new Set(ajuda.steps), fintria.extras);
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
  const [ajuda, fintria] = await Promise.all([api("/api/account?view=help"), daFintria()]);
  const { completo } = certificadoDe(user, new Set(ajuda.steps), fintria.extras);
  if (!completo)
    return void anexar(
      page,
      h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Quiz ainda não liberado"), h("p", {}, "Conclua todos os passos da trilha para iniciantes para fazer o quiz."), h("a", { class: "btn", href: "#/ajuda/trilha" }, "Voltar à trilha"))),
    );
  const perguntas = montarQuiz(user, Math.random, fintria.itens);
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
      colocar(ret, certo ? "Certo!" : [`Resposta certa: ${q.certa} `, q.artigo ? h("a", { href: `#/ajuda/${q.artigo}` }, "Saiba mais") : q.link ? h("a", { href: q.link, target: "_blank", rel: "noopener noreferrer" }, "Abrir o documento") : null]);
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

// Editor da trilha da Fintria (só administrador; o servidor confere de novo).
async function editorFintria(page) {
  const r = await api("/api/account?view=onboarding");
  let revisao = r.revision;
  const itens = structuredClone(r.doc.itens || []);
  const area = h("div", { class: "fintria-itens" });
  const campo = (rotulo, el) => h("label", { class: "field" }, h("span", {}, rotulo), el);

  function perguntaEl(it, q, n) {
    const alts = [0, 1, 2, 3].map((i) => {
      const inp = h("input", { class: "input", value: q.alternativas[i] || "", placeholder: i === 3 ? "Alternativa 4 (opcional)" : `Alternativa ${i + 1}`, maxlength: 200 });
      inp.addEventListener("input", () => (q.alternativas[i] = inp.value));
      const radio = h("input", { type: "radio", name: `certa-${it.id}-${n}`, checked: q.correta === i, "aria-label": `Alternativa ${i + 1} é a correta` });
      radio.addEventListener("change", () => (q.correta = i));
      return h("div", { class: "row nowrap" }, radio, inp);
    });
    const enunciado = h("input", { class: "input", value: q.pergunta, maxlength: 300 });
    enunciado.addEventListener("input", () => (q.pergunta = enunciado.value));
    const remover = h("button", { class: "btn btn-sm", type: "button" }, "Remover pergunta");
    remover.addEventListener("click", () => {
      it.perguntas.splice(n, 1);
      desenhar();
    });
    return h("fieldset", { class: "quiz-pergunta" }, h("legend", {}, `Pergunta ${n + 1}`), campo("Enunciado", enunciado), h("p", { class: "muted small" }, "Marque a bolinha da alternativa correta."), alts, h("div", {}, remover));
  }

  function itemEl(it, i) {
    const ligar = (el, chave) => {
      el.addEventListener("input", () => (it[chave] = el.value));
      return el;
    };
    const todos = h("input", { type: "checkbox", checked: !it.perfis.length });
    const perfis = r.profiles.map((p) => {
      const c = h("input", { type: "checkbox", checked: it.perfis.includes(p.id), disabled: !it.perfis.length });
      c.addEventListener("change", () => (it.perfis = c.checked ? [...it.perfis, p.id] : it.perfis.filter((x) => x !== p.id)));
      return h("label", { class: "row nowrap" }, c, p.name);
    });
    todos.addEventListener("change", () => {
      if (todos.checked) it.perfis = [];
      else if (r.profiles.length) it.perfis = [r.profiles[0].id];
      desenhar();
    });
    const nova = h("button", { class: "btn btn-sm", type: "button", disabled: it.perguntas.length >= MAX_PERGUNTAS }, "Adicionar pergunta");
    nova.addEventListener("click", () => {
      it.perguntas.push({ pergunta: "", alternativas: ["", "", "", ""], correta: -1 });
      desenhar();
    });
    const remover = h("button", { class: "btn btn-sm btn-danger", type: "button" }, "Remover item");
    remover.addEventListener("click", () => {
      if (!confirm(`Remover "${it.titulo || "item sem título"}"?`)) return;
      itens.splice(i, 1);
      desenhar();
    });
    return h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "card-body fintria-item" },
        h("h3", {}, `Item ${i + 1}`),
        campo("Título", ligar(h("input", { class: "input", value: it.titulo, maxlength: 120, placeholder: "Ex.: Ler o Manual do Funcionário" }), "titulo")),
        campo("Descrição curta", ligar(h("textarea", { class: "input", rows: 2, maxlength: 400 }, it.descricao), "descricao")),
        campo("Link (opcional)", ligar(h("input", { class: "input", type: "url", value: it.link, placeholder: "https://" }), "link")),
        h("fieldset", { class: "fintria-perfis" }, h("legend", {}, "Para quem"), h("label", { class: "row nowrap" }, todos, "Todos"), perfis),
        h("h4", {}, `Perguntas do quiz (${it.perguntas.length} de ${MAX_PERGUNTAS})`),
        it.perguntas.length ? null : h("p", { class: "muted small" }, "Sem pergunta, o item conta só na trilha."),
        it.perguntas.map((q, n) => perguntaEl(it, q, n)),
        h("div", { class: "row" }, nova, remover),
      ),
    );
  }

  function desenhar() {
    colocar(
      area,
      itens.length ? null : h("p", { class: "alert alert-warn" }, "Cadastre aqui o que todo funcionário deve ler: manual, PLR, políticas…"),
      itens.map(itemEl),
    );
    adicionar.disabled = itens.length >= MAX_ITENS;
  }

  // Alternativas vazias saem; a correta acompanha a posição.
  const paraGravar = () => ({
    itens: itens.map((it) => ({
      ...it,
      perguntas: it.perguntas.map((q) => {
        const cheias = q.alternativas.map((a, i) => [a.trim(), i]).filter(([a]) => a);
        return { pergunta: q.pergunta, alternativas: cheias.map(([a]) => a), correta: cheias.findIndex(([, i]) => i === q.correta) };
      }),
    })),
  });

  const adicionar = h("button", { class: "btn", type: "button" }, "Adicionar item");
  adicionar.addEventListener("click", () => {
    itens.push({ id: novoIdItem(), titulo: "", descricao: "", link: "", perfis: [], perguntas: [] });
    desenhar();
  });
  const salvar = h("button", { class: "btn btn-primary", type: "button" }, "Salvar");
  salvar.addEventListener("click", async () => {
    let doc;
    try {
      doc = validarOnboarding(paraGravar());
    } catch (e) {
      return toast(e.message, "error");
    }
    salvar.disabled = true;
    try {
      const novo = await api("/api/account", { action: "onboardingSave", revision: revisao, doc });
      revisao = novo.revision;
      toast("Trilha da Fintria salva.");
    } catch (e) {
      toast(e.message, "error");
    }
    salvar.disabled = false;
  });
  desenhar();
  anexar(
    page,
    h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "card-body" },
        h("h2", {}, "Trilha da Fintria"),
        h("p", {}, "O que fica fora do sistema e todo funcionário deve fazer. Cada item aparece na trilha das pessoas do perfil escolhido, conta para o certificado e, se tiver perguntas, entra no quiz."),
      ),
    ),
    area,
    h("div", { class: "row" }, adicionar, salvar),
  );
}
