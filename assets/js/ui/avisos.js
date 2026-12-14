// Avisos no navegador (Web Push) e instalação como aplicativo (PWA).
// O service worker (/sw.js) só mostra os avisos; nada é guardado em cache.
import { api } from "../api.js";

let instalacao = null; // evento beforeinstallprompt (Chrome/Edge), para instalar depois
const ouvintes = new Set();

export const suportaAvisos = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const instalado = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const podeInstalar = () => !!instalacao;
export const aoMudarInstalacao = (fn) => (ouvintes.add(fn), () => ouvintes.delete(fn));

// Chamado uma vez ao abrir o sistema.
export function iniciarAvisos() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    instalacao = e;
    for (const fn of ouvintes) fn();
  });
  window.addEventListener("appinstalled", () => {
    instalacao = null;
    for (const fn of ouvintes) fn();
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}

export async function instalar() {
  if (!instalacao) return false;
  instalacao.prompt();
  const { outcome } = await instalacao.userChoice;
  instalacao = null;
  for (const fn of ouvintes) fn();
  return outcome === "accepted";
}

const registro = async () => (await navigator.serviceWorker.getRegistration("/")) || navigator.serviceWorker.register("/sw.js");

export async function inscricaoAtual() {
  if (!suportaAvisos()) return null;
  try {
    return await (await registro()).pushManager.getSubscription();
  } catch {
    return null;
  }
}

// Situação neste aparelho: "ativo" | "inativo" | "bloqueado" | "instalar" (iPhone fora do app) | "sem-suporte".
export async function situacaoAvisos() {
  if (ehIphone() && !instalado() && !("PushManager" in window)) return "instalar";
  if (!suportaAvisos()) return ehIphone() && !instalado() ? "instalar" : "sem-suporte";
  if (Notification.permission === "denied") return "bloqueado";
  return (await inscricaoAtual()) && Notification.permission === "granted" ? "ativo" : "inativo";
}

function chaveBinaria(b64) {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// Pede a permissão, inscreve este navegador e avisa o sistema.
export async function ativarAvisos(publicKey) {
  if (!suportaAvisos()) throw new Error("Este navegador não recebe avisos. No iPhone, instale o Fintria na Tela de Início primeiro.");
  if (!publicKey) throw new Error("Os avisos no navegador ainda não foram configurados (chaves VAPID na Vercel).");
  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") throw new Error(permissao === "denied" ? "Os avisos foram bloqueados. Libere nas configurações do site, no navegador." : "Permissão não concedida.");
  const reg = await registro();
  await navigator.serviceWorker.ready;
  let s = await reg.pushManager.getSubscription();
  // Se a chave do servidor mudou, inscreve de novo.
  const atual = s?.options?.applicationServerKey;
  if (s && atual && btoaUrl(atual) !== publicKey) {
    await s.unsubscribe();
    s = null;
  }
  s ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBinaria(publicKey) });
  const j = s.toJSON();
  await api("/api/account", { action: "pushSubscribe", endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
}

function btoaUrl(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function desativarAvisos() {
  const s = await inscricaoAtual();
  if (s) {
    await api("/api/account", { action: "pushUnsubscribe", endpoint: s.endpoint });
    await s.unsubscribe().catch(() => {});
  }
}
