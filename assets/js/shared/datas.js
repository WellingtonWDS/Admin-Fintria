// Atalhos de data usados nos campos de data e nos filtros de período.
// Campo de uma data só: o atalho vira um dia. Filtro de período: vira um intervalo (de, até).
import { paraData, paraIso, somarDias } from "./tarefas.js";

// [chave, rótulo, sentido]: sentido = "passado" | "presente" | "futuro" (para mostrar só o que faz sentido).
export const ATALHOS_DATA = [
  ["ano_passado", "Último ano", "passado"],
  ["mes_passado", "Mês passado", "passado"],
  ["sete_atras", "7 dias atrás", "passado"],
  ["este_mes", "Este mês", "presente"],
  ["ontem", "Ontem", "passado"],
  ["hoje", "Hoje", "presente"],
  ["amanha", "Amanhã", "futuro"],
  ["sete_frente", "Daqui 7 dias", "futuro"],
  ["mes_que_vem", "Mês que vem", "futuro"],
  ["proximo_ano", "Próximo ano", "futuro"],
];

const inicioMes = (iso) => `${iso.slice(0, 8)}01`;
const fimMes = (iso) => {
  const [a, m] = iso.split("-").map(Number);
  return paraIso(new Date(Date.UTC(a, m, 0)));
};
// Soma meses mantendo o dia (31/01 + 1 mês = 28 ou 29/02).
export function somarMeses(iso, n) {
  const [a, m, d] = iso.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return paraIso(alvo);
}

// Atalhos que cabem num campo: sentido do campo "passado", "futuro" ou "ambos".
export function atalhosPara(sentido = "ambos") {
  return ATALHOS_DATA.filter(([, , s]) => sentido === "ambos" || s === "presente" || s === sentido);
}

// Um dia (campo de data única). Os atalhos de mês usam o mês completo: ponta "inicio" dá o
// dia 1º e ponta "fim" dá o último dia (para campos como validade, prazo e fim de contrato).
export function dataDoAtalho(chave, hoje, ponta = "inicio") {
  if (["mes_passado", "este_mes", "mes_que_vem"].includes(chave)) {
    const p = periodoDoAtalho(chave, hoje);
    return ponta === "fim" ? p.ate : p.de;
  }
  switch (chave) {
    case "ano_passado":
      return somarDias(hoje, -365);
    case "sete_atras":
      return somarDias(hoje, -7);
    case "ontem":
      return somarDias(hoje, -1);
    case "hoje":
      return hoje;
    case "amanha":
      return somarDias(hoje, 1);
    case "sete_frente":
      return somarDias(hoje, 7);
    case "proximo_ano":
      return somarDias(hoje, 365);
    default:
      throw new Error(`Atalho de data desconhecido: ${chave}`);
  }
}

// Um intervalo (filtro de período).
export function periodoDoAtalho(chave, hoje) {
  switch (chave) {
    case "ano_passado":
      return { de: somarDias(hoje, -365), ate: hoje };
    case "mes_passado": {
      const ref = somarMeses(inicioMes(hoje), -1);
      return { de: ref, ate: fimMes(ref) };
    }
    case "sete_atras":
      return { de: somarDias(hoje, -7), ate: hoje };
    case "este_mes":
      return { de: inicioMes(hoje), ate: fimMes(hoje) };
    case "ontem":
      return { de: somarDias(hoje, -1), ate: somarDias(hoje, -1) };
    case "hoje":
      return { de: hoje, ate: hoje };
    case "amanha":
      return { de: somarDias(hoje, 1), ate: somarDias(hoje, 1) };
    case "sete_frente":
      return { de: hoje, ate: somarDias(hoje, 7) };
    case "mes_que_vem": {
      const ref = somarMeses(inicioMes(hoje), 1);
      return { de: ref, ate: fimMes(ref) };
    }
    case "proximo_ano":
      return { de: inicioMes(hoje), ate: somarDias(hoje, 365) };
    default:
      throw new Error(`Atalho de data desconhecido: ${chave}`);
  }
}

// Qual atalho gera exatamente este intervalo (para mostrar o nome no filtro), ou null.
export function atalhoDoPeriodo(de, ate, hoje, sentido = "ambos") {
  return atalhosPara(sentido).find(([k]) => {
    const p = periodoDoAtalho(k, hoje);
    return p.de === de && p.ate === ate;
  })?.[0] || null;
}

export const dentroDe = (iso, min, max) => (!min || iso >= min) && (!max || iso <= max);
export const diaSemanaCurto = (iso) => ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][paraData(iso).getUTCDay()];
