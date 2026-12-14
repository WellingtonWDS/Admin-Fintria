// Cronômetro: estado compartilhado entre o indicador do menu e o ambiente da empresa.
// Os horários são do servidor; aqui só se conta o tempo na tela entre uma consulta e outra.
import { api } from "../api.js";
import { toast } from "../dom.js";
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

// Ao entrar no ambiente da empresa: inicia sozinho se configurado e não houver sessão aberta.
export async function iniciarAoEntrar(empresaId) {
  const d = atual || (await atualizarCronometro());
  if (!d?.canEdit || !d.settings?.startOnEnter || d.session) return;
  try {
    await acaoCronometro("start", { company: empresaId });
    toast("Cronômetro iniciado nesta empresa.");
  } catch {}
}
