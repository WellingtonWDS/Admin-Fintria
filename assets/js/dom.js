// Pequenos utilitários de interface. Textos vindos de dados entram sempre como texto
// (nunca como HTML), o que evita injeção de código.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

// Equivalentes a el.append / el.replaceChildren que ignoram null, undefined e false
// (o DOM nativo escreveria "null" na tela).
export function anexar(el, ...children) {
  append(el, children);
  return el;
}

export function colocar(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const ICONES = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7m13 9v-1a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 6.75",
  user: "M20 21v-1.5a4.5 4.5 0 0 0-4.5-4.5h-7A4.5 4.5 0 0 0 4 19.5V21M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  calculator: "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m2 4h8v4H8zm0 8h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6M8 13h8M8 17h5",
  signature: "M3 17c3-1 4-6 6-6s1 6 3 6 3-3 4-3 1 2 2 2h3M3 21h18M15 3l4 4-9 9H6v-4z",
  check: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  box: "M21 8 12 3 3 8m18 0v8l-9 5m9-13-9 5m0 8-9-5V8m9 13v-8M3 8l9 5",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9",
  menu: "M3 6h18M3 12h18M3 18h18",
  plus: "M12 5v14M5 12h14",
  lock: "M5 11h14v10H5zm3 0V7a4 4 0 0 1 8 0v4",
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16m0-10h2a2 2 0 0 1 2 2v8M9 7h2M9 11h2M9 15h2",
  trash: "M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14",
  download: "M12 3v12m-5-5 5 5 5-5M4 21h16",
  upload: "M12 21V9m-5 5 5-5 5 5M4 3h16",
  external: "M14 3h7v7m0-7L10 14m9 0v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16m10 2-4.35-4.35",
  columns: "M4 4h16v16H4zM10 4v16M15 4v16",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m0-15v5l3 3",
  chart: "M3 3v18h18M8 17V10m5 7V6m5 11v-4",
  key: "M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M12 11v10m0-4h3m-3 3h2",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  monitor: "M3 4h18v12H3zM8 21h8M12 16v5",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12m10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  pin: "M12 17v5M5 17h14l-2-4V5h1V3H6v2h1v8z",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2m0 18v2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M1 12h2m18 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  calendar: "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2",
  recolher: "M11 17l-5-5 5-5m7 10-5-5 5-5",
  play: "M7 4v16l13-8z",
  pause: "M8 5v14M16 5v14",
  stop: "M6 6h12v12H6z",
  chevron: "M6 9l6 6 6-6",
  swap: "M7 4 3 8l4 4M3 8h14m0 12 4-4-4-4m4 4H7",
  seta: "M5 12h14m-6-6 6 6-6 6",
  mail: "M3 5h18v14H3zm0 0 9 8 9-8",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9m4.3 13a1.94 1.94 0 0 0 3.4 0",
  alerta: "M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0",
  funil: "M3 4h18l-7 8.5V19l-4 2v-8.5z",
  ajuda: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3m.1 4h.01",
  tool: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z",
};
export const MODULE_ICONS = { empresas: "building", precificacao: "calculator", propostas: "file", contratos: "signature", tarefas: "check", rentabilidade: "chart", apoio: "key", agenda: "calendar", crm: "funil" };

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONES[name] || ICONES.box);
  svg.append(p);
  return svg;
}

export function toast(message, kind = "info") {
  const el = h("div", { class: `toast${kind === "error" ? " toast-error" : ""}`, role: kind === "error" ? "alert" : "status" }, message);
  document.getElementById("toasts").append(el);
  setTimeout(() => el.remove(), kind === "error" ? 6000 : 3500);
}

// Diálogo modal nativo. build(close) devolve o conteúdo; resolve com o valor passado a close().
export function openDialog(build) {
  return new Promise((resolve) => {
    const dialog = h("dialog");
    let valor;
    const close = (v) => {
      valor = v;
      dialog.close();
    };
    dialog.append(build(close));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(valor);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase() || "?";
}

export const formatDateTime = (v) =>
  v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

export const accessLabel = (a) => (a === "write" ? "Edição" : "Leitura");

// Alterações não salvas: a tela registra uma função que diz se há algo pendente.
let pendente = null;
export function registrarPendencias(fn) {
  pendente = fn;
}
export function confirmarSaida() {
  if (!pendente?.()) return true;
  if (!confirm("Há alterações não salvas. Sair mesmo assim?")) return false;
  pendente = null;
  return true;
}
if (typeof window !== "undefined")
  window.addEventListener("beforeunload", (e) => {
    if (pendente?.()) e.preventDefault();
  });

export function baixarJson(nome, dados) {
  baixarArquivo(nome, JSON.stringify(dados, null, 2), "application/json");
}

export function baixarArquivo(nome, conteudo, tipo = "text/plain") {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = h("a", { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function escolherJson() {
  const texto = await escolherArquivo("application/json,.json");
  if (texto === null) return null;
  try {
    return JSON.parse(texto);
  } catch {
    throw new Error("O arquivo não é um JSON válido.");
  }
}

// Abre o seletor de arquivo e devolve o conteúdo em texto (null se cancelar).
export function escolherArquivo(accept, limite = 1000000) {
  return new Promise((resolve, reject) => {
    const input = h("input", { type: "file", accept });
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (f.size > limite) return reject(new Error("Arquivo muito grande."));
      const bytes = new Uint8Array(await f.arrayBuffer());
      // Planilhas salvas pelo Excel em português costumam vir em Windows-1252.
      try {
        resolve(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } catch {
        resolve(new TextDecoder("windows-1252").decode(bytes));
      }
    });
    input.click();
  });
}

export const formatDate = (v) => {
  if (!v) return "—";
  const [a, m, d] = String(v).slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};
