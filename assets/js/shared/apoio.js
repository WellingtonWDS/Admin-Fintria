// Apoio: anotações, atas de reunião, links e senhas salvas (validação comum ao navegador e ao servidor).
import { urlSegura } from "./empresas.js";
import { isoValida } from "./tarefas.js";

export const TIPOS_APOIO = [
  ["nota", "Anotação"],
  ["ata", "Ata de reunião"],
  ["link", "Link"],
];
export const SENHA_MAX = 500;

class ErroApoio extends Error {}
const falha = (m) => {
  throw new ErroApoio(m);
};
function texto(v, max, rotulo, obrigatorio = false) {
  if (v !== null && v !== undefined && typeof v !== "string") falha(`${rotulo}: valor inválido.`);
  const t = (v || "").trim();
  if (obrigatorio && !t) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (t.length > max) falha(`${rotulo}: até ${max} caracteres.`);
  return t;
}
function endereco(v, rotulo, obrigatorio = false) {
  const u = urlSegura(v);
  if (u === null) falha(`${rotulo}: informe um endereço começando com http:// ou https://.`);
  if (obrigatorio && !u) falha(`Informe ${rotulo.toLowerCase()}.`);
  if (u.length > 1000) falha(`${rotulo}: endereço muito longo.`);
  return u;
}

// Participantes: lista ou texto separado por vírgula / quebra de linha.
export function lerParticipantes(v) {
  const lista = Array.isArray(v) ? v : String(v ?? "").split(/[,;\n]/);
  return [...new Set(lista.map((p) => String(p ?? "").trim()).filter(Boolean))];
}

export function validarItemApoio(v) {
  if (!v || typeof v !== "object") falha("Dados inválidos.");
  const kind = TIPOS_APOIO.some(([k]) => k === v.kind) ? v.kind : falha("Tipo inválido.");
  const out = {
    kind,
    title: texto(v.title, 160, kind === "ata" ? "Assunto" : "Título", true),
    body: texto(v.body, 20000, kind === "ata" ? "Texto da ata" : "Texto"),
    url: endereco(v.url, kind === "ata" ? "Link do arquivo" : "Endereço", kind === "link"),
    pinned: !!v.pinned,
    date: null,
    participants: [],
  };
  if (kind === "ata") {
    if (!isoValida(v.date)) falha("Informe a data da reunião.");
    out.date = v.date;
    out.participants = lerParticipantes(v.participants);
    if (out.participants.length > 30) falha("Participantes: até 30 nomes.");
    if (out.participants.some((p) => p.length > 120)) falha("Participantes: nomes de até 120 caracteres.");
  }
  return out;
}

// secret: obrigatório ao criar; na edição, vazio mantém a senha atual.
export function validarSenha(v, criando) {
  if (!v || typeof v !== "object") falha("Dados inválidos.");
  const secret = typeof v.secret === "string" ? v.secret : v.secret === null || v.secret === undefined ? "" : falha("Senha: valor inválido.");
  if (criando && !secret) falha("Informe a senha.");
  if (secret.length > SENHA_MAX) falha(`Senha: até ${SENHA_MAX} caracteres.`);
  return {
    title: texto(v.title, 160, "Nome do acesso", true),
    url: endereco(v.url, "Endereço"),
    login: texto(v.login, 200, "Usuário"),
    notes: texto(v.notes, 1000, "Observação"),
    restricted: !!v.restricted,
    secret: secret || null,
  };
}

// Gerador de senha forte (sem caracteres ambíguos). aleatorio(n) devolve n inteiros de 0 a 255.
const GRUPOS = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%*-_+=?"];
export function gerarSenha(tamanho = 16, aleatorio) {
  const todos = GRUPOS.join("");
  const escolher = (conj, b) => conj[b % conj.length];
  const bytes = aleatorio(tamanho * 2);
  const chars = GRUPOS.map((g, i) => escolher(g, bytes[i]));
  for (let i = chars.length; i < tamanho; i++) chars.push(escolher(todos, bytes[i]));
  // Embaralha (Fisher–Yates) com os bytes restantes.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[tamanho + i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export { ErroApoio };
