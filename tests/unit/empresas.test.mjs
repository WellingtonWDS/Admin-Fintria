// Regras do cadastro de empresas (sem banco): documentos, validação, CSV, importação e consultas.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cnpjValido,
  cpfValido,
  empresaVazia,
  formatarDocumento,
  gerarCsv,
  interpretarImportacao,
  lerCsv,
  mensalidadeNoMes,
  progressoImplantacao,
  urlSegura,
  validarEmpresa,
  validarEquipe,
} from "../../assets/js/shared/empresas.js";
import { consultarCep, consultarCnpj } from "../../server/companies-api.js";

const empresa = (extra = {}) => ({ ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Empresa Teste Ltda", ...extra });

test("CNPJ numérico e alfanumérico, CPF", () => {
  assert.equal(cnpjValido("11.222.333/0001-81"), true);
  assert.equal(cnpjValido("11222333000182"), false);
  assert.equal(cnpjValido("00000000000000"), false);
  assert.equal(cnpjValido("12.ABC.345/01DE-35"), true); // exemplo oficial da Receita (CNPJ com letras)
  assert.equal(cnpjValido("12.abc.345/01de-35"), true);
  assert.equal(cnpjValido("12.ABC.345/01DE-36"), false);
  assert.equal(cpfValido("529.982.247-25"), true);
  assert.equal(cpfValido("529.982.247-24"), false);
  assert.equal(cpfValido("111.111.111-11"), false);
  assert.equal(formatarDocumento("pj", "12ABC34501DE35"), "12.ABC.345/01DE-35");
  assert.equal(formatarDocumento("pf", "52998224725"), "529.982.247-25");
});

test("validarEmpresa normaliza e confere os campos", () => {
  const e = validarEmpresa(
    empresa({
      tradeName: "  Teste  ",
      address: { cep: "01310-100", state: "sp", city: "São Paulo" },
      contacts: [{ name: "Ana", email: "ANA@X.COM", phone: "(11) 98888-7777", main: true }],
      fees: [
        { startsOn: "2026-03", amount: "1.290,50" },
        { startsOn: "2026-01", amount: 1000 },
      ],
      links: [{ title: "Banco", url: "https://banco.exemplo.com" }],
      members: [{ userId: "6F9619FF-8B86-D011-B42D-00C04FC964FF", lead: true }],
    }),
  );
  assert.equal(e.document, "11222333000181");
  assert.equal(e.tradeName, "Teste");
  assert.equal(e.address.cep, "01310100");
  assert.equal(e.address.state, "SP");
  assert.equal(e.contacts[0].email, "ana@x.com");
  assert.equal(e.contacts[0].phone, "11988887777");
  assert.deepEqual(e.fees.map((f) => [f.startsOn, f.amount]), [["2026-01", 1000], ["2026-03", 1290.5]]);
  assert.equal(e.members[0].userId, "6f9619ff-8b86-d011-b42d-00c04fc964ff");
  assert.equal(e.links[0].url, "https://banco.exemplo.com/");

  const erros = [
    [{ document: "11.222.333/0001-82" }, /CNPJ inválido/],
    [{ kind: "pf", document: "123" }, /CPF inválido/],
    [{ legalName: " " }, /razão social/i],
    [{ status: "x" }, /Situação/],
    [{ clientSince: "2026-02-30" }, /data inválida/],
    [{ clientSince: "2026-05-01", contractEnd: "2026-04-01" }, /anterior/],
    [{ fees: [{ startsOn: "2026-01", amount: 1 }, { startsOn: "2026-01", amount: 2 }] }, /mesmo mês/],
    [{ fees: [{ startsOn: "2026-13", amount: 1 }] }, /mês de início/],
    [{ fees: [{ startsOn: "2026-01", amount: -1 }] }, /valor inválido/],
    [{ links: [{ title: "x", url: "javascript:alert(1)" }] }, /https/],
    [{ driveUrl: "ftp://x" }, /https/],
    [{ contacts: [{ name: "A", main: true }, { name: "B", main: true }] }, /só um contato/],
    [{ contacts: [{ name: "A", email: "x" }] }, /e-mail inválido/],
    [{ members: [{ userId: "x" }] }, /inválido/],
    [{ address: { state: "XX" } }, /UF/],
  ];
  for (const [extra, msg] of erros) assert.throws(() => validarEmpresa(empresa(extra)), msg, JSON.stringify(extra));
  // Estrangeira não exige documento.
  assert.equal(validarEmpresa(empresa({ kind: "estrangeira", document: "" })).document, null);
});

test("equipe, mensalidade vigente, progresso e links seguros", () => {
  assert.deepEqual(validarEquipe({ role: "operador", scope: "linked", phone: "(11) 3333-4444", salary: "3.500,00", monthlyHours: 220 }), {
    role: "operador",
    scope: "linked",
    phone: "1133334444",
    salary: 3500,
    monthlyHours: 220,
    countsHours: true,
  });
  assert.equal(validarEquipe(null), null);
  assert.throws(() => validarEquipe({ role: "chefe", scope: "all", monthlyHours: 220 }), /Papel/);
  assert.throws(() => validarEquipe({ role: "gestor", scope: "all", monthlyHours: 0 }), /Carga/);

  const fees = [
    { startsOn: "2026-01", amount: 100 },
    { startsOn: "2026-06", amount: 150 },
  ];
  assert.equal(mensalidadeNoMes(fees, "2025-12"), null);
  assert.equal(mensalidadeNoMes(fees, "2026-05").amount, 100);
  assert.equal(mensalidadeNoMes(fees, "2026-12").amount, 150);

  assert.equal(progressoImplantacao(empresaVazia()).feitos, 0);
  const p = progressoImplantacao({ hasFee: true, taxRegime: "simples", hasBillingRules: false, hasMembers: true, hasContacts: false, hasDrive: true });
  assert.equal(p.feitos, 4);
  assert.equal(p.total, 6);

  assert.equal(urlSegura("javascript:alert(1)"), null);
  assert.equal(urlSegura("https://drive.google.com/x"), "https://drive.google.com/x");
});

test("CSV: leitura com ; e aspas, geração protegida contra fórmulas", () => {
  const linhas = lerCsv('﻿Nome;Valor\r\n"Silva; Souza";"1.000,00"\r\n"Diz ""oi""";2\n\n');
  assert.deepEqual(linhas, [["Nome", "Valor"], ["Silva; Souza", "1.000,00"], ['Diz "oi"', "2"]]);
  assert.deepEqual(lerCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]]);
  const csv = gerarCsv([["=SOMA(A1)", "a;b", "ok"]]);
  assert.equal(csv, "﻿'=SOMA(A1);\"a;b\";ok");
});

test("importação: colunas por nome, conversões e erros por linha", () => {
  const csv = [
    "CNPJ/CPF;Razão social;Nome fantasia;Situação;Regime tributário;Mensalidade;Cliente desde;Contato;E-mail do contato",
    "11.222.333/0001-81;Empresa A Ltda;A;Implantação;Simples;1.290,00;15/03/2026;Ana;ana@a.com",
    "529.982.247-25;João da Silva;;;Pessoa física;500;;;",
    "11.222.333/0001-82;Errada;;;;;;;",
    "11222333000181;Repetida;;;;;;;",
    ";Sem documento;;Encerrada;;;;;",
    "11222333000262;Situação ruim;;Pausada;;;;;",
  ].join("\n");
  const r = interpretarImportacao(lerCsv(csv), new Date(2026, 9, 1));
  const [a, b] = r.empresas.map((x) => x.empresa);
  assert.equal(a.kind, "pj");
  assert.equal(a.status, "implantacao");
  assert.equal(a.taxRegime, "simples");
  assert.deepEqual(a.fees, [{ startsOn: "2026-03", amount: 1290, note: "Importação" }]);
  assert.equal(a.clientSince, "2026-03-15");
  assert.equal(a.contacts[0].main, true);
  assert.equal(b.kind, "pf");
  assert.equal(b.status, "ativa");
  assert.equal(b.fees[0].startsOn, "2026-10");
  assert.equal(r.empresas.find((x) => x.linha === 6).empresa.kind, "estrangeira");
  assert.deepEqual(
    r.erros.map((e) => e.linha).sort(),
    [4, 5, 7],
  );
  assert.match(r.erros.find((e) => e.linha === 5).mensagem, /repetido/);
  assert.match(r.erros.find((e) => e.linha === 7).mensagem, /Pausada/);
  assert.match(interpretarImportacao(lerCsv("x;y\n1;2")).erros[0].mensagem, /Cabeçalho/);
});

test("consultas de CNPJ e CEP (serviço externo simulado)", async () => {
  const chamadas = [];
  const fake = (respostas) => async (url) => {
    chamadas.push(url);
    const r = respostas[url];
    if (!r) return new Response("", { status: 404 });
    return new Response(JSON.stringify(r), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const fetchImpl = fake({
    "https://brasilapi.com.br/api/cnpj/v1/11222333000181": {
      razao_social: "EMPRESA A LTDA",
      nome_fantasia: "A",
      cnae_fiscal_descricao: "Atividades de contabilidade",
      opcao_pelo_simples: true,
      descricao_situacao_cadastral: "ATIVA",
      cep: "01310100",
      descricao_tipo_de_logradouro: "AVENIDA",
      logradouro: "PAULISTA",
      numero: "1000",
      bairro: "BELA VISTA",
      municipio: "SAO PAULO",
      uf: "SP",
    },
    "https://viacep.com.br/ws/01310100/json/": { logradouro: "Avenida Paulista", bairro: "Bela Vista", localidade: "São Paulo", uf: "SP" },
    "https://viacep.com.br/ws/99999999/json/": { erro: true },
  });
  const c = await consultarCnpj(fetchImpl, "11.222.333/0001-81");
  assert.equal(c.legalName, "EMPRESA A LTDA");
  assert.equal(c.taxRegime, "simples");
  assert.equal(c.address.street, "AVENIDA PAULISTA");
  assert.equal(c.address.state, "SP");
  await assert.rejects(consultarCnpj(fetchImpl, "11222333000182"), /inválido/);
  await assert.rejects(consultarCnpj(fetchImpl, "12ABC34501DE35"), /letras/);
  await assert.rejects(consultarCnpj(fetchImpl, "11222333000262"), /não encontrado/);
  assert.deepEqual(await consultarCep(fetchImpl, "01310-100"), { cep: "01310100", street: "Avenida Paulista", district: "Bela Vista", city: "São Paulo", state: "SP" });
  await assert.rejects(consultarCep(fetchImpl, "99999-999"), /não encontrado/);
  await assert.rejects(consultarCep(fetchImpl, "123"), /inválido/);
  await assert.rejects(consultarCep(async () => { throw new Error("rede"); }, "01310100"), /indisponível/);
  assert.ok(chamadas.every((u) => u.startsWith("https://")));
});

test("CNPJ: com a BrasilAPI fora do ar, consulta a CNPJ.ws", async () => {
  const fetchImpl = async (url) => {
    if (url.startsWith("https://brasilapi.com.br/")) return new Response("bloqueado", { status: 403 });
    if (url === "https://publica.cnpj.ws/cnpj/11222333000181")
      return Response.json({
        razao_social: "EMPRESA B LTDA",
        simples: { simples: "Não", mei: "Sim" },
        estabelecimento: { nome_fantasia: "B", situacao_cadastral: "Ativa", atividade_principal: { descricao: "Comércio" }, cep: "01310100", tipo_logradouro: "Avenida", logradouro: "Paulista", numero: "10", bairro: "Bela Vista", cidade: { nome: "São Paulo" }, estado: { sigla: "SP" }, ddd1: "11", telefone1: "33334444" },
      });
    return new Response("", { status: 404 });
  };
  const c = await consultarCnpj(fetchImpl, "11.222.333/0001-81");
  assert.equal(c.legalName, "EMPRESA B LTDA");
  assert.equal(c.taxRegime, "mei");
  assert.equal(c.phone, "1133334444");
  assert.equal(c.address.street, "Avenida Paulista");
  assert.equal(c.address.city, "São Paulo");
  // As duas fora do ar: avisa para preencher manualmente.
  await assert.rejects(consultarCnpj(async () => new Response("", { status: 500 }), "11.222.333/0001-81"), /indisponível/);
});
