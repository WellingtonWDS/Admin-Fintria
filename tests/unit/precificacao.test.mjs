import { test } from "node:test";
import assert from "node:assert/strict";
import {
  arredondar,
  calcularHora,
  calcularPlanos,
  descreverFaixa,
  formatarHoras,
  limiteFinal,
  opcoesSimNao,
  resumirCustos,
  validarCustos,
  validarTabela,
} from "../../assets/js/shared/precificacao.js";
import { lerNumero, lerTempo, mostrarTempo } from "../../assets/js/ui/campos.js";

const perto = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

const custos = validarCustos({
  itens: [
    { id: "a", descricao: "Aluguel", categoria: "estrutura", valor: 600 },
    { id: "b", descricao: "Pró-labore", categoria: "pessoal", valor: 400 },
  ],
  reservaPct: 10, horasDia: 8, diasSemana: 5, feriadosAno: 10, feriasDiasUteis: 20,
  pessoas: 1, faturavelPct: 80, margemSegurancaPct: 20, margemLucroPct: 70, impostoPct: 6,
});

test("custo da hora", () => {
  const r = calcularHora(custos);
  assert.equal(r.subtotal, 1000);
  assert.equal(r.reserva, 100);
  assert.equal(r.custoMensal, 1100);
  assert.equal(r.diasUteisAno, 230);
  perto(r.horasMes, 153.333);
  perto(r.horasFaturaveis, 122.667);
  perto(r.custoHora, 8.967);
  perto(r.horaMinima, (8.9674 * 1.2) / 0.94);
  perto(r.horaVenda, (8.9674 * 1.7) / 0.94);
  perto(r.faturamentoEquilibrio, 1100 / 0.94);
  assert.deepEqual(r.porCategoria, { estrutura: 600, pessoal: 400 });
});

test("provisão de 13º e férias rateada no custo mensal", () => {
  const c = validarCustos({
    ...custos,
    itens: [
      { id: "a", descricao: "Aluguel", categoria: "estrutura", valor: 600 },
      { id: "s", descricao: "Salário analista", categoria: "pessoal", valor: 3000, clt: true },
      { id: "p", descricao: "Pró-labore", categoria: "pessoal", valor: 400 },
    ],
  });
  // Documento antigo, sem os campos: usa os padrões (8,33%, 2,78%, FGTS 8%).
  assert.equal(c.provisao13Pct, 8.33);
  assert.equal(c.itens[2].clt, false);
  const r = calcularHora(c);
  assert.equal(r.baseClt, 3000);
  perto(r.provisao13, 249.9);
  perto(r.provisaoFerias, 83.4);
  perto(r.encargosProvisao, (249.9 + 83.4) * 0.08);
  perto(r.provisao, 333.3 * 1.08);
  // Reserva de 10% sobre custos + provisão.
  perto(r.custoMensal, (4000 + 333.3 * 1.08) * 1.1);
  perto(r.custoHora, r.custoMensal / r.horasFaturaveis);
  // Sem provisão (percentuais zerados), o custo volta a ser só custos + reserva.
  const z = calcularHora({ ...c, provisao13Pct: 0, provisaoFeriasPct: 0 });
  assert.equal(z.provisao, 0);
  perto(z.custoMensal, 4400);
  assert.throws(() => validarCustos({ ...c, encargosProvisaoPct: 120 }), /Encargos/);
});

const tabela = validarTabela({
  arredondarPara: 10,
  servicos: [{ id: "pagar", nome: "Contas a pagar" }, { id: "dre", nome: "DRE" }],
  planos: [
    { id: "ess", nome: "Essencial", servicos: [{ servicoId: "pagar", minutos: 120 }] },
    { id: "exe", nome: "Executivo", recomendado: true, valorFixo: 50, servicos: [{ servicoId: "pagar", minutos: 120 }, { servicoId: "dre", minutos: 60 }] },
  ],
  regimes: [{ id: "imunes", nome: "Imunes", faixas: [{ ate: 100000, minutos: 60, valor: 0 }, { ate: null, minutos: 120, valor: 100 }] }],
  criterios: [
    { id: "lanc", pergunta: "Lançamentos por mês", tipo: "numero", planos: [], faixas: [{ ate: 100, porUnidade: true, minutos: 2, valor: 0 }, { ate: null, porUnidade: true, minutos: 1, valor: 0.5 }] },
    { id: "conv", pergunta: "Convênios públicos?", tipo: "simnao", planos: ["exe"], opcoes: [{ id: "sim", rotulo: "Sim", minutos: 0, valor: 250 }, { id: "nao", rotulo: "Não", minutos: 0, valor: 0 }] },
    { id: "freq", pergunta: "Frequência de pagamentos", tipo: "escolha", planos: [], opcoes: [{ id: "m", rotulo: "Mensal", minutos: 0, valor: 0 }, { id: "s", rotulo: "Semanal", minutos: 90, valor: 0 }] },
  ],
  extras: [
    { id: "erp", nome: "Sistema ERP", tipo: "mensal", minutos: 0, valor: 309.9 },
    { id: "trein", nome: "Treinamento", tipo: "avulso", minutos: 120, valor: 0 },
  ],
});

test("preço por plano com regime, critérios, extras e arredondamento", () => {
  const hv = calcularHora(custos).horaVenda;
  const r = calcularPlanos(custos, tabela, {
    regimeId: "imunes",
    faturamento: 150000,
    criterios: { lanc: 50, conv: "sim", freq: "s" },
    extras: ["erp", "trein"],
  });
  assert.deepEqual(r.pendentes, []);
  const [ess, exe] = r.planos;
  // Essencial: 120 base + 120 regime + 100 (50×2) + 90 = 430 min; fixos: 100 regime + 309,90 ERP.
  assert.equal(ess.minutos, 430);
  perto(ess.valorFixo, 409.9);
  perto(ess.precoCalculado, (430 / 60) * hv + 409.9);
  assert.equal(ess.preco, arredondar(ess.precoCalculado, 10));
  assert.equal(ess.preco % 10, 0);
  assert.ok(ess.preco >= ess.precoCalculado);
  assert.ok(!ess.linhas.some((l) => l.descricao.startsWith("Convênios")));
  // Executivo: +60 min de DRE, +50 fixo do plano e +250 do critério só dele.
  assert.equal(exe.minutos, 490);
  perto(exe.valorFixo, 409.9 + 50 + 250);
  assert.equal(exe.situacao, "ok");
  assert.equal(r.avulsos.length, 1);
  perto(r.totalAvulsos, 2 * hv);
});

test("faixas: limite inclusivo e por unidade", () => {
  const r = calcularPlanos(custos, tabela, { regimeId: "imunes", faturamento: 100000, criterios: { lanc: 101 } });
  const ess = r.planos[0];
  assert.equal(ess.linhas.find((l) => l.tipo === "regime").minutos, 60);
  const lanc = ess.linhas.find((l) => l.descricao.startsWith("Lançamentos"));
  assert.equal(lanc.minutos, 101);
  perto(lanc.valor, 50.5);
  assert.deepEqual(r.pendentes, ["Convênios públicos?", "Frequência de pagamentos"]);
});

test("resposta acima da última faixa (sem \"ou mais\") não soma e vira aviso", () => {
  const t = validarTabela({
    ...tabela,
    criterios: [{ id: "contas", tipo: "numero", pergunta: "Contas correntes", ajuda: "", unidade: "", planos: [], faixas: [{ ate: 1, minutos: 0, valor: 0 }, { ate: 3, minutos: 0, valor: 50 }, { ate: 4, minutos: 0, valor: 100 }] }],
  });
  assert.equal(limiteFinal(t.criterios[0].faixas), 4);
  assert.equal(limiteFinal([{ ate: 4 }, { ate: null }]), null);
  const base = calcularPlanos(custos, t, { regimeId: "imunes", faturamento: 100000, criterios: {} });
  const fora = calcularPlanos(custos, t, { regimeId: "imunes", faturamento: 100000, criterios: { contas: 5 } });
  assert.deepEqual(fora.foraDasFaixas, ["Contas correntes: 5 está acima da última faixa (até 4)"]);
  assert.equal(fora.planos[0].preco, base.planos[0].preco);
  assert.deepEqual(calcularPlanos(custos, t, { regimeId: "imunes", faturamento: 100000, criterios: { contas: 4 } }).foraDasFaixas, []);
});

test("sem respostas, o preço é só o do plano", () => {
  const r = calcularPlanos(custos, tabela, {});
  assert.ok(r.pendentes.includes("Regime tributário"));
  assert.equal(r.planos[0].minutos, 120);
});

test("descrição das faixas", () => {
  const f = [{ ate: 100 }, { ate: 350 }, { ate: null }];
  assert.equal(descreverFaixa(f, f[0]), "até 100");
  assert.equal(descreverFaixa(f, f[1]), "de 101 a 350");
  assert.equal(descreverFaixa(f, f[2]), "351 ou mais");
  assert.match(descreverFaixa(f, f[1], "moeda"), /^de R\$\s?100,01 a R\$\s?350,00$/);
});

test("validação recusa dados inconsistentes", () => {
  const base = structuredClone(tabela);
  const erroCom = (alterar, msg) => {
    const d = structuredClone(base);
    alterar(d);
    assert.throws(() => validarTabela(d), msg);
  };
  erroCom((d) => d.planos[0].servicos.push({ servicoId: "inexistente", minutos: 1 }), /serviço inexistente/);
  erroCom((d) => (d.criterios[0].faixas = [{ ate: null, minutos: 1, valor: 0 }, { ate: null, minutos: 1, valor: 0 }]), /última faixa/);
  erroCom((d) => (d.criterios[1].opcoes = [{ id: "talvez", rotulo: "Talvez", minutos: 0, valor: 0 }, ...opcoesSimNao()].slice(0, 2)), /sim ou não/);
  erroCom((d) => (d.criterios[1].planos = ["xx"]), /plano inexistente/);
  erroCom((d) => d.servicos.push({ id: "pagar", nome: "Repetido" }), /repetidos/);
  erroCom((d) => (d.planos = []), /ao menos um plano/);
  erroCom((d) => (d.extras[0].valor = -1), /entre/);
  erroCom((d) => (d.planos[0].servicos[0].minutos = 1.5), /inteiro/);
  assert.throws(() => validarCustos({ ...custos, feriadosAno: 60, feriasDiasUteis: 60, diasSemana: 1 }), /mais dias/);
  assert.throws(() => validarCustos({ ...custos, faturavelPct: 0 }), /Horas faturáveis/);
});

test("modalidade da tabela: mensal por padrão ou projeto", async () => {
  const { sufixoPreco, porPeriodo } = await import("../../assets/js/shared/precificacao.js");
  assert.equal(tabela.modalidade, "mensal");
  assert.equal(validarTabela({ ...tabela, modalidade: "projeto" }).modalidade, "projeto");
  assert.equal(validarTabela({ ...tabela, modalidade: "outra" }).modalidade, "mensal");
  assert.equal(sufixoPreco("mensal"), "/mês");
  assert.equal(sufixoPreco(undefined), "/mês");
  assert.equal(sufixoPreco("projeto"), " pelo projeto");
  assert.equal(porPeriodo("projeto"), "pelo projeto");
});

test("validação ordena as faixas e aceita números em texto", () => {
  const d = structuredClone(tabela);
  d.regimes[0].faixas.reverse();
  d.extras[0].valor = "309,90";
  const v = validarTabela(d);
  assert.deepEqual(v.regimes[0].faixas.map((f) => f.ate), [100000, null]);
  assert.equal(v.extras[0].valor, 309.9);
});

test("preço mínimo pela hora mínima e análise de um preço digitado", async () => {
  const { analisarPreco } = await import("../../assets/js/shared/precificacao.js");
  const hora = calcularHora(custos);
  const r = calcularPlanos(custos, tabela, { regimeId: "imunes", faturamento: 1000, criterios: { lanc: 10, conv: "nao", freq: "m" }, extras: [] });
  const exe = r.planos[1];
  const bruto = (exe.minutos / 60) * hora.horaMinima + exe.valorFixo;
  assert.equal(exe.precoMinimo, arredondar(bruto, 10));
  assert.ok(exe.precoMinimo <= exe.preco);
  assert.equal(exe.minimo.situacao, "ok");
  // Margem no mínimo ≈ margem de segurança aplicada sobre o custo: 1 − 1 ÷ 1,2.
  assert.ok(exe.minimo.margemPct < exe.margemPct);
  // A análise do preço calculado bate com o próprio plano.
  const a = analisarPreco(hora, exe, exe.preco);
  perto(a.margemPct, exe.margemPct);
  perto(a.horaEfetiva, exe.horaEfetiva);
  // Abaixo do mínimo: alerta e margem menor.
  const b = analisarPreco(hora, exe, exe.precoMinimo - 50);
  assert.equal(b.situacao, "abaixo");
  assert.ok(b.margemPct < exe.minimo.margemPct);
  perto(b.lucro, (exe.precoMinimo - 50) * hora.fatorImposto - exe.custo);
});

test("implantação: tempo e valor do plano, critérios da implantação e % da mensalidade", () => {
  const hv = calcularHora(custos).horaVenda;
  const d = structuredClone(tabela);
  d.planos[1].implantacao = { minutos: 180, valor: 100, pctMensalidade: 50 };
  d.criterios.push({
    id: "atraso", pergunta: "Meses em atraso", tipo: "numero", cobranca: "implantacao", planos: [],
    faixas: [{ ate: null, porUnidade: true, minutos: 60, valor: 0 }],
  });
  const t = validarTabela(d);
  assert.equal(t.criterios.at(-1).cobranca, "implantacao");
  assert.equal(t.criterios[0].cobranca, "mensal");
  // Tabela antiga, sem o campo: implantação zerada.
  assert.deepEqual(t.planos[0].implantacao, { minutos: 0, valor: 0, pctMensalidade: 0 });

  const resp = { regimeId: "imunes", faturamento: 1000, criterios: { lanc: 10, conv: "nao", freq: "m", atraso: 3 }, extras: [] };
  const r = calcularPlanos(custos, t, resp);
  const sem = calcularPlanos(custos, validarTabela(tabela), { ...resp, criterios: { lanc: 10, conv: "nao", freq: "m" } });
  const [ess, exe] = r.planos;
  // O critério da implantação não mexe na mensalidade.
  assert.equal(exe.preco, sem.planos[1].preco);
  assert.equal(exe.minutos, sem.planos[1].minutos);
  // Essencial: só os 3 meses em atraso (180 min).
  assert.equal(ess.implantacao.minutos, 180);
  perto(ess.implantacao.precoCalculado, 3 * hv);
  assert.equal(ess.implantacao.preco, arredondar(3 * hv, 10));
  // Executivo: 180 + 180 min, 100 fixo e 50% da mensalidade.
  assert.equal(exe.implantacao.minutos, 360);
  assert.deepEqual(exe.implantacao.linhas.map((l) => l.descricao), ["Implantação do plano", "Meses em atraso: 3"]);
  perto(exe.implantacao.valorPct, exe.preco / 2);
  perto(exe.implantacao.precoCalculado, 6 * hv + 100 + exe.preco / 2);
  assert.equal(exe.implantacao.preco % 10, 0);
  perto(exe.implantacao.custo, 6 * calcularHora(custos).custoHora);
  // Sem nada de implantação: zero, sem arredondar para cima.
  assert.equal(sem.planos[0].implantacao.preco, 0);
  assert.throws(() => validarTabela({ ...d, planos: [{ ...d.planos[0], implantacao: { pctMensalidade: -1 } }] }), /mensalidade/);
});

test("campos no formato brasileiro", () => {
  assert.equal(lerNumero("2.700,50"), 2700.5);
  assert.equal(lerNumero("2700.5"), 2700.5);
  assert.equal(lerNumero("R$ 1.000"), 1000);
  assert.equal(lerNumero(""), null);
  assert.ok(Number.isNaN(lerNumero("abc")));
  assert.equal(lerTempo("1:30"), 90);
  assert.equal(lerTempo("1,5"), 90);
  assert.equal(lerTempo("0:02"), 2);
  assert.equal(lerTempo("45min"), 45);
  assert.ok(Number.isNaN(lerTempo("1:75")));
  assert.equal(mostrarTempo(125), "2:05");
  assert.equal(formatarHoras(125), "2h05");
  assert.equal(formatarHoras(120), "2h");
});

test("custos resumidos (modo ver): sem itens nem margens e com o mesmo preço", () => {
  const completo = validarCustos({
    ...custos,
    itens: [...custos.itens, { id: "s", descricao: "Salário analista", categoria: "pessoal", valor: 3333.33, clt: true }],
  });
  const resumo = resumirCustos(completo);
  assert.deepEqual(resumo.itens, []);
  assert.equal(resumo.margemLucroPct, 0);
  assert.equal(resumo.impostoPct, 0);
  assert.ok(!JSON.stringify(resumo).includes("Salário"));
  // Passa pela validação da interface (JSON → validarCustos) sem arredondar o resultado.
  const volta = validarCustos(JSON.parse(JSON.stringify(resumo)));
  const a = calcularHora(completo);
  const b = calcularHora(volta);
  for (const k of ["custoMensal", "horasFaturaveis", "custoHora", "horaMinima", "horaVenda", "fatorImposto"]) assert.equal(b[k], a[k], k);
  assert.throws(() => validarCustos({ ...resumo, resumo: { custoHora: -1 } }), /Resumo dos custos inválido/);
});
