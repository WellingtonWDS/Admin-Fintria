// Apoio (validações, gerador de senha, cofre AES-256-GCM), exportação (CSV/XLSX) e relatórios.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gerarSenha, lerParticipantes, validarItemApoio, validarSenha } from "../../assets/js/shared/apoio.js";
import { csvTabela, gerarXlsx } from "../../assets/js/shared/planilha.js";
import { listarReaberturas, relatorioChecklists, relatorioTarefas } from "../../assets/js/shared/relatorios.js";
import { createVault } from "../../server/vault.js";

test("itens de apoio: anotação, ata e link", () => {
  assert.deepEqual(validarItemApoio({ kind: "nota", title: " Banco ", body: "x", pinned: 1 }), { kind: "nota", title: "Banco", body: "x", url: "", pinned: true, date: null, participants: [] });
  const ata = validarItemApoio({ kind: "ata", title: "Reunião", date: "2026-03-10", participants: "Ana, Bruno;\nAna" });
  assert.deepEqual([ata.date, ata.participants], ["2026-03-10", ["Ana", "Bruno"]]);
  assert.throws(() => validarItemApoio({ kind: "ata", title: "Sem data" }), /data/);
  assert.throws(() => validarItemApoio({ kind: "link", title: "Portal" }), /Informe endereço/);
  assert.throws(() => validarItemApoio({ kind: "link", title: "x", url: "javascript:alert(1)" }), /http/);
  assert.throws(() => validarItemApoio({ kind: "outro", title: "x" }), /Tipo/);
  assert.throws(() => validarItemApoio({ kind: "nota", title: "" }), /Informe título/);
  assert.deepEqual(lerParticipantes(["  a ", "", "a", "b"]), ["a", "b"]);
});

test("senhas: validação e gerador", () => {
  assert.throws(() => validarSenha({ title: "x" }, true), /Informe a senha/);
  assert.equal(validarSenha({ title: "x" }, false).secret, null);
  assert.throws(() => validarSenha({ title: "x", secret: "a".repeat(501) }, true), /500/);
  assert.equal(validarSenha({ title: "x", secret: "abc", restricted: "sim" }, true).restricted, true);
  const s = gerarSenha(16, (n) => new Uint8Array(randomBytes(n)));
  assert.equal(s.length, 16);
  assert.match(s, /[A-Z]/);
  assert.match(s, /[a-z]/);
  assert.match(s, /[2-9]/);
  assert.match(s, /[!@#$%*\-_+=?]/);
  assert.doesNotMatch(s, /[0O1lI]/);
});

test("cofre: cifra, confere o registro e aceita a chave anterior", () => {
  const k1 = randomBytes(32).toString("base64");
  const k2 = randomBytes(32).toString("base64");
  const v1 = createVault({ VAULT_KEY: k1 });
  const c = v1.cifrar("S3nh@ çãõ", "id-1");
  assert.match(c, /^[\w-]{8}:[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.notEqual(c, v1.cifrar("S3nh@ çãõ", "id-1"), "IV aleatório");
  assert.equal(v1.decifrar(c, "id-1"), "S3nh@ çãõ");
  assert.throws(() => v1.decifrar(c, "id-2"), /não confere/);
  const adulterado = c.slice(0, -2) + (c.endsWith("A") ? "BB" : "AA");
  assert.throws(() => v1.decifrar(adulterado, "id-1"), /não confere/);
  // Troca de chave: a anterior ainda abre; sem ela, mensagem clara.
  assert.equal(createVault({ VAULT_KEY: k2, VAULT_KEY_PREVIOUS: k1 }).decifrar(c, "id-1"), "S3nh@ çãõ");
  assert.throws(() => createVault({ VAULT_KEY: k2 }).decifrar(c, "id-1"), /outra chave/);
  assert.equal(createVault({}).configurado, false);
  assert.throws(() => createVault({}).cifrar("x", "id"), /VAULT_KEY/);
  assert.throws(() => createVault({ VAULT_KEY: "curta" }).cifrar("x", "id"), /inválida/);
});

test("CSV brasileiro e XLSX", () => {
  assert.equal(csvTabela([["Nome", "Valor"], ["=SOMA()", -28.5], ["a;b", 1234.567891234]]), '﻿Nome;Valor\r\n\'=SOMA();-28,5\r\n"a;b";1234,567891');
  const bytes = gerarXlsx([{ nome: "Prazos: empresa/total", linhas: [["Empresa", "Total"], ["Alfa & <B>", 3]] }, { nome: "Prazos: empresa/total", linhas: [] }]);
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const texto = new TextDecoder().decode(bytes);
  for (const parte of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet2.xml", "Alfa &amp; &lt;B&gt;", "<v>3</v>", 'name="Prazos  empresa total"', 'name="Prazos  empresa total 2"'])
    assert.ok(texto.includes(parte), parte);
});

test("relatório de prazos, reaberturas e checklists", () => {
  const item = (o) => ({ empresaId: "a", empresa: "Alfa", rotinaId: "r1", responsavel: "u1", situacao: "futura", data: "2026-03-10", feitaEm: null, ...o });
  const itens = [
    item({ situacao: "feita", feitaEm: "2026-03-11T02:30:00Z" }), // 23:30 do dia 10 em Brasília: no prazo
    item({ situacao: "feita", feitaEm: "2026-03-11T13:00:00Z" }), // dia 11: com atraso
    item({ situacao: "atrasada" }),
    item({ situacao: "futura", data: "2026-03-20" }),
    item({ empresaId: "b", empresa: "Beta", rotinaId: "r2", responsavel: null, situacao: "feita", feitaEm: "2026-03-09T12:00:00Z" }),
  ];
  const pessoas = new Map([["u1", "Ana"]]);
  const r = relatorioTarefas(itens, [{ c: "a", r: "r1", k: "2026-03-10" }], pessoas);
  assert.deepEqual(
    [r.total.total, r.total.feitas, r.total.noPrazo, r.total.comAtraso, r.total.atrasadas, r.total.pendentes, r.total.reaberturas],
    [5, 3, 2, 1, 1, 1, 1],
  );
  assert.equal(r.total.pctNoPrazo, 50);
  assert.deepEqual(r.porPessoa.map((p) => [p.nome, p.total, p.reaberturas]), [["Ana", 4, 1], ["Sem responsável", 1, 0]]);
  assert.equal(r.porEmpresa.find((e) => e.id === "a").reaberturas, 1);

  const empresas = [{ id: "a", name: "Alfa", status: "ativa", routines: [{ id: "r1", nome: "Conciliar" }] }];
  assert.deepEqual(listarReaberturas([{ c: "a", r: "r1", k: "2026-03-10", reason: "x", by: "Bia", at: "t" }, { c: "z", r: "r1" }], empresas).map((x) => [x.empresa, x.tarefa]), [["Alfa", "Conciliar"]]);

  const ck = relatorioChecklists(
    [
      { companyId: "a", nome: "Banco", feitoEm: "t", prazo: "2026-03-01" },
      { companyId: "a", nome: "Certificado", feitoEm: null, prazo: "2026-03-05", responsavel: "u1" },
      { companyId: "a", nome: "Cadastros", feitoEm: null, prazo: null },
    ],
    empresas,
    pessoas,
    "2026-03-10",
  );
  assert.deepEqual([ck.porEmpresa[0].feitos, ck.porEmpresa[0].abertos, ck.porEmpresa[0].vencidos], [1, 2, 1]);
  assert.deepEqual(ck.abertos.map((i) => [i.item, i.vencido, i.responsavel]), [["Certificado", true, "Ana"], ["Cadastros", false, "Sem responsável"]]);
});
