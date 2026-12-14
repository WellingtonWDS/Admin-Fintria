// Lembretes de tempo: texto de cada aviso e envio aos aparelhos (Web Push).
import { formatarDuracao } from "../assets/js/shared/tempo.js";
import { enviarPush } from "./webpush.js";

const primeiro = (nome) => String(nome || "").trim().split(/\s+/)[0] || "";

// item: { kind, name, data } (de int_reminders_take). Links relativos: o aviso abre o sistema.
export function mensagemLembrete(item) {
  const d = item.data || {};
  if (item.kind === "cronometro_longo")
    return {
      title: `Cronômetro ligado há mais de ${d.hours} h`,
      body: `Ainda está em ${d.company}? Se parou, pause ou troque de empresa.`,
      url: "/#/inicio",
      tag: "cronometro-longo",
    };
  if (item.kind === "sem_cronometro")
    return {
      title: "Nenhum cronômetro ligado",
      body: `${primeiro(item.name)}, faz ${d.minutes} min que nada está sendo contado. Em qual empresa você está?`,
      url: "/#/inicio",
      tag: "sem-cronometro",
    };
  if (item.kind === "fechar_dia")
    return {
      title: "Hora de fechar o dia",
      body: `Hoje você registrou ${formatarDuracao(d.registered)} de ${formatarDuracao(d.daily)}. Confira as sugestões e lance o que faltou.`,
      url: "/#/m/tarefas/fechar",
      tag: "fechar-dia",
    };
  return { title: "Fintria", body: "", url: "/", tag: "fintria" };
}

// Envia uma mensagem a vários aparelhos. Devolve os resultados para int_push_results/push_results.
export async function enviarParaAparelhos(inscricoes, mensagem, env, opcoes) {
  return Promise.all(inscricoes.map(async (s) => ({ id: s.id, ...(await enviarPush(s, mensagem, env, opcoes)) })));
}
