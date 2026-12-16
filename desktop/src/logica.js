// Regras do Fintria Tempo sem dependência da tela nem do Tauri (testadas em tests/unit).
//
// Sem internet, o aplicativo segue contando localmente:
//   o.local  — cronômetro local {company, companyName, routine, key, taskName, inicio}
//              (inicio = null: pausado);
//   o.fila   — períodos fechados, a enviar ({id, company, routine?, key?, start, end});
//   o.fechar — {id, at}: o cronômetro que estava aberto no servidor foi parado (ou trocado)
//              sem internet nesse horário.
// Quando a conexão volta, tudo vai em {action:"sync"} e o servidor só aceita a parte livre.

export const iso = (ms) => new Date(ms).toISOString();
export const vazio = () => ({ local: null, fila: [], fechar: null });

// Período fechado do cronômetro local, até "fim" (menos de 1 minuto é descartado pelo servidor).
function periodo(l, fim, novoId) {
  if (l?.inicio === null || l?.inicio === undefined || fim - l.inicio < 1000) return null;
  return { id: novoId(), company: l.company, ...(l.routine ? { routine: l.routine, key: l.key } : {}), start: iso(l.inicio), end: iso(fim) };
}

// O cronômetro do servidor passa a ser contado localmente: registra quando ele foi parado.
// fim: até quando conta (agora, o início da pausa ou o início do tempo sem uso).
function assumir(o, sessao, fim, agora) {
  if (o.local || !sessao || (o.fechar && o.fechar.id === sessao.id)) return o;
  const pausado = !!sessao.pausedSince;
  const ate = pausado ? Math.min(Date.parse(sessao.pausedSince), fim) : fim;
  return {
    ...o,
    fechar: { id: sessao.id, at: iso(ate) },
    local: { company: sessao.companyId, companyName: sessao.companyName, routine: sessao.routineId || null, key: sessao.dueKey || null, taskName: sessao.taskName || null, inicio: pausado ? null : agora },
  };
}

export class ErroLocal extends Error {}

// Ação do cronômetro sem internet. alvo: {company, companyName, routine?, key?, taskName?}.
export function aplicarOffline(estado, sessao, op, alvo, agora, novoId) {
  let o = assumir({ local: estado.local ? { ...estado.local } : null, fila: [...estado.fila], fechar: estado.fechar }, sessao, agora, agora);
  const l = o.local;
  const fechar = () => {
    const p = periodo(l, agora, novoId);
    if (p) o.fila.push(p);
  };
  if (op === "start" || op === "switch") {
    if (!alvo?.company) throw new ErroLocal("Escolha a empresa.");
    fechar();
    o.local = { company: alvo.company, companyName: alvo.companyName || "", routine: alvo.routine || null, key: alvo.routine ? alvo.key : null, taskName: alvo.taskName || null, inicio: agora };
  } else if (!l) {
    throw new ErroLocal("Nenhum cronômetro aberto.");
  } else if (op === "pause") {
    if (l.inicio === null) throw new ErroLocal("O cronômetro já está pausado.");
    fechar();
    o.local = { ...l, inicio: null };
  } else if (op === "resume") {
    if (l.inicio !== null) throw new ErroLocal("O cronômetro não está pausado.");
    o.local = { ...l, inicio: agora };
  } else if (op === "stop") {
    fechar();
    o.local = null;
  } else throw new ErroLocal("Ação inválida.");
  return o;
}

// Tempo sem uso descartado (desde → agora). parar: não volta a contar.
export function descartarOciosoOffline(estado, sessao, desde, agora, parar, novoId) {
  let o = assumir({ local: estado.local ? { ...estado.local } : null, fila: [...estado.fila], fechar: estado.fechar }, sessao, desde, agora);
  const l = o.local;
  if (!l || l.inicio === null) return o;
  if (l.inicio < desde) {
    const p = periodo(l, desde, novoId);
    if (p) o.fila.push(p);
  }
  o.local = parar ? null : { ...l, inicio: agora };
  return o;
}

// O que enviar quando a conexão volta. O cronômetro local que ainda corre vai como período até
// agora e é reaberto no servidor logo depois (reabrir). Pausado sem internet, fica parado.
export function pacoteSync(estado, agora, novoId) {
  const items = [...estado.fila];
  const l = estado.local;
  let reabrir = null;
  if (l && l.inicio !== null) {
    const p = periodo(l, agora, novoId);
    if (p) items.push(p);
    reabrir = { company: l.company, companyName: l.companyName, routine: l.routine, key: l.key, taskName: l.taskName };
  }
  return { items, close: estado.fechar, reabrir, parado: l && l.inicio === null ? l : null };
}

export const temPendencia = (estado) => !!(estado.local || estado.fila.length || estado.fechar);

// Resumo das respostas do servidor para avisar a pessoa.
export function resumoSync(resultados) {
  const descartado = resultados.filter((r) => r.status === "sobreposto" || r.status === "parcial").length;
  const recusado = resultados.filter((r) => r.status === "invalido" || r.status === "sem_empresa").length;
  const partes = [];
  if (descartado) partes.push(descartado === 1 ? "1 período coincidia com tempo já registrado (só a parte livre entrou)" : `${descartado} períodos coincidiam com tempo já registrado (só a parte livre entrou)`);
  if (recusado) partes.push(recusado === 1 ? "1 período não pôde ser registrado (empresa fora da sua equipe ou horário inválido)" : `${recusado} períodos não puderam ser registrados`);
  return partes.join("; ");
}

// --------------------------------------------------------------- empresa pela janela ---
export function normalizar(t) {
  return String(t || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
const SUFIXOS = /\b(ltda|me|epp|eireli|sa|s a|ss|limitada|cia|mei)\b/g;
export const chaveEmpresa = (nome) => normalizar(nome).replace(SUFIXOS, " ").replace(/\s+/g, " ").trim();

// Empresa cujo nome aparece no título da janela em uso (a de nome mais longo, se houver mais
// de uma). Nomes com menos de 4 letras não contam.
export function sugerirEmpresa(titulo, empresas, atualId) {
  const t = ` ${normalizar(titulo)} `;
  let melhor = null;
  for (const e of empresas) {
    const k = chaveEmpresa(e.nome);
    if (k.length < 4 || !t.includes(` ${k} `)) continue;
    if (!melhor || k.length > melhor.k.length) melhor = { e, k };
  }
  return melhor && melhor.e.id !== atualId ? melhor.e : null;
}

// ----------------------------------------------------------------------- formatos ---
export function formatarTempo(segundos) {
  const s = Math.max(0, Math.floor(segundos));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
export const horaCurta = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
