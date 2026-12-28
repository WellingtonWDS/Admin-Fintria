import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { ARTIGOS, GRUPOS, TRILHA, buscar, grupoLiberado, trilhaDe } from "../../assets/js/shared/ajuda.js";

const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const main = ler("assets/js/main.js");
const modulos = ler("assets/js/ui/modulo.js");
const fonteDoModulo = (m) =>
  readdirSync(new URL(`../../assets/js/ui/${m}/`, import.meta.url))
    .map((f) => ler(`assets/js/ui/${m}/${f}`))
    .join("\n");

// A rota existe se a tela trata aquela página/seção (literal do link, chave de aba ou comparação).
function rotaExiste(rota) {
  const [pagina, mod, secao] = rota.replace(/^#\//, "").split("/");
  if (pagina === "ajuda" && mod) return ler("assets/js/ui/ajuda.js").includes(`=== "${mod}"`);
  if (pagina !== "m") return !mod && (pagina === "inicio" || main.includes(`pagina === "${pagina}"`));
  if (!new RegExp(`\\b${mod}: render`).test(modulos)) return false;
  if (!secao) return true;
  const fonte = fonteDoModulo(mod);
  return fonte.includes(`"${rota}"`) || fonte.includes(`["${secao}", "`) || fonte.includes(`=== "${secao}"`);
}

test("ajuda: toda rota citada nos artigos e na trilha existe", () => {
  for (const r of [...ARTIGOS, ...TRILHA].map((x) => x.rota)) assert.ok(rotaExiste(r), `rota inexistente: ${r}`);
  assert.equal(rotaExiste("#/m/tarefas/nao-existe"), false);
  assert.equal(rotaExiste("#/m/foo"), false);
  assert.equal(rotaExiste("#/ajuda/nao-existe"), false);
});

test("ajuda: todo módulo do catálogo tem artigo", () => {
  const dir = new URL("../../database/migrations/", import.meta.url);
  const sql = readdirSync(dir)
    .map((f) => readFileSync(new URL(f, dir), "utf8"))
    .join("\n");
  const chaves = [...sql.matchAll(/INSERT INTO adm_private\.modules[^;]*;/g)].flatMap((m) => [...m[0].matchAll(/\(\s*'([a-z_]+)',\s*'/g)].map((x) => x[1]));
  assert.ok(chaves.length >= 9);
  for (const k of chaves) {
    const g = GRUPOS.find((x) => x.modulo === k);
    assert.ok(g, `módulo sem grupo na Central: ${k}`);
    assert.ok(ARTIGOS.some((a) => a.grupo === g.chave), `módulo sem artigo: ${k}`);
  }
});

test("ajuda: artigos e trilha bem formados", () => {
  const ids = new Set(ARTIGOS.map((a) => a.id));
  assert.equal(ids.size, ARTIGOS.length, "id de artigo repetido");
  for (const a of ARTIGOS) {
    assert.ok(GRUPOS.some((g) => g.chave === a.grupo), a.id);
    assert.ok(a.titulo && a.caminho && a.resumo && a.passos.length, a.id);
    for (const d of a.duvidas) assert.equal(d.length, 2, a.id);
  }
  for (const p of TRILHA) assert.ok(ids.has(p.artigo), `passo ${p.id} aponta para artigo inexistente`);
  for (const g of GRUPOS) assert.ok(ARTIGOS.some((a) => a.grupo === g.chave), `grupo vazio: ${g.chave}`);
});

test("ajuda: busca ignora acento e maiúsculas e exige todas as palavras", () => {
  assert.ok(buscar("NOTIFICACAO").some((a) => a.id === "notificacoes-sino"));
  assert.ok(buscar("duas etapas").every((a) => /duas etapas/i.test(JSON.stringify(a))));
  assert.equal(buscar("xyzzy").length, 0);
  assert.equal(buscar("  ").length, ARTIGOS.length);
});

test("ajuda: trilha e destaque seguem o acesso", () => {
  const operador = { id: "u1", isAdmin: false, modules: [{ key: "tarefas", access: "write" }, { key: "crm", access: "read" }] };
  const ids = trilhaDe(operador).map((p) => p.id);
  assert.ok(ids.includes("senha") && ids.includes("fechar-dia"));
  assert.ok(!ids.includes("crm"), "CRM só leitura não pede cadastrar lead");
  assert.ok(!ids.includes("usuarios") && !ids.includes("empresas"));
  const admin = { id: "u2", isAdmin: true, modules: [{ key: "crm", access: "write" }] };
  assert.ok(trilhaDe(admin).some((p) => p.id === "usuarios"));
  assert.equal(grupoLiberado(GRUPOS.find((g) => g.chave === "tarefas"), operador), true);
  assert.equal(grupoLiberado(GRUPOS.find((g) => g.chave === "apoio"), operador), false);
  assert.equal(grupoLiberado(GRUPOS.find((g) => g.chave === "conta"), operador), true);
  assert.equal(grupoLiberado(GRUPOS.find((g) => g.chave === "usuarios"), operador), false);
});

test("ajuda: certificado só com a trilha toda feita, listando os tópicos da pessoa", async () => {
  const { certificadoDe } = await import("../../assets/js/shared/ajuda.js");
  const u = { id: "u1", isAdmin: false, modules: [{ key: "tarefas", access: "write" }] };
  const ids = trilhaDe(u).map((p) => p.id);
  assert.equal(certificadoDe(u, new Set(ids.slice(1))).completo, false);
  const c = certificadoDe(u, new Set([...ids, "passo-antigo"]));
  assert.equal(c.completo, true);
  assert.deepEqual(c.topicos, trilhaDe(u).map((p) => p.titulo));
  assert.ok(!c.topicos.includes("Cadastre usuários e perfis"));
});

test("quiz: uma pergunta por tema da trilha, alternativas válidas e 80% para passar", async () => {
  const { PERGUNTAS, montarQuiz, corrigir } = await import("../../assets/js/shared/quiz.js");
  const { TRILHA } = await import("../../assets/js/shared/ajuda.js");
  const ids = new Set(TRILHA.map((p) => p.id));
  for (const q of PERGUNTAS) {
    assert.ok(ids.has(q.tema), `tema sem passo na trilha: ${q.tema}`);
    assert.equal(q.erradas.length, 3, q.p);
    assert.equal(new Set([q.certa, ...q.erradas]).size, 4, `alternativas repetidas: ${q.p}`);
  }
  for (const p of TRILHA) assert.ok(PERGUNTAS.some((q) => q.tema === p.id), `passo sem pergunta: ${p.id}`);
  const u = { id: "u1", isAdmin: false, modules: [{ key: "tarefas", access: "write" }] };
  const quiz = montarQuiz(u);
  assert.deepEqual(quiz.map((q) => q.tema), trilhaDe(u).map((p) => p.id));
  for (const q of quiz) assert.ok(q.alternativas.includes(q.certa));
  const certas = quiz.map((q) => q.certa);
  assert.equal(corrigir(quiz, certas).aprovado, true);
  const n = quiz.length;
  const passaRaspando = Math.ceil(n * 0.8);
  assert.equal(corrigir(quiz, certas.map((c, i) => (i < passaRaspando ? c : "x"))).aprovado, true);
  assert.equal(corrigir(quiz, certas.map((c, i) => (i < passaRaspando - 1 ? c : "x"))).aprovado, false);
});

test("certificado: só com o quiz aprovado", async () => {
  const { certificadoDe } = await import("../../assets/js/shared/ajuda.js");
  const u = { id: "u1", isAdmin: false, modules: [] };
  const ids = trilhaDe(u).map((p) => p.id);
  assert.equal(certificadoDe(u, new Set(ids)).quiz, false);
  assert.equal(certificadoDe(u, new Set([...ids, "quiz"])).quiz, true);
});
