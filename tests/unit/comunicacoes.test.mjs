import { test } from "node:test";
import assert from "node:assert/strict";
import { lerRemetente, validarEmailRecebido, ErroComunicacao } from "../../assets/js/shared/comunicacoes.js";
import { assinar, conferirAssinatura, destinoNaCaixa, enderecoRecebimento, motivoRecusa, n8nConfigurado } from "../../server/n8n.js";

const SEGREDO = "a".repeat(64);

test("lerRemetente: e-mail ou domínio", () => {
  assert.equal(lerRemetente(" Spam@Exemplo.com "), "spam@exemplo.com");
  assert.equal(lerRemetente("@exemplo.com.br"), "@exemplo.com.br");
  for (const ruim of ["", "exemplo.com", "a@b", "a b@c.com", null])
    assert.throws(() => lerRemetente(ruim), ErroComunicacao, String(ruim));
});

test("validarEmailRecebido: remetente com nome, cortes e anexos", () => {
  const v = validarEmailRecebido({
    from: "Maria <Maria@Cliente.com>",
    to: ["docs+padaria@fintria.com.br", "outro@x.com"],
    subject: "x".repeat(600),
    text: "corpo",
    messageId: "<abc@mail>",
    receivedAt: "2026-03-02T12:00:00Z",
    attachments: [{ name: "nota.pdf", url: "https://drive.google.com/file/d/1", size: "1234.4", mimeType: "application/pdf" }],
  });
  assert.equal(v.from, "maria@cliente.com");
  assert.equal(v.to, "docs+padaria@fintria.com.br, outro@x.com");
  assert.equal(v.subject.length, 500);
  assert.ok(v.subject.endsWith("…"));
  assert.equal(v.receivedAt, "2026-03-02T12:00:00.000Z");
  assert.deepEqual(v.attachments, [{ name: "nota.pdf", url: "https://drive.google.com/file/d/1", size: 1234, mimeType: "application/pdf" }]);

  const base = { from: "a@b.com", messageId: "1" };
  assert.deepEqual(validarEmailRecebido(base).attachments, []);
  assert.throws(() => validarEmailRecebido({ ...base, from: "sem-arroba" }), /Remetente/);
  assert.throws(() => validarEmailRecebido({ ...base, messageId: "" }), /messageId/);
  assert.throws(() => validarEmailRecebido({ ...base, receivedAt: "ontem" }), /Data/);
  assert.throws(() => validarEmailRecebido({ ...base, attachments: [{ url: "http://x.com/a" }] }), /Anexo 1/);
  assert.throws(() => validarEmailRecebido({ ...base, attachments: Array(51).fill({ url: "https://x.com" }) }), /até 50/);
});

test("assinatura: confere corpo, segredo e validade de 5 minutos", () => {
  const agora = 1_800_000_000_000;
  const t = agora / 1000;
  const corpo = '{"action":"ping"}';
  const cab = assinar(SEGREDO, corpo, t);
  assert.match(cab, /^t=\d+,v1=[0-9a-f]{64}$/);
  assert.equal(conferirAssinatura(SEGREDO, cab, corpo, agora), true);
  assert.equal(conferirAssinatura(SEGREDO, cab, corpo, agora + 299_000), true);
  assert.equal(conferirAssinatura(SEGREDO, cab, corpo, agora + 301_000), false);
  assert.equal(conferirAssinatura(SEGREDO, cab, corpo + " ", agora), false);
  // Motivo da recusa, para a mensagem de erro.
  assert.equal(motivoRecusa(SEGREDO, cab, [corpo], agora), null);
  assert.deepEqual(motivoRecusa(SEGREDO, cab, [corpo], agora + 400_000), { motivo: "vencida", diferenca: 400 });
  assert.deepEqual(motivoRecusa("outra-chave-com-32-caracteres-ok!", cab, [corpo], agora), { motivo: "chave" });
  assert.deepEqual(motivoRecusa(SEGREDO, "t=1,v1=", [corpo], agora), { motivo: "ausente" });
  assert.deepEqual(motivoRecusa(SEGREDO, undefined, [corpo], agora), { motivo: "ausente" });
  // Chave na Vercel com quebra de linha sobrando ainda confere com a do n8n.
  assert.equal(motivoRecusa(`${SEGREDO}\n`, cab, [corpo], agora), null);
  assert.equal(conferirAssinatura("b".repeat(64), cab, corpo, agora), false);
  assert.equal(conferirAssinatura(SEGREDO, undefined, corpo, agora), false);
  assert.equal(conferirAssinatura(SEGREDO, `t=${t},v1=xyz`, corpo, agora), false);
});

test("endereço de recebimento e chave da empresa", () => {
  const env = { INBOX_ADDRESS: "Docs@Fintria.com.br" };
  assert.equal(enderecoRecebimento(env, "padaria"), "docs+padaria@fintria.com.br");
  assert.equal(enderecoRecebimento({}, "padaria"), null);
  assert.equal(enderecoRecebimento(env, ""), null);
  const caixa = { INBOX_ADDRESS: " Docs@Fintria.com.br " };
  assert.deepEqual(destinoNaCaixa(caixa, "Fintria <docs+Padaria-Pao@fintria.com.br>, x@y.com"), { naCaixa: true, chave: "padaria-pao" });
  assert.deepEqual(destinoNaCaixa(caixa, ["x@y.com", "docs+clinica@fintria.com.br"]), { naCaixa: true, chave: "clinica" });
  assert.deepEqual(destinoNaCaixa(caixa, "docs@fintria.com.br"), { naCaixa: true, chave: null });
  // Fora da caixa: caixa pessoal, outro domínio, "+chave" de outro endereço, sem INBOX_ADDRESS.
  assert.deepEqual(destinoNaCaixa(caixa, ["pessoa@fintria.com.br"]), { naCaixa: false, chave: null });
  assert.deepEqual(destinoNaCaixa(caixa, "docs+padaria@outro.com.br, docs@fintria.com.br.evil.test"), { naCaixa: false, chave: null });
  assert.deepEqual(destinoNaCaixa(caixa, "vendas+promo@fintria.com.br"), { naCaixa: false, chave: null });
  assert.deepEqual(destinoNaCaixa({}, "docs@fintria.com.br"), { naCaixa: false, chave: null });
  assert.equal(n8nConfigurado({ N8N_SECRET: "curto" }), false);
  assert.equal(n8nConfigurado({ N8N_SECRET: SEGREDO }), true);
});
