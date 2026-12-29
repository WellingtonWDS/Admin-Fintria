// Saúde do sistema: quando cada fluxo do n8n deveria ter rodado, e se está atrasado.
// Os horários seguem os gatilhos dos fluxos em n8n/ (dias úteis = segunda a sexta, hora de Brasília).
import { partesBrasil } from "./tempo.js";

const MIN = 60_000;

// regra(agora, ultima) → true quando a ausência de execução é sinal de problema.
export const FLUXOS = [
  { acao: "flush", nome: "4 · Reenviar avisos", quando: "A cada 15 minutos", regra: (p, idade) => idade > 45 * MIN },
  { acao: "reminders", nome: "5 · Lembretes de tempo", quando: "A cada 15 minutos, das 7h às 21h, em dias úteis", regra: (p, idade) => p.util && p.h >= 8 && p.h <= 21 && idade > 45 * MIN },
  { acao: "digest", nome: "2 · Resumo diário", quando: "Às 7h30, em dias úteis", regra: (p, idade, ultima) => p.util && p.h >= 8 && (!ultima || partesBrasil(ultima).data !== p.data) },
  { acao: "driveJobs", nome: "7 · Pasta do cliente", quando: "De hora em hora, das 8h às 18h, em dias úteis", regra: (p, idade) => p.util && p.h >= 9 && p.h <= 19 && idade > 2 * 60 * MIN },
  { acao: "communication", nome: "3 · Caixa de recebimento", quando: "Quando chega e-mail na caixa" },
  { acao: "lead", nome: "6 · Formulário de contato", quando: "Quando alguém preenche o formulário do site" },
];

export function situacaoFluxos(heartbeats, agora) {
  const d = new Date(agora);
  const { data, hora } = partesBrasil(d);
  const dia = new Date(`${data}T12:00:00Z`).getUTCDay();
  const p = { data, h: Number(hora.slice(0, 2)), util: dia >= 1 && dia <= 5 };
  return FLUXOS.map((f) => {
    const ultima = heartbeats?.[f.acao] || null;
    const idade = ultima ? d - new Date(ultima) : Infinity;
    return { ...f, ultima, atrasado: f.regra ? f.regra(p, idade, ultima) : false };
  });
}

export const migracoesFaltando = (esperadas, aplicadas) => esperadas.filter((m) => !aplicadas.includes(m));

// Alertas do sino: fluxo agendado parado (só os que já rodaram alguma vez: fluxo nunca ligado não é
// "parado") e fila de avisos travada. [{key, title}]
export function alertasDoSistema(saude, agora) {
  const alertas = situacaoFluxos(saude?.heartbeats, agora)
    .filter((f) => f.atrasado && f.ultima)
    .map((f) => ({ key: `fluxo:${f.acao}`, title: `Fluxo do n8n parado: ${f.nome}` }));
  if (saude?.outbox?.stuck > 0) alertas.push({ key: "fila:avisos", title: `Fila de avisos travada (${saude.outbox.stuck} esperando há mais de 30 minutos)` });
  return alertas;
}
