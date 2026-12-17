import { test } from "node:test";
import assert from "node:assert/strict";
import { validarCustos, validarTabela } from "../../assets/js/shared/precificacao.js";
import { dividirEmParcelas, montarOferta, planoDaProposta, propostaVazia, validarCliente, validarProposta } from "../../assets/js/shared/propostas.js";
import {
  blocosDoContrato,
  camposDesconhecidos,
  camposDoContrato,
  contratoVazio,
  empresaDoContrato,
  inteiroPorExtenso,
  mascararEmail,
  montarContrato,
  pendenciasDoContrato,
  validarContrato,
  validarModelo,
  valorPorExtenso,
} from "../../assets/js/shared/contratos.js";

const sem = (s) => s.replace(/ /g, " ");

const custos = validarCustos({
  itens: [{ id: "a", descricao: "Estrutura", categoria: "estrutura", valor: 1000 }],
  reservaPct: 0, horasDia: 8, diasSemana: 5, feriadosAno: 10, feriasDiasUteis: 20,
  pessoas: 1, faturavelPct: 80, margemSegurancaPct: 20, margemLucroPct: 70, impostoPct: 6,
});
const tabela = validarTabela({
  arredondarPara: 10,
  servicos: [{ id: "pagar", nome: "Contas a pagar", descricao: "Agendamento" }, { id: "dre", nome: "DRE" }],
  planos: [
    { id: "ess", nome: "Essencial", servicos: [{ servicoId: "pagar", minutos: 120 }] },
    { id: "exe", nome: "Executivo", recomendado: true, servicos: [{ servicoId: "pagar", minutos: 120 }, { servicoId: "dre", minutos: 60 }] },
  ],
  regimes: [{ id: "sn", nome: "Simples Nacional", faixas: [{ ate: null, minutos: 0, valor: 0 }] }],
  criterios: [],
  extras: [
    { id: "erp", nome: "Sistema ERP", tipo: "mensal", minutos: 0, valor: 100 },
    { id: "trein", nome: "Treinamento", tipo: "avulso", minutos: 60, valor: 0 },
  ],
});

test("validarProposta: exige tabela e razão social; preço vazio vira nulo", () => {
  const p = { ...propostaVazia("2026-12-01"), tableId: "11111111-1111-4111-8111-111111111111" };
  assert.equal(p.validUntil, "2026-12-16");
  assert.throws(() => validarProposta(p), /Razão social|nome/i);
  p.client.legalName = "Padaria Boa Ltda";
  p.offers = [{ planId: "ess", price: "" }, { planId: "exe", price: 1500.555, setupPrice: "0" }];
  const v = validarProposta(p);
  assert.deepEqual(v.offers, [{ planId: "ess", price: null, setupPrice: null }, { planId: "exe", price: 1500.56, setupPrice: 0 }]);
  assert.throws(() => validarProposta({ ...p, offers: [{ planId: "ess", setupPrice: -5 }] }), /implantação/);
  assert.throws(() => validarProposta({ ...p, offers: [{ planId: "ess" }, { planId: "ess" }] }), /repetidos/);
  assert.throws(() => validarProposta({ ...p, offers: [{ planId: "ess", price: -1 }] }), /Preço/);
  assert.throws(() => validarProposta({ ...p, tableId: null }), /tabela/);
});

test("validarCliente: e-mail inválido e documento exigido", () => {
  const c = { ...propostaVazia("2026-12-01").client, legalName: "X", email: "nao-e-email" };
  assert.throws(() => validarCliente(c), /e-mail/i);
  assert.throws(() => validarCliente({ ...c, email: "" }, { exigirDocumento: true }));
});

test("montarOferta separa o que o cliente vê das margens internas", () => {
  const prop = { answers: { regimeId: "sn", faturamento: 1000, criterios: {}, extras: ["erp", "trein"] }, offers: [{ planId: "exe", price: null }, { planId: "ess", price: 1 }] };
  const o = montarOferta(custos, tabela, prop);
  assert.deepEqual(o.public.planos.map((p) => p.nome), ["Executivo", "Essencial"]);
  assert.equal(o.public.planos[1].preco, 1);
  assert.deepEqual(o.public.planos[0].servicos, [{ nome: "Contas a pagar", descricao: "Agendamento" }, { nome: "DRE", descricao: "" }]);
  assert.deepEqual(o.public.planos[0].extras, ["Sistema ERP"]);
  assert.equal(o.public.regime, "Simples Nacional");
  assert.equal(o.public.modalidade, "mensal");
  const proj = montarOferta(custos, validarTabela({ ...tabela, modalidade: "projeto" }), prop);
  assert.equal(proj.public.modalidade, "projeto");
  assert.equal(o.public.avulsos.length, 1);
  // Nada interno no que vai para o cliente.
  assert.ok(!JSON.stringify(o.public).match(/minutos|custo|margem/i));
  assert.equal(o.internal.planos[0].situacao, "ok");
  assert.equal(o.internal.planos[0].ajustado, false);
  assert.equal(o.internal.planos[1].situacao, "abaixo");
  assert.equal(o.internal.planos[1].ajustado, true);
  assert.ok(o.internal.planos[0].precoCalculado > 0);
});

test("montarOferta: implantação calculada, % sobre o preço oferecido e isenção", () => {
  const t = validarTabela({
    ...tabela,
    planos: tabela.planos.map((p) => (p.id === "exe" ? { ...p, implantacao: { minutos: 0, valor: 200, pctMensalidade: 50 } } : p)),
  });
  const answers = { regimeId: "sn", faturamento: 1000, criterios: {}, extras: [] };
  // Preço oferecido 1000: 200 fixo + 50% de 1000 = 700 (múltiplo de 10).
  let o = montarOferta(custos, t, { answers, offers: [{ planId: "exe", price: 1000 }, { planId: "ess", price: null }] });
  assert.equal(o.public.planos[0].implantacao, 700);
  assert.equal(o.public.planos[0].implantacaoIsenta, false);
  assert.equal(o.internal.planos[0].implantacaoCalculada, 700);
  assert.equal(o.public.planos[1].implantacao, 0);
  assert.equal(o.public.planos[1].implantacaoIsenta, false);
  // Desconto não muda a implantação (segue o preço cheio).
  o = montarOferta(custos, t, { answers, offers: [{ planId: "exe", price: 1000 }], discountPct: 10 });
  assert.equal(o.public.planos[0].preco, 900);
  assert.equal(o.public.planos[0].implantacao, 700);
  o = montarOferta(custos, t, { answers, offers: [{ planId: "exe", price: 1000, setupPrice: 0 }] });
  assert.equal(o.public.planos[0].implantacao, 0);
  assert.equal(o.public.planos[0].implantacaoIsenta, true);
  assert.equal(o.internal.planos[0].implantacaoAjustada, true);
  assert.ok(!JSON.stringify(o.public).match(/minutos|custo|margem|calculad/i));
});

test("desconto, recomendado da proposta e parcelas do projeto", () => {
  const p = { ...propostaVazia("2026-12-01"), tableId: "11111111-1111-4111-8111-111111111111" };
  p.client.legalName = "Padaria Boa Ltda";
  p.offers = [{ planId: "ess", price: 3125 }, { planId: "exe", price: 2000 }];
  assert.throws(() => validarProposta({ ...p, discountPct: 100 }), /Desconto/);
  assert.throws(() => validarProposta({ ...p, installments: 30 }), /Parcelas/);
  // Recomendado que não está na oferta volta para o da tabela.
  assert.equal(validarProposta({ ...p, recommendedPlanId: "outro" }).recommendedPlanId, null);
  const v = validarProposta({ ...p, discountPct: "10", recommendedPlanId: "ess", installments: 3 });
  const answers = { regimeId: "sn", faturamento: 1000, criterios: {}, extras: [] };
  let o = montarOferta(custos, tabela, { ...v, answers });
  assert.deepEqual(o.public.planos.map((x) => [x.id, x.recomendado, x.precoCheio, x.preco, x.parcelas]), [
    ["ess", true, 3125, 2812.5, null],
    ["exe", false, 2000, 1800, null],
  ]);
  assert.equal(o.public.descontoPct, 10);
  o = montarOferta(custos, validarTabela({ ...tabela, modalidade: "projeto" }), { ...v, answers });
  assert.deepEqual(o.public.planos[0].parcelas, [937.5, 937.5, 937.5]);
  assert.deepEqual(dividirEmParcelas(100, 3), [33.33, 33.33, 33.34]);
});

test("planoDaProposta: escolhido, senão recomendado, senão o primeiro", () => {
  const snapshot = { public: { planos: [{ id: "a" }, { id: "b", recomendado: true }, { id: "c" }] } };
  assert.equal(planoDaProposta({ snapshot, decision: { planId: "c" } }).id, "c");
  assert.equal(planoDaProposta({ snapshot }).id, "b");
  assert.equal(planoDaProposta({ snapshot: { public: { planos: [{ id: "a" }] } } }).id, "a");
  assert.equal(planoDaProposta({}), null);
});

test("valores por extenso", () => {
  assert.equal(inteiroPorExtenso(0), "zero");
  assert.equal(inteiroPorExtenso(100), "cem");
  assert.equal(inteiroPorExtenso(101), "cento e um");
  assert.equal(inteiroPorExtenso(1000), "mil");
  assert.equal(inteiroPorExtenso(1100), "mil e cem");
  assert.equal(inteiroPorExtenso(2005), "dois mil e cinco");
  assert.equal(inteiroPorExtenso(1234), "mil duzentos e trinta e quatro");
  assert.equal(inteiroPorExtenso(1000000), "um milhão");
  assert.equal(valorPorExtenso(1), "um real");
  assert.equal(valorPorExtenso(1234.5), "mil duzentos e trinta e quatro reais e cinquenta centavos");
  assert.equal(valorPorExtenso(0.01), "um centavo");
  assert.equal(valorPorExtenso(2000000), "dois milhões de reais");
});

test("blocos do contrato: títulos, listas e parágrafos", () => {
  const b = blocosDoContrato("# CLÁUSULA 1\nTexto um\ncontinua\n\n- item a\n- item b\nDepois\n\n\n# FIM");
  assert.deepEqual(b, [
    { tipo: "titulo", texto: "CLÁUSULA 1" },
    { tipo: "paragrafo", texto: "Texto um\ncontinua" },
    { tipo: "lista", itens: ["item a", "item b"] },
    { tipo: "paragrafo", texto: "Depois" },
    { tipo: "titulo", texto: "FIM" },
  ]);
});

const contratada = { legalName: "Contratada Ltda", document: "11222333000181", address: "Rua A, 1", representative: "Fulano", city: "Curitiba", forum: "Curitiba/PR", email: "" };
function contrato() {
  const c = contratoVazio();
  c.templateId = "22222222-2222-4222-8222-222222222222";
  c.client = { ...c.client, document: "11444777000161", legalName: "Padaria Boa Ltda", tradeName: "Padaria Boa", address: { cep: "80000000", street: "Rua B", number: "2", complement: "", district: "Centro", city: "Curitiba", state: "PR" } };
  c.signer = { name: "Marta Souza", email: "marta@padaria.test" };
  c.terms = { ...c.terms, planName: "Executivo", services: ["Contas a pagar", "DRE"], monthly: 1500, startDate: "2027-01-31", termMonths: 1 };
  return c;
}

test("montarContrato troca os campos e mantém os desconhecidos visíveis", () => {
  const c = contrato();
  const campos = camposDoContrato({ numero: 7, ...c }, contratada, "2026-12-11");
  const t = sem(montarContrato("Nº {{contrato.numero}} — {{cliente.nome}} ({{cliente.tipo_documento}} {{cliente.documento}})\n\n\n\n{{plano.servicos}}\n\nValor {{valor.mensal}} ({{valor.mensal_extenso}}). {{x.y}} {{data.hoje}}", campos));
  assert.equal(
    t,
    "Nº 7 — Padaria Boa Ltda (CNPJ 11.444.777/0001-61)\n\n- Contas a pagar\n- DRE\n\nValor R$ 1.500,00 (mil e quinhentos reais). {{x.y}} 11 de dezembro de 2026",
  );
  assert.equal(campos["contrato.prazo"], "1 mês, renovável automaticamente por iguais períodos");
  assert.equal(campos["valor.implantacao"], "não há");
  assert.equal(campos["projeto.prazo"], "1 mês");
  assert.equal(sem(campos["projeto.valor"]), "R$ 1.500,00");
  assert.equal(campos["projeto.valor_extenso"], "mil e quinhentos reais");
  assert.equal(camposDoContrato({ numero: 7, ...c, terms: { ...c.terms, termMonths: 0 } }, contratada, "2026-12-11")["projeto.prazo"], "o prazo do cronograma do Anexo de Projeto");
  assert.deepEqual(camposDesconhecidos("{{cliente.nome}} {{ x.y }} {{x.y}}"), ["x.y"]);
  assert.throws(() => validarModelo({ name: "M", body: "{{foo}}" }), /desconhecidos/);
  assert.equal(validarModelo({ name: " M ", body: "{{cliente.nome}}" }).name, "M");
});

test("pendências do contrato e da contratada", () => {
  const c = contrato();
  assert.deepEqual(pendenciasDoContrato(c, contratada), []);
  c.signer.email = "";
  c.client.address.street = "";
  const p = pendenciasDoContrato(c, { ...contratada, forum: "" });
  assert.ok(p.some((x) => /Endereço/.test(x)));
  assert.ok(p.some((x) => /E-mail de quem assina/.test(x)));
  assert.ok(p.includes("Dados da contratada: foro"));
});

test("validarContrato e empresa criada na assinatura", () => {
  const v = validarContrato(contrato());
  assert.equal(v.terms.dueDay, 10);
  assert.throws(() => validarContrato({ ...contrato(), terms: { ...contrato().terms, dueDay: 31 } }), /vencimento/i);
  const e = empresaDoContrato({ number: 7, ...v });
  assert.equal(e.status, "ativa");
  assert.equal(e.clientSince, "2027-01-31");
  assert.equal(e.contractEnd, "2027-02-27");
  assert.deepEqual(e.fees, [{ startsOn: "2027-01", amount: 1500, note: "Contrato nº 7" }]);
  assert.equal(e.contacts[0].email, "marta@padaria.test");
  assert.equal(empresaDoContrato({ number: 1, ...v, terms: { ...v.terms, termMonths: 0 } }).contractEnd, null);
  assert.equal(empresaDoContrato({ number: 1, ...v, terms: { ...v.terms, startDate: "2027-03-15", termMonths: 12 } }).contractEnd, "2028-03-14");
});

test("mascararEmail", () => {
  assert.equal(mascararEmail("marta@padaria.test"), "ma***@padaria.test");
  assert.equal(mascararEmail("ab@x.com"), "a**@x.com");
  assert.equal(mascararEmail("sem-arroba"), "");
});

test("modelo indicado: pessoa física usa o de pessoa física; aditivo nunca", async () => {
  const { modeloPadrao, problemaDoModelo } = await import("../../assets/js/shared/contratos.js");
  const modelos = [
    { id: "a", name: "BPO Financeiro — Condições Gerais", active: true },
    { id: "b", name: "BPO Financeiro — Pessoa física (consumidor)", active: true },
    { id: "c", name: "Projeto (ex.: Precificação)", active: true },
    { id: "d", name: "Reajuste anual (aditivo)", active: true },
    { id: "e", name: "Antigo pessoa fisica", active: false },
    { id: "f", name: "Projeto — Pessoa física (consumidor)", active: true },
  ];
  assert.equal(modeloPadrao(modelos), "a");
  assert.equal(modeloPadrao(modelos, { pf: true }), "b");
  assert.equal(modeloPadrao(modelos, { projeto: true }), "c");
  assert.equal(modeloPadrao(modelos, { pf: true, projeto: true }), "f");
  assert.equal(modeloPadrao(modelos.filter((m) => m.id !== "b" && m.id !== "f"), { pf: true }), "a", "sem modelo de pessoa física, usa um comum");
  assert.match(problemaDoModelo({ kind: "pf" }, modelos[0], modelos), /pessoa física/);
  assert.equal(problemaDoModelo({ kind: "pf" }, modelos[1], modelos), null);
  assert.match(problemaDoModelo({ kind: "pj" }, modelos[1], modelos), /só serve para cliente com CPF/);
  assert.equal(problemaDoModelo({ kind: "pj" }, modelos[0], modelos), null);
});

test("parcelas do projeto: gatilho, pendências e texto do vencimento", async () => {
  const { validarContrato, pendenciasDoContrato, vencimentoDaParcela, parcelasDoProjeto } = await import("../../assets/js/shared/contratos.js");
  const base = { client: { kind: "pj", legalName: "X" }, terms: { billing: "projeto", monthly: 1000, startDate: "2027-01-10" } };
  const v = validarContrato({ ...base, terms: { ...base.terms, installments: [{ trigger: "assinatura", amount: 400 }, { trigger: "etapa", stage: null, amount: 600 }, { dueDate: "2027-03-01", amount: 1 }] } });
  assert.deepEqual(v.terms.installments.map((x) => x.trigger), ["assinatura", "etapa", "data"]);
  assert.ok(pendenciasDoContrato(v, {}).some((p) => /número da etapa/.test(p)));
  assert.match(vencimentoDaParcela({ trigger: "etapa", stage: 2 }), /aceitação da entrega da Etapa 2/);
  assert.match(vencimentoDaParcela({ trigger: "assinatura" }), /após a assinatura/);
  assert.match(vencimentoDaParcela({ trigger: "assinatura" }), /^em até 15 \(quinze\) dias corridos/);
  assert.match(vencimentoDaParcela({ trigger: "etapa", stage: 1 }, 10), /^em até 10 \(dez\) dias corridos após a aceitação/);
  assert.match(vencimentoDaParcela({ dueDate: "2027-03-01" }), /01\/03\/2027/);
  assert.deepEqual(parcelasDoProjeto({ monthly: 1000, startDate: "2027-01-10", installments: [] }), [{ trigger: "data", stage: null, dueDate: "2027-01-10", amount: 1000 }]);
});
