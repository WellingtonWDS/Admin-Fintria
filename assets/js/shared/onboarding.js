// Trilha da Fintria: o que todo funcionário deve fazer fora do sistema (manual, PLR, políticas...).
// O administrador cadastra os itens (migração 048); o progresso fica nos passos "fintria-<id>".
import { linkOpcional } from "./tarefas.js";

export const MAX_ITENS = 50;
export const MAX_PERGUNTAS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const novoIdItem = () => Math.random().toString(36).slice(2, 10);
export const passoDoItem = (item) => `fintria-${item.id}`;

const erro = (m) => {
  throw new Error(m);
};
function texto(v, max, rotulo, obrigatorio) {
  if (v !== undefined && v !== null && typeof v !== "string") erro(`${rotulo}: valor inválido.`);
  const t = (v || "").trim();
  if (obrigatorio && !t) erro(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) erro(`${rotulo}: até ${max} caracteres.`);
  return t;
}

function pergunta(q, nome, n) {
  const rotulo = `${nome}, pergunta ${n}`;
  if (!q || typeof q !== "object") erro(`${rotulo}: inválida.`);
  const enunciado = texto(q.pergunta, 300, `${rotulo}: enunciado`, true);
  if (!Array.isArray(q.alternativas) || q.alternativas.length < 3 || q.alternativas.length > 4) erro(`${rotulo}: informe 3 ou 4 alternativas.`);
  const alternativas = q.alternativas.map((a, i) => texto(a, 200, `${rotulo}: alternativa ${i + 1}`, true));
  if (new Set(alternativas).size !== alternativas.length) erro(`${rotulo}: há alternativas repetidas.`);
  if (!Number.isInteger(q.correta) || q.correta < 0 || q.correta >= alternativas.length) erro(`${rotulo}: marque a alternativa correta.`);
  return { pergunta: enunciado, alternativas, correta: q.correta };
}

// Confere e limpa o documento antes de gravar. Lança Error com a mensagem para o usuário.
export function validarOnboarding(doc) {
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.itens)) erro("Trilha da Fintria inválida.");
  if (doc.itens.length > MAX_ITENS) erro(`Até ${MAX_ITENS} itens.`);
  const ids = new Set();
  const itens = doc.itens.map((it, i) => {
    if (!it || typeof it !== "object") erro(`Item ${i + 1}: inválido.`);
    if (typeof it.id !== "string" || !/^[a-z0-9]{1,12}$/.test(it.id) || ids.has(it.id)) erro(`Item ${i + 1}: identificador inválido.`);
    ids.add(it.id);
    const titulo = texto(it.titulo, 120, `Item ${i + 1}: título`, true);
    const perfis = it.perfis ?? [];
    if (!Array.isArray(perfis) || perfis.length > 50 || !perfis.every((p) => typeof p === "string" && UUID.test(p))) erro(`${titulo}: perfis inválidos.`);
    const perguntas = it.perguntas ?? [];
    if (!Array.isArray(perguntas) || perguntas.length > MAX_PERGUNTAS) erro(`${titulo}: até ${MAX_PERGUNTAS} perguntas.`);
    return {
      id: it.id,
      titulo,
      descricao: texto(it.descricao, 400, `${titulo}: descrição`, false),
      link: linkOpcional(it.link, `${titulo}: link`),
      perfis: [...new Set(perfis.map((p) => p.toLowerCase()))],
      perguntas: perguntas.map((q, n) => pergunta(q, titulo, n + 1)),
    };
  });
  return { itens };
}

// Itens que valem para a pessoa: os de todos e os do perfil dela.
export const itensDe = (doc, profileId) => (doc?.itens || []).filter((it) => !it.perfis?.length || it.perfis.includes(profileId));
