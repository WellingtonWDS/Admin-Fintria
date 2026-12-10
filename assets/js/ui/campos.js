// Campos numéricos no formato brasileiro (vírgula decimal) e de tempo (h:mm).
import { h } from "../dom.js";

export function lerNumero(texto) {
  if (typeof texto === "number") return texto;
  let t = String(texto ?? "").trim().replace(/\s|R\$|%/g, "");
  if (!t) return null;
  // Vírgula é decimal; ponto só é decimal quando não está no formato de milhar (1.000 ou 12.500.000).
  if (t.includes(",") || /^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

export function mostrarNumero(n, casas = 2) {
  if (n === null || n === undefined || n === "") return "";
  return Number(n).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

// "1:30", "1,5" ou "90min" → minutos.
export function lerTempo(texto) {
  const t = String(texto ?? "").trim().toLowerCase();
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d+):([0-5]?\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = t.match(/^(\d+)\s*min$/))) return Number(m[1]);
  const n = lerNumero(t.replace(/h$/, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 60) : NaN;
}
export function mostrarTempo(min) {
  if (min === null || min === undefined) return "";
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function base({ valor, mostrar, ler, aoMudar, nulo = false, desabilitado, classe = "", ...attrs }) {
  const input = h("input", { class: `input ${classe}`, type: "text", value: mostrar(valor), disabled: desabilitado, autocomplete: "off", ...attrs });
  input.addEventListener("input", () => {
    const v = ler(input.value);
    const invalido = Number.isNaN(v) || (v === null && !nulo);
    input.classList.toggle("invalid", invalido && input.value.trim() !== "");
    if (!invalido || (v === null && nulo)) aoMudar(v);
  });
  input.addEventListener("blur", () => {
    const v = ler(input.value);
    if (!Number.isNaN(v) && (v !== null || nulo)) input.value = mostrar(v);
  });
  return input;
}

export const campoNumero = ({ casas = 2, ...o }) =>
  base({ ...o, mostrar: (v) => mostrarNumero(v, casas), ler: lerNumero, inputmode: "decimal", classe: `num ${o.classe || ""}` });
export const campoTempo = (o) =>
  base({ ...o, mostrar: mostrarTempo, ler: lerTempo, inputmode: "decimal", classe: `num tempo ${o.classe || ""}`, placeholder: o.placeholder ?? "0:00", title: "Horas no formato h:mm (ex.: 1:30) ou decimal (1,5)" });

export function campoTexto({ valor, aoMudar, desabilitado, ...attrs }) {
  const input = h("input", { class: "input", type: "text", value: valor ?? "", disabled: desabilitado, ...attrs });
  input.addEventListener("input", () => aoMudar(input.value));
  return input;
}

export function campoSelect({ valor, opcoes, aoMudar, desabilitado, ...attrs }) {
  const s = h("select", { class: "input", disabled: desabilitado, ...attrs }, opcoes.map(([v, t]) => h("option", { value: v, selected: String(v) === String(valor) }, t)));
  s.addEventListener("change", () => aoMudar(s.value));
  return s;
}

export const rotulo = (texto, campo, dica) => h("label", { class: "field" }, h("span", {}, texto), campo, dica ? h("span", { class: "hint" }, dica) : null);
