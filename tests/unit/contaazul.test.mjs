import { test } from "node:test";
import assert from "node:assert/strict";
import { contratoParaContaAzul, parcelaDoCa, pessoaParaContaAzul, primeiroVencimento, resumoDoLancamento, validarConfig } from "../../assets/js/shared/contaazul.js";

const cfg = { serviceId: "3f1c2b9a-0000-4000-8000-000000000001", serviceName: "BPO Financeiro", paymentType: "BOLETO_BANCARIO" };
const info = {
  id: "c1", number: 7, status: "assinado", currentAmount: 1250.5, link: null,
  doc: { client: { kind: "pj", document: "11.222.333/0001-81", legalName: "Padaria Exemplo Ltda", tradeName: "Padaria Exemplo", email: "fin@padaria.test", address: { cep: "80000-000", street: "Rua A", number: "10", city: "Curitiba", state: "PR" } },
    terms: { billing: "mensal", monthly: 1200, startDate: "2027-01-15", dueDay: 10, termMonths: 12 } },
};

test("conta azul: primeiro vencimento no dia escolhido a partir do início", () => {
  assert.equal(primeiroVencimento("2027-01-15", 10), "2027-02-10");
  assert.equal(primeiroVencimento("2027-01-05", 10), "2027-01-10");
  assert.equal(primeiroVencimento("2027-01-10", 10), "2027-01-10");
  assert.equal(primeiroVencimento("2027-01-31", 31), "2027-01-31");
  assert.equal(primeiroVencimento("2027-02-01", 31), "2027-02-28");
  assert.equal(primeiroVencimento("2027-12-20", 5), "2028-01-05");
});

test("conta azul: configuração exige serviço e forma de pagamento", () => {
  assert.throws(() => validarConfig({ paymentType: "BOLETO_BANCARIO" }), /serviço/);
  assert.throws(() => validarConfig({ serviceId: cfg.serviceId, paymentType: "FIADO" }), /forma de pagamento/);
  assert.equal(validarConfig({ ...cfg, accountId: "x/../y" }).accountId, "", "id fora do formato é descartado");
});

test("conta azul: resumo confere o contrato e monta o contrato recorrente", () => {
  const r = resumoDoLancamento(info, cfg);
  assert.deepEqual(r.problemas, []);
  assert.equal(r.valor, 1250.5, "usa a mensalidade em vigor, já reajustada");
  assert.equal(r.fim, "2028-01-14");
  assert.deepEqual(r.avisos, []);
  assert.match(resumoDoLancamento({ ...info, today: "2027-03-01" }, cfg).avisos[0], /10\/02\/2027\) já passou/);
  const corpo = contratoParaContaAzul(r, "pessoa-1", 31);
  assert.equal(corpo.id_cliente, "pessoa-1");
  assert.deepEqual(corpo.itens, [{ id: cfg.serviceId, quantidade: 1, valor: 1250.5, descricao: "Mensalidade — contrato nº 7" }]);
  assert.deepEqual(corpo.condicao_pagamento, { tipo_pagamento: "BOLETO_BANCARIO", dia_vencimento: 10, primeira_data_vencimento: "2027-02-10" });
  assert.equal(corpo.termos.numero, 31);
  assert.equal(corpo.termos.tipo_frequencia, "MENSAL");
  assert.equal(corpo.id_categoria, undefined);

  const ruim = resumoDoLancamento({ ...info, status: "enviado", link: { caContractId: "x" }, doc: { client: { document: "" }, terms: { billing: "projeto" } } }, {});
  assert.equal(ruim.problemas.length, 7, ruim.problemas.join(" | "));
});

test("conta azul: cliente novo e parcela recebida", () => {
  const p = pessoaParaContaAzul(info.doc);
  assert.equal(p.cnpj, "11222333000181");
  assert.equal(p.tipo_pessoa, "Jurídica");
  assert.deepEqual(p.perfis, [{ tipo_perfil: "Cliente" }]);
  assert.equal(pessoaParaContaAzul({ client: { document: "123.456.789-09", legalName: "Ana" } }).cpf, "12345678909");
  assert.deepEqual(parcelaDoCa({ id: "p1", cliente: { id: "pessoa-1", nome: "Padaria" }, data_vencimento: "2027-02-10", total: 1250.5, pago: 0, nao_pago: 1250.5, status_traduzido: "ATRASADO" }),
    { id: "p1", personId: "pessoa-1", personName: "Padaria", description: "", dueOn: "2027-02-10", total: 1250.5, paid: 0, open: 1250.5, status: "ATRASADO" });
});

test("conta azul: renovação do acesso grava o refresh_token novo e respeita quem renovou antes", async () => {
  const { randomBytes } = await import("node:crypto");
  const { createContaAzul } = await import("../../server/contaazul.js");
  const { createVault } = await import("../../server/vault.js");
  const env = { CONTAAZUL_CLIENT_ID: "id", CONTAAZUL_CLIENT_SECRET: "segredo", AUTH_SESSION_SECRET: "s".repeat(40), VAULT_KEY: randomBytes(32).toString("base64") };
  const vault = createVault(env);
  let agora = 1_000_000;
  let refreshCa = "r1";
  const pedidos = [];
  const fetchFalso = async (url, init) => {
    const p = new URLSearchParams(init.body);
    pedidos.push(p.get("refresh_token"));
    if (p.get("refresh_token") !== refreshCa) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    refreshCa = `r${Number(refreshCa.slice(1)) + 1}`;
    return new Response(JSON.stringify({ access_token: `a-${refreshCa}`, refresh_token: refreshCa, expires_in: 3600 }), { status: 200 });
  };
  const ca = createContaAzul({ env, fetchImpl: fetchFalso, now: () => agora });
  // Banco de mentira: guarda a cifra e a versão como ca_token / ca_token_put.
  const banco = { cipher: vault.cifrar(JSON.stringify({ access: "a0", refresh: "r1", exp: agora + 3600_000 }), "contaazul-connection"), version: 1 };
  const rpc = async (nome, args) => {
    if (nome === "ca_token") return { ...banco };
    if (args.p_version !== banco.version) return false;
    Object.assign(banco, { cipher: args.p_cipher, version: banco.version + 1 });
    return true;
  };
  assert.equal(await ca.acesso(rpc), "a0", "ainda válido: não renova");
  assert.equal(pedidos.length, 0);
  agora += 3600_000;
  assert.equal(await ca.acesso(rpc), "a-r2");
  assert.equal(JSON.parse(vault.decifrar(banco.cipher, "contaazul-connection")).refresh, "r2");
  assert.equal(banco.version, 2);
  // Revogado no Conta Azul: pede para conectar de novo.
  agora += 3600_000;
  refreshCa = "outro";
  await assert.rejects(ca.acesso(rpc), (e) => e.conexao === true && /Conecte de novo/.test(e.message));
});
