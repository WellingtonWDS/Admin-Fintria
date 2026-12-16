// Fintria Tempo — tela do aplicativo (uma janela que muda de tamanho: barra, recolhida, painel).
// Conversa com o Fintria Admin por /api/device, /api/time e /api/tasks, com o token do aparelho.
// Dados do servidor entram na tela sempre como texto (h()), nunca como HTML.
import {
  ErroLocal,
  aplicarOffline,
  descartarOciosoOffline,
  formatarTempo,
  horaCurta,
  iso,
  pacoteSync,
  resumoSync,
  sugerirEmpresa,
  temPendencia,
  vazio,
} from "./logica.js";

const T = window.__TAURI__;
const invoke = (cmd, args) => T.core.invoke(cmd, args);
const VERSAO = "0.1.0";
const SERVIDOR_PADRAO = "https://admin.fintria.com.br";

// ------------------------------------------------------------------------ preferências ---
const LS = {
  ler(k, padrao) {
    try {
      const v = localStorage.getItem(`fintria.${k}`);
      return v === null ? padrao : JSON.parse(v);
    } catch {
      return padrao;
    }
  },
  gravar(k, v) {
    localStorage.setItem(`fintria.${k}`, JSON.stringify(v));
  },
};
const prefs = () => ({ ociosoMin: 10, sugerirJanela: false, recolhida: false, ...LS.ler("prefs", {}) });
const salvarPrefs = (p) => LS.gravar("prefs", { ...prefs(), ...p });
const servidor = () => LS.ler("servidor", SERVIDOR_PADRAO);

// ---------------------------------------------------------------------------- estado ---
const E = {
  modo: "barra",
  tela: "inicio", // inicio | login | mfa
  token: null,
  exp: 0,
  user: null,
  online: true,
  canEdit: true,
  sessao: null, // cronômetro do servidor (session_json)
  consultadoEm: 0, // Date.now() da última consulta (para o tempo correr na tela)
  segundos: 0,
  lista: LS.ler("lista", { empresas: [], tarefas: [] }),
  offline: LS.ler("offline", vazio()),
  ocioso: null, // {desde} enquanto a pessoa está sem usar o computador
  pergunta: null, // {desde, ate} tempo sem uso a confirmar
  sugestao: null, // empresa sugerida pela janela ativa
  sugestaoDesde: 0,
  ignorarSugestao: {}, // id → até quando
  aviso: null, // {texto, tipo}
  atualizacao: null,
  ultimoTique: Date.now(),
  ultimo: LS.ler("ultimo", null), // última empresa/tarefa usada (para "Retomar")
  ticket: null,
  busca: "",
};
const gravarOffline = () => LS.gravar("offline", E.offline);
const novoId = () => crypto.randomUUID();

// ------------------------------------------------------------------------------ DOM ---
function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}
const ICONES = {
  play: "M7 4v16l13-8z",
  pause: "M7 4h4v16H7zM13 4h4v16h-4z",
  stop: "M6 6h12v12H6z",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  min: "M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16m10 2-4.35-4.35",
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16m0-10h2a2 2 0 0 1 2 2v8M9 7h2M9 11h2M9 15h2",
  check: "M5 12l5 5L20 7",
  wifi: "M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M12 19h.01",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6m7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2",
};
function icone(nome) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ico");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONES[nome]);
  svg.append(p);
  return svg;
}
const botao = (rotulo, onclick, { classe = "", ico, titulo } = {}) =>
  h("button", { class: `btn ${classe}`, type: "button", onclick, title: titulo || null, "aria-label": titulo || null }, ico ? icone(ico) : null, rotulo);

function avisar(texto, tipo = "ok") {
  E.aviso = { texto, tipo };
  desenhar();
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => {
    E.aviso = null;
    desenhar();
  }, 6000);
}

// ------------------------------------------------------------------------------ API ---
class SemLogin extends Error {}
class SemInternet extends Error {}

async function http(path, body, token) {
  let r;
  try {
    r = await T.http.fetch(servidor() + path, {
      method: body ? "POST" : "GET",
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      connectTimeout: 10000,
    });
  } catch {
    throw new SemInternet("Sem conexão com o servidor.");
  }
  const data = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, data };
}

async function garantirToken(forcar = false) {
  if (!forcar && E.token && E.exp - Date.now() > 5 * 60000) return E.token;
  const chave = await invoke("chave_ler").catch(() => null);
  if (!chave) throw new SemLogin();
  const r = await http("/api/device", { action: "refresh", deviceToken: chave, version: VERSAO });
  if (r.status === 401) {
    await invoke("chave_apagar").catch(() => {});
    E.token = null;
    throw new SemLogin(r.data?.error || "Entre de novo.");
  }
  if (!r.ok) throw new Error(r.data?.error || "Servidor indisponível.");
  E.token = r.data.accessToken;
  E.exp = r.data.expiresAt;
  return E.token;
}

async function api(path, body) {
  let token = await garantirToken();
  let r = await http(path, body, token);
  if (r.status === 401) {
    token = await garantirToken(true);
    r = await http(path, body, token);
  }
  if (r.status === 401) throw new SemLogin();
  if (!r.ok) {
    const e = new Error(r.data?.error || "Não foi possível concluir.");
    e.status = r.status;
    throw e;
  }
  return r.data;
}

// Erros comuns das ações: sem internet, sem login ou mensagem do servidor.
function tratar(e) {
  if (e instanceof SemLogin) return irParaLogin(e.message);
  if (e instanceof SemInternet) {
    E.online = false;
    return desenhar();
  }
  avisar(e.message || "Erro inesperado.", "erro");
}

// ------------------------------------------------------------------- dados do servidor ---
async function carregarAtual() {
  const d = await api("/api/time?view=current&ping=1");
  E.online = true;
  E.sessao = d.session;
  E.canEdit = d.canEdit;
  E.consultadoEm = Date.now();
  E.segundos = d.session?.seconds || 0;
}

async function carregarLista() {
  const d = await api("/api/tasks?view=day&user=mine");
  E.lista = {
    empresas: d.companies.map((c) => ({ id: c.id, nome: c.name })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    tarefas: d.items
      .filter((i) => i.situacao === "atrasada" || (i.data === d.date && i.situacao !== "feita"))
      .map((t) => ({ nome: t.nome, empresa: t.empresa, empresaId: t.empresaId, rotinaId: t.rotinaId, chave: t.chave })),
  };
  LS.gravar("lista", E.lista);
}

// Envia o que ficou guardado sem internet.
async function sincronizar() {
  if (!temPendencia(E.offline)) return;
  // Mais de 100 períodos: os mais antigos vão antes, em partes.
  while (E.offline.fila.length > 100) {
    const parte = E.offline.fila.slice(0, 100);
    const r = await api("/api/time", { action: "sync", items: parte });
    E.offline = { ...E.offline, fila: E.offline.fila.slice(100) };
    gravarOffline();
    const msg = resumoSync(r.results);
    if (msg) avisar(msg, "alerta");
  }
  const agora = Date.now();
  const p = pacoteSync(E.offline, agora, novoId);
  const r = await api("/api/time", { action: "sync", items: p.items, close: p.close });
  E.offline = vazio();
  gravarOffline();
  const msg = resumoSync(r.results);
  if (p.reabrir) {
    try {
      const t = await api("/api/time", { action: "timer", op: "start", company: p.reabrir.company, ...(p.reabrir.routine ? { routine: p.reabrir.routine, key: p.reabrir.key } : {}) });
      E.sessao = t.session;
      E.consultadoEm = Date.now();
      E.segundos = t.session?.seconds || 0;
    } catch (e) {
      // 409: outro cronômetro foi aberto no navegador enquanto estava sem internet; ele vale.
      if (e.status !== 409) throw e;
    }
  } else if (p.parado) {
    lembrarUltimo(p.parado);
  }
  avisar(msg ? `Conexão de volta. Tempo enviado; ${msg}.` : "Conexão de volta. O tempo feito sem internet foi enviado.", msg ? "alerta" : "ok");
  await carregarAtual();
}

function lembrarUltimo(alvo) {
  E.ultimo = { company: alvo.company, companyName: alvo.companyName, routine: alvo.routine || null, key: alvo.key || null, taskName: alvo.taskName || null };
  LS.gravar("ultimo", E.ultimo);
  const rec = LS.ler("recentes", []).filter((x) => x !== alvo.company);
  LS.gravar("recentes", [alvo.company, ...rec].slice(0, 5));
}

// ---------------------------------------------------------------------- cronômetro ---
// O que a tela mostra agora: cronômetro local (sem internet) ou o do servidor.
function atual() {
  const l = E.offline.local;
  if (l) return { companyName: l.companyName, taskName: l.taskName, pausado: l.inicio === null, segundos: l.inicio === null ? 0 : (Date.now() - l.inicio) / 1000, local: true, companyId: l.company };
  const s = E.sessao;
  if (!s) return null;
  const corre = !s.pausedSince;
  return { companyName: s.companyName, taskName: s.taskName, pausado: !corre, segundos: E.segundos + (corre ? (Date.now() - E.consultadoEm) / 1000 : 0), local: false, companyId: s.companyId };
}

async function acao(op, alvo = null) {
  if (!E.canEdit) return avisar("Você tem acesso só de leitura ao módulo Tarefas.", "erro");
  if (alvo) lembrarUltimo(alvo);
  if (E.online && !temPendencia(E.offline)) {
    try {
      const r = await api("/api/time", { action: "timer", op, ...(alvo ? { company: alvo.company, ...(alvo.routine ? { routine: alvo.routine, key: alvo.key } : {}) } : {}) });
      E.sessao = r.session;
      E.consultadoEm = Date.now();
      E.segundos = r.session?.seconds || 0;
      E.ocioso = null;
      desenhar();
      return;
    } catch (e) {
      if (!(e instanceof SemInternet)) return tratar(e);
      E.online = false;
    }
  }
  // Sem internet: conta localmente.
  try {
    E.offline = aplicarOffline(E.offline, E.sessao, op, alvo, Date.now(), novoId);
    gravarOffline();
    E.ocioso = null;
    desenhar();
  } catch (e) {
    if (e instanceof ErroLocal) avisar(e.message, "erro");
    else throw e;
  }
}

function alternarPausa() {
  const a = atual();
  if (!a) {
    if (E.ultimo) return acao("start", E.ultimo);
    return mudarModo("painel");
  }
  acao(a.pausado ? "resume" : "pause");
}

// Tempo sem uso: conta, descarta ou descarta e para.
async function responderOcioso(resposta) {
  const q = E.pergunta;
  E.pergunta = null;
  if (!q || resposta === "conta") return desenhar();
  const parar = resposta === "parar";
  if (E.online && !temPendencia(E.offline) && E.sessao) {
    const s = E.sessao;
    try {
      await api("/api/time", { action: "sync", items: [], close: { id: s.id, at: iso(q.desde) } });
      if (!parar) {
        const r = await api("/api/time", { action: "timer", op: "start", company: s.companyId, ...(s.routineId ? { routine: s.routineId, key: s.dueKey } : {}) });
        E.sessao = r.session;
      } else {
        lembrarUltimo({ company: s.companyId, companyName: s.companyName, routine: s.routineId, key: s.dueKey, taskName: s.taskName });
        E.sessao = null;
      }
      E.consultadoEm = Date.now();
      E.segundos = E.sessao?.seconds || 0;
      avisar(`Tempo sem uso descartado (${horaCurta(q.desde)}–${horaCurta(q.ate)}).`);
      return;
    } catch (e) {
      if (!(e instanceof SemInternet)) return tratar(e);
      E.online = false;
    }
  }
  E.offline = descartarOciosoOffline(E.offline, E.sessao, q.desde, Date.now(), parar, novoId);
  gravarOffline();
  avisar(`Tempo sem uso descartado (${horaCurta(q.desde)}–${horaCurta(q.ate)}).`);
}

// --------------------------------------------------------------------------- login ---
function irParaLogin(msg) {
  E.token = null;
  E.user = null;
  E.tela = "login";
  if (msg) E.aviso = { texto: msg, tipo: "erro" };
  mudarModo("painel");
}

async function entrar(form) {
  const d = Object.fromEntries(new FormData(form));
  const nome = (await invoke("nome_computador").catch(() => "")) || "Computador";
  const corpo =
    E.tela === "mfa"
      ? { action: "mfa", ticket: E.ticket, code: d.code, name: nome, platform: navigator.platform || "", version: VERSAO }
      : { action: "login", email: d.email, password: d.password, name: nome, platform: navigator.platform || "", version: VERSAO };
  const b = form.querySelector("button[type=submit]");
  b.disabled = true;
  try {
    const r = await http("/api/device", corpo);
    if (!r.ok) throw new Error(r.data?.error || "Não foi possível entrar.");
    if (r.data.mfa) {
      E.ticket = r.data.ticket;
      E.tela = "mfa";
      E.aviso = null;
      return desenhar();
    }
    await invoke("chave_guardar", { valor: r.data.deviceToken });
    E.token = r.data.accessToken;
    E.exp = r.data.expiresAt;
    E.ticket = null;
    E.tela = "inicio";
    E.aviso = null;
    // Primeira vez: abre junto com o Windows (dá para desligar nas configurações).
    if (!LS.ler("autostartDefinido", false)) {
      await T.autostart.enable().catch(() => {});
      LS.gravar("autostartDefinido", true);
    }
    await iniciarSessao();
  } catch (e) {
    avisar(e instanceof SemInternet ? "Sem conexão com o servidor." : e.message, "erro");
  } finally {
    b.disabled = false;
  }
}

async function sairDoAplicativo() {
  if (!confirm("Desconectar este computador? Para usar de novo, entre com e-mail e senha.")) return;
  try {
    await api("/api/device", { action: "logout" });
  } catch {}
  await invoke("chave_apagar").catch(() => {});
  E.offline = vazio();
  gravarOffline();
  E.sessao = null;
  irParaLogin();
}

async function iniciarSessao() {
  const me = await api("/api/device?view=me");
  E.user = me.user;
  E.online = true;
  await sincronizar().catch(tratar);
  await Promise.all([carregarAtual(), carregarLista().catch(() => {})]);
  mudarModo(prefs().recolhida ? "recolhida" : "barra");
}

// --------------------------------------------------------------------------- janela ---
async function mudarModo(modo) {
  E.modo = modo;
  document.body.dataset.modo = modo;
  desenhar();
  await invoke("modo", { modo }).catch(() => {});
  if (modo === "painel") {
    document.querySelector(".corpo")?.scrollTo(0, 0);
    document.querySelector("#busca, input[name=email], input[name=code]")?.focus({ preventScroll: true });
  }
}

// ----------------------------------------------------------------------------- telas ---
const app = document.getElementById("app");

function desenhar() {
  const a = atual();
  invoke("bandeja", {
    dica: a ? `Fintria Tempo — ${a.companyName}${a.pausado ? " (pausado)" : ""}` : "Fintria Tempo — nenhum cronômetro",
    pausa: a ? (a.pausado ? "Retomar (Ctrl+Alt+P)" : "Pausar (Ctrl+Alt+P)") : "Iniciar o último (Ctrl+Alt+P)",
  }).catch(() => {});
  app.replaceChildren(E.modo === "painel" ? painel(a) : E.modo === "recolhida" ? recolhida(a) : barra(a));
}

function ponto(a) {
  return h("span", { class: `ponto${!a ? " parado" : a.pausado ? " pausado" : ""}${E.online ? "" : " offline"}` });
}

function barra(a) {
  const tempo = h("strong", { class: "tempo", id: "tempo" }, a && !a.pausado ? formatarTempo(a.segundos) : a ? "Pausado" : "");
  const texto = a
    ? h("div", { class: "info" }, h("span", { class: "empresa" }, a.companyName), h("span", { class: "tarefa" }, a.taskName || (E.online ? "Em andamento" : "Sem internet — contando aqui")))
    : h("div", { class: "info" }, h("span", { class: "empresa" }, E.ultimo ? E.ultimo.companyName : "Nenhum cronômetro"), h("span", { class: "tarefa" }, E.ultimo ? "Parado — clique ▶ para retomar" : "Abra o painel para iniciar"));
  const sugestao = E.sugestao && E.online
    ? h("button", { class: "sugestao", type: "button", title: "Trocar para a empresa da janela em uso", onclick: () => acao(a ? "switch" : "start", { company: E.sugestao.id, companyName: E.sugestao.nome }) }, `Trocar para ${E.sugestao.nome}?`)
    : null;
  return h(
    "div",
    { class: "barra", "data-tauri-drag-region": true },
    ponto(a),
    sugestao || texto,
    tempo,
    botao("", alternarPausa, { classe: "ico-btn", ico: a && !a.pausado ? "pause" : "play", titulo: a && !a.pausado ? "Pausar (Ctrl+Alt+P)" : a ? "Retomar (Ctrl+Alt+P)" : "Iniciar" }),
    botao("", () => mudarModo("painel"), { classe: "ico-btn", ico: "up", titulo: "Abrir o painel (Ctrl+Alt+T)" }),
    botao("", () => (salvarPrefs({ recolhida: true }), mudarModo("recolhida")), { classe: "ico-btn", ico: "min", titulo: "Recolher" }),
  );
}

function recolhida(a) {
  return h(
    "button",
    { class: "recolhida", type: "button", title: a ? `${a.companyName} — clique para abrir a barra` : "Abrir a barra", onclick: () => (salvarPrefs({ recolhida: false }), mudarModo("barra")) },
    ponto(a),
    h("strong", { class: "tempo", id: "tempo" }, a && !a.pausado ? formatarTempo(a.segundos) : a ? "Pausado" : "Parado"),
  );
}

function cabecalho(titulo) {
  return h(
    "header",
    { class: "topo", "data-tauri-drag-region": true },
    h("strong", {}, titulo),
    E.user ? h("span", { class: "muted" }, E.user.name) : null,
    E.user ? botao("", () => mudarModo(prefs().recolhida ? "recolhida" : "barra"), { classe: "ico-btn", ico: "down", titulo: "Voltar para a barra" }) : botao("", () => invoke("esconder"), { classe: "ico-btn", ico: "close", titulo: "Esconder" }),
  );
}

function telaLogin() {
  const mfa = E.tela === "mfa";
  const form = h(
    "form",
    { class: "pilha", onsubmit: (e) => (e.preventDefault(), entrar(e.currentTarget)) },
    mfa
      ? [
          h("p", { class: "muted" }, "Digite o código de 6 dígitos do aplicativo autenticador (ou um código de recuperação)."),
          h("label", { class: "campo" }, h("span", {}, "Código"), h("input", { name: "code", inputmode: "numeric", autocomplete: "one-time-code", required: true, maxlength: 40 })),
        ]
      : [
          h("p", { class: "muted" }, "Entre uma vez com o seu acesso do Fintria Admin. Este computador fica conectado até você sair ou desconectar em Minha conta."),
          h("label", { class: "campo" }, h("span", {}, "E-mail"), h("input", { name: "email", type: "email", autocomplete: "username", required: true })),
          h("label", { class: "campo" }, h("span", {}, "Senha"), h("input", { name: "password", type: "password", autocomplete: "current-password", required: true })),
        ],
    h("button", { class: "btn primario", type: "submit" }, mfa ? "Confirmar" : "Entrar"),
    mfa ? botao("Voltar", () => ((E.tela = "login"), (E.ticket = null), desenhar()), { classe: "link" }) : null,
  );
  return [cabecalho("Fintria Tempo"), h("div", { class: "corpo pilha" }, avisoAtual(), form, configServidor())];
}

function avisoAtual() {
  return E.aviso ? h("div", { class: `aviso ${E.aviso.tipo}`, role: "alert" }, E.aviso.texto) : null;
}

function painel(a) {
  if (E.tela !== "inicio" || !E.user) return h("div", { class: "painel" }, telaLogin());
  const p = prefs();
  const estado = a
    ? h(
        "div",
        { class: "cartao atual" },
        ponto(a),
        h("div", { class: "info" }, h("strong", {}, a.companyName), h("span", { class: "muted" }, a.pausado ? "Pausado" : a.taskName || "Em andamento")),
        h("strong", { class: "tempo", id: "tempo" }, a.pausado ? "" : formatarTempo(a.segundos)),
        h(
          "div",
          { class: "acoes" },
          a.pausado ? botao("Retomar", () => acao("resume"), { classe: "primario", ico: "play" }) : botao("Pausar", () => acao("pause"), { ico: "pause" }),
          botao("Parar", () => acao("stop"), { ico: "stop" }),
        ),
      )
    : h(
        "div",
        { class: "cartao atual" },
        ponto(null),
        h("div", { class: "info" }, h("strong", {}, "Nenhum cronômetro"), h("span", { class: "muted" }, "Escolha a empresa ou a tarefa abaixo.")),
        E.ultimo ? h("div", { class: "acoes" }, botao(`Retomar ${E.ultimo.companyName}`, () => acao("start", E.ultimo), { classe: "primario", ico: "play" })) : null,
      );
  const pergunta = E.pergunta
    ? h(
        "div",
        { class: "cartao pergunta" },
        h("strong", {}, `Você ficou sem usar o computador das ${horaCurta(E.pergunta.desde)} às ${horaCurta(E.pergunta.ate)} (${formatarTempo((E.pergunta.ate - E.pergunta.desde) / 1000)}).`),
        h("span", { class: "muted" }, "Esse tempo conta para a empresa?"),
        h("div", { class: "acoes" }, botao("Conta", () => responderOcioso("conta"), { classe: "primario" }), botao("Descartar", () => responderOcioso("descartar")), botao("Descartar e parar", () => responderOcioso("parar"))),
      )
    : null;
  const busca = h("input", { id: "busca", type: "search", placeholder: "Buscar empresa ou tarefa…", value: E.busca, "aria-label": "Buscar empresa ou tarefa" });
  const lista = h("div", { class: "lista" });
  const desenharLista = () => lista.replaceChildren(...itensLista(a));
  busca.addEventListener("input", () => ((E.busca = busca.value), desenharLista()));
  busca.addEventListener("keydown", (e) => {
    if (e.key === "Enter") lista.querySelector(".op")?.click();
    if (e.key === "Escape") mudarModo(prefs().recolhida ? "recolhida" : "barra");
  });
  desenharLista();
  const config = h(
    "details",
    { class: "config" },
    h("summary", {}, icone("gear"), "Configurações"),
    h(
      "div",
      { class: "pilha" },
      caixa("Abrir junto com o Windows", null, async (marcado) => (marcado ? T.autostart.enable() : T.autostart.disable()), () => T.autostart.isEnabled()),
      h(
        "label",
        { class: "linha" },
        h("span", {}, "Perguntar sobre tempo sem uso depois de"),
        seletor([[5, "5 min"], [10, "10 min"], [15, "15 min"], [30, "30 min"], [0, "nunca"]], p.ociosoMin, (v) => salvarPrefs({ ociosoMin: Number(v) })),
      ),
      caixa("Sugerir a empresa pelo título da janela em uso", "Analisado só neste computador; nada é enviado.", (marcado) => salvarPrefs({ sugerirJanela: marcado }), () => prefs().sugerirJanela),
      h("p", { class: "muted pequeno" }, "Atalhos: Ctrl+Alt+T abre este painel; Ctrl+Alt+P pausa ou retoma."),
      configServidor(),
      h("div", { class: "acoes" }, botao("Desconectar este computador", sairDoAplicativo, { classe: "perigo" }), botao("Fechar o aplicativo", () => invoke("sair"), { classe: "link" })),
      h("p", { class: "muted pequeno" }, `Versão ${VERSAO}`),
    ),
  );
  return h(
    "div",
    { class: "painel" },
    cabecalho("Fintria Tempo"),
    h(
      "div",
      { class: "corpo pilha" },
      E.online ? null : h("div", { class: "aviso alerta" }, icone("wifi"), " Sem internet: o tempo é contado aqui e enviado quando a conexão voltar."),
      avisoAtual(),
      E.atualizacao ? h("div", { class: "aviso ok" }, `Nova versão ${E.atualizacao.version} disponível. `, botao("Atualizar agora", instalarAtualizacao, { classe: "link" })) : null,
      pergunta,
      estado,
      busca,
      lista,
      h("div", { class: "acoes" }, botao("Fechar o dia", () => abrirNoNavegador("/#/m/tarefas/fechar"), { titulo: "Abre no navegador" }), botao("Abrir o Fintria", () => abrirNoNavegador("/#/inicio"), { classe: "link" })),
      config,
    ),
  );
}

function itensLista(a) {
  const termo = E.busca.trim().toLowerCase();
  const { empresas, tarefas } = E.lista;
  const escolher = (alvo) => {
    E.busca = "";
    acao(a ? "switch" : "start", alvo).then(() => mudarModo(prefs().recolhida ? "recolhida" : "barra"));
  };
  const opEmpresa = (c) =>
    h("button", { class: `op${a?.companyId === c.id ? " atual" : ""}`, type: "button", onclick: () => escolher({ company: c.id, companyName: c.nome }) }, icone("building"), h("span", {}, c.nome));
  const filtradas = empresas.filter((c) => !termo || c.nome.toLowerCase().includes(termo));
  const recentes = termo ? [] : LS.ler("recentes", []).map((id) => empresas.find((c) => c.id === id)).filter(Boolean);
  const ts = termo ? tarefas.filter((t) => `${t.nome} ${t.empresa}`.toLowerCase().includes(termo)) : tarefas;
  const grupos = [];
  if (ts.length)
    grupos.push(
      h("p", { class: "grupo" }, "Suas tarefas de hoje"),
      ts.slice(0, 6).map((t) =>
        h(
          "button",
          { class: "op", type: "button", onclick: () => escolher({ company: t.empresaId, companyName: t.empresa, routine: t.rotinaId, key: t.chave, taskName: t.nome }) },
          icone("check"),
          h("span", {}, t.nome, h("small", {}, t.empresa)),
        ),
      ),
    );
  if (recentes.length) grupos.push(h("p", { class: "grupo" }, "Recentes"), recentes.map(opEmpresa));
  if (filtradas.length) grupos.push(h("p", { class: "grupo" }, termo ? "Empresas" : "Todas as empresas"), filtradas.map(opEmpresa));
  if (!grupos.length) grupos.push(h("p", { class: "muted" }, empresas.length ? "Nada encontrado." : "Você ainda não está na equipe de nenhuma empresa."));
  return grupos.flat();
}

function caixa(rotulo, dica, aoMudar, lerAtual) {
  const cb = h("input", { type: "checkbox" });
  Promise.resolve(lerAtual()).then((v) => (cb.checked = !!v)).catch(() => {});
  cb.addEventListener("change", () => Promise.resolve(aoMudar(cb.checked)).catch((e) => avisar(String(e?.message || e), "erro")));
  return h("label", { class: "caixa" }, cb, h("span", {}, rotulo, dica ? h("small", { class: "muted" }, dica) : null));
}
function seletor(opcoes, atualValor, aoMudar) {
  const s = h("select", {}, opcoes.map(([v, t]) => h("option", { value: v }, t)));
  s.value = String(atualValor);
  s.addEventListener("change", () => aoMudar(s.value));
  return s;
}
function configServidor() {
  const i = h("input", { value: servidor(), spellcheck: "false", "aria-label": "Endereço do Fintria Admin" });
  i.addEventListener("change", () => {
    const v = i.value.trim().replace(/\/+$/, "");
    if (!/^https:\/\/[a-z0-9.-]+$|^http:\/\/(localhost|127\.0\.0\.1):\d+$/i.test(v)) return avisar("Endereço inválido.", "erro");
    LS.gravar("servidor", v);
    avisar("Endereço salvo.");
  });
  return h("details", { class: "avancado" }, h("summary", {}, "Avançado"), h("label", { class: "campo" }, h("span", {}, "Endereço do Fintria Admin"), i));
}

const abrirNoNavegador = (caminho) => T.opener.openUrl(servidor() + caminho).catch((e) => avisar(String(e), "erro"));

// -------------------------------------------------------------------- atualizações ---
async function procurarAtualizacao() {
  try {
    E.atualizacao = (await T.updater.check()) || null;
    if (E.atualizacao && E.modo === "painel") desenhar();
  } catch {
    // Sem chave de atualização configurada ou sem internet: tenta de novo mais tarde.
  }
}
async function instalarAtualizacao() {
  try {
    avisar("Baixando a nova versão…");
    await E.atualizacao.downloadAndInstall();
    await T.process.relaunch();
  } catch (e) {
    avisar(`Não foi possível atualizar: ${e?.message || e}`, "erro");
  }
}

// ------------------------------------------------------------------------ rotinas ---
// A cada segundo: só o tempo na tela.
setInterval(() => {
  const a = atual();
  const el = document.getElementById("tempo");
  if (el && a && !a.pausado) el.textContent = formatarTempo(a.segundos);
}, 1000);

// A cada 30 s: situação do servidor, envio pendente, tempo sem uso e sugestão de empresa.
let contaTique = 0;
async function tique() {
  if (!E.user) return;
  contaTique++;
  const agora = Date.now();
  const p = prefs();
  // Computador suspenso (o intervalo ficou parado): o tempo desde o último tique é "sem uso".
  const pulo = agora - E.ultimoTique;
  E.ultimoTique = agora;
  const a = atual();
  const corre = a && !a.pausado;
  if (corre && p.ociosoMin > 0) {
    const s = pulo > 3 * 60000 ? Math.round(pulo / 1000) : await invoke("ocioso").catch(() => 0);
    if (s >= p.ociosoMin * 60 && !E.ocioso) E.ocioso = { desde: agora - s * 1000 };
    else if (E.ocioso && s < 60) {
      E.pergunta = { desde: E.ocioso.desde, ate: agora - s * 1000 };
      E.ocioso = null;
      mudarModo("painel");
    }
  } else E.ocioso = null;

  try {
    if (temPendencia(E.offline)) await sincronizar();
    await carregarAtual();
    if (contaTique % 10 === 1) await carregarLista().catch(() => {});
    if (contaTique % 6 === 0) await avisosDoServidor();
  } catch (e) {
    if (e instanceof SemInternet) E.online = false;
    else if (e instanceof SemLogin) return irParaLogin(e.message);
  }

  if (p.sugerirJanela && E.lista.empresas.length) {
    const titulo = await invoke("janela_ativa").catch(() => null);
    const s = titulo ? sugerirEmpresa(titulo, E.lista.empresas, atual()?.companyId) : null;
    // A sugestão fica na barra por uns 90 segundos; sem resposta, a mesma empresa só volta a
    // ser sugerida depois de 30 minutos.
    if (s && E.sugestao?.id === s.id && agora - E.sugestaoDesde > 90000) E.ignorarSugestao[s.id] = agora + 30 * 60000;
    if (s && E.sugestao?.id !== s.id) E.sugestaoDesde = agora;
    E.sugestao = s && !(E.ignorarSugestao[s.id] > agora) ? s : null;
  } else E.sugestao = null;
  if (!document.activeElement || document.activeElement === document.body || E.modo !== "painel") desenhar();
}

// Lembretes de tempo (os mesmos do navegador) como aviso do sistema.
async function avisosDoServidor() {
  const r = await api("/api/device?view=notices");
  if (!r.notices.length) return;
  let ok = await T.notification.isPermissionGranted();
  if (!ok) ok = (await T.notification.requestPermission()) === "granted";
  for (const n of r.notices) if (ok) T.notification.sendNotification({ title: n.title, body: n.body });
}

// Bandeja e atalhos (lib.rs).
T.event.listen("acao", ({ payload }) => {
  if (payload === "painel") return E.modo === "painel" && E.user ? mudarModo(prefs().recolhida ? "recolhida" : "barra") : mudarModo("painel");
  if (payload === "barra") return mudarModo(prefs().recolhida ? "recolhida" : "barra");
  if (!E.user) return mudarModo("painel");
  if (payload === "pausa") return alternarPausa();
  if (payload === "parar") return atual() ? acao("stop") : null;
  if (payload === "fechar-dia") return abrirNoNavegador("/#/m/tarefas/fechar");
});

// ------------------------------------------------------------------------- início ---
(async function iniciar() {
  document.body.dataset.modo = E.modo;
  try {
    await iniciarSessao();
  } catch (e) {
    if (e instanceof SemLogin) irParaLogin();
    else if (e instanceof SemInternet) {
      // Sem internet ao abrir: segue com o que estava guardado.
      E.online = false;
      E.user = LS.ler("pessoa", null);
      if (E.user) mudarModo(prefs().recolhida ? "recolhida" : "barra");
      else irParaLogin("Sem conexão com o servidor.");
    } else irParaLogin(e.message);
  }
  if (E.user) LS.gravar("pessoa", { name: E.user.name });
  setInterval(tique, 30000);
  procurarAtualizacao();
  setInterval(procurarAtualizacao, 6 * 3600000);
})();
