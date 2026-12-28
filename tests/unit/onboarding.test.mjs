import { test } from "node:test";
import assert from "node:assert/strict";
import { itensDe, passoDoItem, validarOnboarding } from "../../assets/js/shared/onboarding.js";
import { certificadoDe, trilhaDe } from "../../assets/js/shared/ajuda.js";
import { corrigir, montarQuiz } from "../../assets/js/shared/quiz.js";

const PERFIL = "11111111-2222-3333-4444-555555555555";
const item = (x = {}) => ({ id: "abc123", titulo: "Ler o documento", descricao: "", link: "", perfis: [], perguntas: [], ...x });
const pergunta = (x = {}) => ({ pergunta: "Qual é a certa?", alternativas: ["Esta", "Outra", "Mais uma"], correta: 0, ...x });

test("onboarding: valida e limpa os itens", () => {
  const doc = validarOnboarding({ itens: [item({ titulo: "  Ler o documento  ", link: "https://exemplo.com/doc", perfis: [PERFIL.toUpperCase()], perguntas: [pergunta()] })] });
  assert.equal(doc.itens[0].titulo, "Ler o documento");
  assert.deepEqual(doc.itens[0].perfis, [PERFIL]);
  assert.deepEqual(validarOnboarding({ itens: [] }), { itens: [] });
});

test("onboarding: recusa dados inválidos", () => {
  const falha = (doc, msg) => assert.throws(() => validarOnboarding(doc), msg);
  falha(null, /inválida/);
  falha({ itens: Array.from({ length: 51 }, (_, i) => item({ id: `i${i}` })) }, /Até 50/);
  falha({ itens: [item({ titulo: " " })] }, /título/);
  falha({ itens: [item(), item()] }, /identificador/);
  falha({ itens: [item({ link: "javascript:alert(1)" })] }, /https/);
  falha({ itens: [item({ perfis: ["admin"] })] }, /perfis/);
  falha({ itens: [item({ perguntas: Array.from({ length: 6 }, () => pergunta()) })] }, /até 5/);
  falha({ itens: [item({ perguntas: [pergunta({ alternativas: ["a", "b"] })] })] }, /3 ou 4/);
  falha({ itens: [item({ perguntas: [pergunta({ alternativas: ["a", "a", "b"] })] })] }, /repetidas/);
  falha({ itens: [item({ perguntas: [pergunta({ correta: -1 })] })] }, /correta/);
  falha({ itens: [item({ perguntas: [pergunta({ pergunta: "" })] })] }, /enunciado/);
});

test("onboarding: itens por perfil, quiz e certificado", () => {
  const doc = { itens: [item({ id: "todos", perguntas: [pergunta()] }), item({ id: "comercial", perfis: [PERFIL] }), item({ id: "outro", perfis: ["99999999-2222-3333-4444-555555555555"] })] };
  assert.deepEqual(itensDe(doc, PERFIL).map((i) => i.id), ["todos", "comercial"]);
  assert.deepEqual(itensDe(doc, null).map((i) => i.id), ["todos"]);

  const u = { id: "u1", isAdmin: false, modules: [] };
  const meus = itensDe(doc, PERFIL);
  const quiz = montarQuiz(u, Math.random, meus);
  // Uma pergunta por passo do sistema, mais uma do item que tem pergunta.
  assert.equal(quiz.length, trilhaDe(u).length + 1);
  const daFintria = quiz.at(-1);
  assert.equal(daFintria.tema, "fintria-todos");
  assert.equal(daFintria.certa, "Esta");
  assert.equal(corrigir(quiz, quiz.map((q) => q.certa)).aprovado, true);

  const extras = meus.map((it) => ({ id: passoDoItem(it), titulo: it.titulo }));
  const sistema = trilhaDe(u).map((p) => p.id);
  assert.equal(certificadoDe(u, new Set(sistema), extras).completo, false);
  const c = certificadoDe(u, new Set([...sistema, "fintria-todos", "fintria-comercial"]), extras);
  assert.equal(c.completo, true);
  assert.equal(c.topicos.length, sistema.length + 2);
  // O passo cabe na regra da migração 045.
  assert.match(passoDoItem({ id: "abc12345" }), /^[a-z0-9-]{1,40}$/);
});
