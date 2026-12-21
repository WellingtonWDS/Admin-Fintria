// Motor da precificação: usado na interface (cálculo ao vivo) e no servidor (validação antes
// de gravar). Tempos são guardados em MINUTOS; a interface mostra horas onde faz mais sentido.
//
// Custo da hora
//   provisão de 13º e férias = custos marcados "CLT" × (% do 13º + % do 1/3 de férias) × (1 + encargos %)
//   custo mensal = soma dos custos + provisão + reserva para imprevistos (% sobre os dois)
//   horas faturáveis/mês = (dias/semana × 52 − feriados − férias) × horas/dia ÷ 12 × pessoas × % faturável
//   custo da hora = custo mensal ÷ horas faturáveis
//   hora mínima = custo da hora × (1 + margem de segurança) ÷ (1 − imposto)
//   hora de venda = custo da hora × (1 + margem de lucro) ÷ (1 − imposto)
//
// Preço de um plano para um cliente
//   minutos = serviços do plano + faixa de faturamento do regime + critérios + extras mensais
//   preço = minutos ÷ 60 × hora de venda + valores fixos (R$) dos itens, arredondado para cima
//
// Implantação de um plano (cobrança única)
//   tempo e valor fixo do plano + critérios marcados "cobra na implantação"
//   preço = minutos ÷ 60 × hora de venda + valores fixos + % da mensalidade, arredondado para cima

export const CATEGORIAS = { estrutura: "Estrutura", pessoal: "Pessoal", comercial: "Comercial", outros: "Outros" };
export const TIPOS_CRITERIO = { numero: "Quantidade (faixas)", simnao: "Sim ou não", escolha: "Múltipla escolha" };
export const ARREDONDAMENTOS = [0, 1, 5, 10, 50];
// Modalidade da tabela: honorário mensal (BPO) ou valor único de um projeto (ex.: consultoria).
export const MODALIDADES = { mensal: "Mensal (honorário recorrente)", projeto: "Projeto (valor único)" };
export const sufixoPreco = (modalidade) => (modalidade === "projeto" ? " pelo projeto" : "/mês");
export const porPeriodo = (modalidade) => (modalidade === "projeto" ? "pelo projeto" : "por mês");
export const COBRANCAS_CRITERIO = { mensal: "Na mensalidade", implantacao: "Na implantação (uma vez)" };
export const implantacaoVazia = () => ({ minutos: 0, valor: 0, pctMensalidade: 0 });

const ID = /^[a-z0-9_-]{1,40}$/;
export const novoId = () => Math.random().toString(36).slice(2, 10);

// ------------------------------------------------------------------------- cálculo ---
const soma = (lista, f) => lista.reduce((t, x) => t + (Number(f(x)) || 0), 0);

// Padrões da provisão: 13º = 1 salário ÷ 12 meses; 1/3 de férias ÷ 12 meses; FGTS sobre os dois.
export const PROVISAO_PADRAO = { provisao13Pct: 8.33, provisaoFeriasPct: 2.78, encargosProvisaoPct: 8 };

// Quem só VÊ a Precificação recebe os custos resumidos (resumirCustos): sem itens, salários,
// provisões nem margens, só o resultado. O cálculo de preço usa esse resultado como está.
const CAMPOS_RESUMO = ["custoMensal", "diasUteisAno", "horasMes", "horasFaturaveis", "custoHora", "horaMinima", "horaVenda", "fatorImposto", "faturamentoEquilibrio", "faturamentoCapacidade"];

export function calcularHora(c) {
  if (c.resumo) return { subtotal: 0, porCategoria: {}, baseClt: 0, provisao13: 0, provisaoFerias: 0, encargosProvisao: 0, provisao: 0, reserva: 0, ...c.resumo };
  const subtotal = soma(c.itens, (i) => i.valor);
  const porCategoria = {};
  for (const i of c.itens) porCategoria[i.categoria] = (porCategoria[i.categoria] || 0) + (Number(i.valor) || 0);
  // 13º e 1/3 de férias da equipe CLT, rateados por mês para não pesar no fim do ano.
  const baseClt = soma(c.itens.filter((i) => i.clt), (i) => i.valor);
  const pct = (k) => Number(c[k] ?? PROVISAO_PADRAO[k]) || 0;
  const provisao13 = (baseClt * pct("provisao13Pct")) / 100;
  const provisaoFerias = (baseClt * pct("provisaoFeriasPct")) / 100;
  const encargosProvisao = ((provisao13 + provisaoFerias) * pct("encargosProvisaoPct")) / 100;
  const provisao = provisao13 + provisaoFerias + encargosProvisao;
  const reserva = ((subtotal + provisao) * c.reservaPct) / 100;
  const custoMensal = subtotal + provisao + reserva;
  const diasUteisAno = Math.max(0, c.diasSemana * 52 - c.feriadosAno - c.feriasDiasUteis);
  const horasMes = ((diasUteisAno * c.horasDia) / 12) * c.pessoas;
  const horasFaturaveis = (horasMes * c.faturavelPct) / 100;
  const fatorImposto = 1 - c.impostoPct / 100;
  const custoHora = horasFaturaveis > 0 ? custoMensal / horasFaturaveis : 0;
  const horaMinima = (custoHora * (1 + c.margemSegurancaPct / 100)) / fatorImposto;
  const horaVenda = (custoHora * (1 + c.margemLucroPct / 100)) / fatorImposto;
  return {
    subtotal,
    porCategoria,
    baseClt,
    provisao13,
    provisaoFerias,
    encargosProvisao,
    provisao,
    reserva,
    custoMensal,
    diasUteisAno,
    horasMes,
    horasFaturaveis,
    custoHora,
    horaMinima,
    horaVenda,
    fatorImposto,
    // Faturamento que só paga os custos e o imposto (ponto de equilíbrio).
    faturamentoEquilibrio: custoMensal / fatorImposto,
    // Faturamento se todas as horas faturáveis forem vendidas na hora de venda.
    faturamentoCapacidade: horasFaturaveis * horaVenda,
  };
}

const ordenarFaixas = (faixas) => [...faixas].sort((a, b) => (a.ate ?? Infinity) - (b.ate ?? Infinity));
// Faixas sem a última aberta ("ou mais"): valores acima do último limite não somam nada.
export function limiteFinal(faixas) {
  if (!Array.isArray(faixas) || !faixas.length || faixas.some((f) => f.ate === null || f.ate === undefined)) return null;
  return Math.max(...faixas.map((f) => Number(f.ate)));
}

export function faixaDe(faixas, valor) {
  return ordenarFaixas(faixas).find((f) => f.ate === null || valor <= f.ate) || null;
}

export function arredondar(valor, passo) {
  if (!passo) return Math.round(valor * 100) / 100;
  return Math.ceil(valor / passo - 1e-9) * passo;
}

// respostas: { regimeId, faturamento, criterios: { [id]: número | id da opção }, extras: [ids] }
export function calcularPlanos(custos, tabela, respostas = {}) {
  const hora = calcularHora(custos);
  const comuns = [];
  const pendentes = [];
  // Respostas acima da última faixa (quando ela não é "ou mais"): também não somam no preço.
  const foraDasFaixas = [];

  const regime = tabela.regimes.find((r) => r.id === respostas.regimeId);
  if (!regime) pendentes.push("Regime tributário");
  else if (typeof respostas.faturamento !== "number" || respostas.faturamento < 0) pendentes.push("Faturamento médio mensal");
  else {
    const f = faixaDe(regime.faixas, respostas.faturamento);
    if (f) comuns.push({ tipo: "regime", descricao: `${regime.nome}: ${descreverFaixa(regime.faixas, f, "moeda")}`, minutos: f.minutos, valor: f.valor });
    else foraDasFaixas.push(`Faturamento (${regime.nome}): ${formatarMoeda(respostas.faturamento)} está acima da última faixa (até ${formatarMoeda(limiteFinal(regime.faixas))})`);
  }

  const porCriterio = tabela.criterios.map((c) => {
    const resp = respostas.criterios?.[c.id];
    if (resp === undefined || resp === null || resp === "") {
      pendentes.push(c.pergunta);
      return { criterio: c, linha: null };
    }
    if (c.tipo === "numero") {
      const n = Number(resp);
      if (!Number.isFinite(n) || n < 0) return { criterio: c, linha: null };
      const f = faixaDe(c.faixas, n);
      if (!f) {
        foraDasFaixas.push(`${c.pergunta}: ${formatarNumero(n)} está acima da última faixa (até ${formatarNumero(limiteFinal(c.faixas))})`);
        return { criterio: c, linha: null };
      }
      const mult = f.porUnidade ? n : 1;
      return {
        criterio: c,
        linha: { tipo: "criterio", descricao: `${c.pergunta}: ${n}`, minutos: f.minutos * mult, valor: f.valor * mult },
      };
    }
    const o = c.opcoes.find((x) => x.id === resp);
    return { criterio: c, linha: o ? { tipo: "criterio", descricao: `${c.pergunta}: ${o.rotulo}`, minutos: o.minutos, valor: o.valor } : null };
  });

  const escolhidos = new Set(respostas.extras || []);
  const extrasMensais = tabela.extras.filter((e) => escolhidos.has(e.id) && e.tipo === "mensal");
  const extrasAvulsos = tabela.extras.filter((e) => escolhidos.has(e.id) && e.tipo === "avulso");
  const precoDe = (min, valor) => (min / 60) * hora.horaVenda + valor;
  const criteriosDo = (p, naImplantacao) =>
    porCriterio
      .filter(({ criterio, linha }) => linha && (criterio.cobranca === "implantacao") === naImplantacao && (!criterio.planos.length || criterio.planos.includes(p.id)))
      .map(({ linha }) => linha);

  const planos = tabela.planos.map((p) => {
    const linhas = [
      {
        tipo: "base",
        descricao: `Serviços do plano (${p.servicos.length})`,
        minutos: soma(p.servicos, (s) => s.minutos),
        valor: p.valorFixo,
      },
      ...comuns,
      ...criteriosDo(p, false),
      ...extrasMensais.map((e) => ({ tipo: "extra", descricao: `Extra: ${e.nome}`, minutos: e.minutos, valor: e.valor })),
    ].map((l) => ({ ...l, preco: precoDe(l.minutos, l.valor) }));
    const minutos = soma(linhas, (l) => l.minutos);
    const valorFixo = soma(linhas, (l) => l.valor);
    const precoCalculado = precoDe(minutos, valorFixo);
    const preco = arredondar(precoCalculado, tabela.arredondarPara);
    const custo = (minutos / 60) * hora.custoHora;
    const analise = analisarPreco(hora, { minutos, valorFixo, custo }, preco);
    // Menor preço aceitável: tempo × hora mínima + valores fixos (arredondado como o preço).
    const precoMinimo = arredondar((minutos / 60) * hora.horaMinima + valorFixo, tabela.arredondarPara);
    const imp = p.implantacao || implantacaoVazia();
    const linhasImpl = [
      ...(imp.minutos || imp.valor ? [{ tipo: "base", descricao: "Implantação do plano", minutos: imp.minutos, valor: imp.valor }] : []),
      ...criteriosDo(p, true),
    ].map((l) => ({ ...l, preco: precoDe(l.minutos, l.valor) }));
    const minutosImpl = soma(linhasImpl, (l) => l.minutos);
    const implantacao = {
      linhas: linhasImpl,
      minutos: minutosImpl,
      valorFixo: soma(linhasImpl, (l) => l.valor),
      precoItens: soma(linhasImpl, (l) => l.preco),
      pctMensalidade: imp.pctMensalidade || 0,
      custo: (minutosImpl / 60) * hora.custoHora,
    };
    Object.assign(implantacao, precoImplantacao(implantacao, preco, tabela.arredondarPara));
    return {
      plano: p,
      implantacao,
      linhas,
      minutos,
      valorFixo,
      precoCalculado,
      preco,
      custo,
      lucro: analise.lucro,
      margemPct: analise.margemPct,
      horaEfetiva: analise.horaEfetiva,
      situacao: analise.situacao,
      precoMinimo,
      minimo: analisarPreco(hora, { minutos, valorFixo, custo }, precoMinimo),
    };
  });

  const avulsos = extrasAvulsos.map((e) => ({ descricao: e.nome, minutos: e.minutos, valor: e.valor, preco: precoDe(e.minutos, e.valor) }));
  return { hora, planos, avulsos, totalAvulsos: soma(avulsos, (a) => a.preco), pendentes, foraDasFaixas };
}

// Resultado de um preço para um plano calculado ({ minutos, valorFixo, custo }): o calculado,
// o mínimo ou um valor digitado. Margem = (preço sem imposto − custo do tempo) ÷ preço sem imposto.
export function analisarPreco(hora, plano, preco) {
  const p = Number(preco) || 0;
  const receitaLiquida = p * hora.fatorImposto;
  const horaEfetiva = plano.minutos > 0 ? (p - plano.valorFixo) / (plano.minutos / 60) : null;
  return {
    preco: p,
    lucro: receitaLiquida - plano.custo,
    margemPct: receitaLiquida > 0 ? ((receitaLiquida - plano.custo) / receitaLiquida) * 100 : 0,
    horaEfetiva,
    situacao: plano.minutos === 0 ? "sem-horas" : horaEfetiva + 0.005 < hora.horaMinima ? "abaixo" : "ok",
  };
}

// Preço da implantação para uma mensalidade (a calculada ou a oferecida na proposta).
// impl: { precoItens, pctMensalidade } de calcularPlanos.
export function precoImplantacao(impl, mensalidade, passo = 0) {
  const valorPct = ((impl?.pctMensalidade || 0) / 100) * (Number(mensalidade) || 0);
  const precoCalculado = (impl?.precoItens || 0) + valorPct;
  return { valorPct, precoCalculado, preco: precoCalculado > 0 ? arredondar(precoCalculado, passo) : 0 };
}

// Texto da faixa: "até 100", "de 101 a 350", "601 ou mais" (ou em reais para o faturamento).
export function descreverFaixa(faixas, faixa, formato = "numero") {
  const ord = ordenarFaixas(faixas);
  const i = ord.indexOf(faixa);
  const fmt = formato === "moeda" ? (v) => formatarMoeda(v) : (v) => formatarNumero(v);
  const passo = formato === "moeda" ? 0.01 : 1;
  const inicio = i > 0 ? ord[i - 1].ate + passo : null;
  if (faixa.ate === null) return inicio === null ? "qualquer valor" : `${fmt(inicio)} ou mais`;
  return inicio === null ? `até ${fmt(faixa.ate)}` : `de ${fmt(inicio)} a ${fmt(faixa.ate)}`;
}

export const formatarMoeda = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const formatarNumero = (v, casas = 0) =>
  (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
export function formatarHoras(minutos) {
  const m = Math.round(Number(minutos) || 0);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h${String(r).padStart(2, "0")}` : `${h}h`;
}

// ---------------------------------------------------------------------- validação ---
// Normaliza e confere os documentos. Lança Error com mensagem para o usuário.
class Invalido extends Error {}
const falha = (msg) => {
  throw new Invalido(msg);
};

function num(v, campo, { min = 0, max = 1e9, inteiro = false, nulo = false } = {}) {
  if (nulo && (v === null || v === undefined || v === "")) return null;
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) falha(`${campo}: informe um número.`);
  if (n < min || n > max) falha(`${campo}: use um valor entre ${formatarNumero(min, 0)} e ${formatarNumero(max, 0)}.`);
  if (inteiro && !Number.isInteger(n)) falha(`${campo}: use um número inteiro.`);
  return inteiro ? n : Math.round(n * 100) / 100;
}
function texto(v, campo, max = 120, vazio = false) {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t && !vazio) falha(`${campo}: preencha este campo.`);
  if (t.length > max) falha(`${campo}: use até ${max} caracteres.`);
  return t;
}
function id(v, campo) {
  if (typeof v !== "string" || !ID.test(v)) falha(`${campo}: identificador inválido.`);
  return v;
}
function lista(v, campo, max) {
  if (!Array.isArray(v)) falha(`${campo}: lista inválida.`);
  if (v.length > max) falha(`${campo}: no máximo ${max} itens.`);
  return v;
}
function unicos(itens, campo) {
  const ids = new Set();
  for (const i of itens) {
    if (ids.has(i.id)) falha(`${campo}: há itens repetidos.`);
    ids.add(i.id);
  }
}
function faixas(v, campo, normalizar) {
  const fs = lista(v, campo, 30).map((f, i) => {
    if (!f || typeof f !== "object") falha(`${campo}: faixa inválida.`);
    return { ate: num(f.ate, `${campo}, faixa ${i + 1} (limite)`, { max: 1e12, nulo: true }), ...normalizar(f, `${campo}, faixa ${i + 1}`) };
  });
  if (!fs.length) falha(`${campo}: cadastre ao menos uma faixa.`);
  const ord = ordenarFaixas(fs);
  if (ord.filter((f) => f.ate === null).length > 1) falha(`${campo}: só a última faixa pode ficar sem limite.`);
  for (let i = 1; i < ord.length; i++)
    if (ord[i].ate !== null && ord[i].ate === ord[i - 1].ate) falha(`${campo}: há duas faixas com o mesmo limite.`);
  return ord;
}
const tempo = (v, campo) => num(v, `${campo} (tempo)`, { max: 100000, inteiro: true });
const valor = (v, campo) => num(v, `${campo} (valor)`, { max: 10000000 });

export function validarCustos(doc) {
  if (!doc || typeof doc !== "object") falha("Custos inválidos.");
  const itens = lista(doc.itens, "Custos", 100).map((i, n) => ({
    id: id(i?.id, `Custo ${n + 1}`),
    descricao: texto(i.descricao, `Custo ${n + 1} (descrição)`, 80),
    categoria: CATEGORIAS[i.categoria] ? i.categoria : falha(`Custo ${n + 1}: categoria inválida.`),
    valor: num(i.valor, `Custo "${i.descricao}"`, { max: 10000000 }),
    clt: i.clt === true,
  }));
  unicos(itens, "Custos");
  const c = {
    versao: 1,
    itens,
    reservaPct: num(doc.reservaPct, "Reserva para imprevistos", { max: 100 }),
    provisao13Pct: num(doc.provisao13Pct ?? PROVISAO_PADRAO.provisao13Pct, "Provisão do 13º", { max: 100 }),
    provisaoFeriasPct: num(doc.provisaoFeriasPct ?? PROVISAO_PADRAO.provisaoFeriasPct, "Provisão do 1/3 de férias", { max: 100 }),
    encargosProvisaoPct: num(doc.encargosProvisaoPct ?? PROVISAO_PADRAO.encargosProvisaoPct, "Encargos sobre a provisão", { max: 100 }),
    horasDia: num(doc.horasDia, "Horas por dia", { min: 0.5, max: 24 }),
    diasSemana: num(doc.diasSemana, "Dias por semana", { min: 1, max: 7, inteiro: true }),
    feriadosAno: num(doc.feriadosAno, "Feriados por ano", { max: 60, inteiro: true }),
    feriasDiasUteis: num(doc.feriasDiasUteis, "Dias úteis de férias", { max: 60, inteiro: true }),
    pessoas: num(doc.pessoas, "Pessoas que atendem clientes", { min: 0.1, max: 500 }),
    faturavelPct: num(doc.faturavelPct, "Horas faturáveis", { min: 1, max: 100 }),
    margemSegurancaPct: num(doc.margemSegurancaPct, "Margem de segurança", { max: 1000 }),
    margemLucroPct: num(doc.margemLucroPct, "Margem de lucro", { max: 1000 }),
    impostoPct: num(doc.impostoPct, "Imposto sobre o faturamento", { max: 60 }),
  };
  if (c.diasSemana * 52 - c.feriadosAno - c.feriasDiasUteis <= 0) falha("Feriados e férias somam mais dias do que o ano tem.");
  if (doc.resumo !== undefined) {
    // Sem arredondar: o preço tem de sair igual ao calculado com os custos completos.
    if (!doc.resumo || typeof doc.resumo !== "object") falha("Resumo dos custos inválido.");
    c.resumo = Object.fromEntries(
      CAMPOS_RESUMO.map((k) => {
        const n = doc.resumo[k];
        return [k, typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : falha("Resumo dos custos inválido.")];
      }),
    );
  }
  return c;
}

export function resumirCustos(doc) {
  const c = validarCustos(doc);
  const r = calcularHora(c);
  const zero = { reservaPct: 0, provisao13Pct: 0, provisaoFeriasPct: 0, encargosProvisaoPct: 0, margemSegurancaPct: 0, margemLucroPct: 0, impostoPct: 0 };
  return { ...c, ...zero, itens: [], resumo: Object.fromEntries(CAMPOS_RESUMO.map((k) => [k, r[k]])) };
}

export function validarTabela(doc) {
  if (!doc || typeof doc !== "object") falha("Tabela de preço inválida.");
  const servicos = lista(doc.servicos, "Serviços", 100).map((s, n) => ({
    id: id(s?.id, `Serviço ${n + 1}`),
    nome: texto(s.nome, `Serviço ${n + 1} (nome)`, 100),
    descricao: texto(s.descricao, `Serviço ${n + 1} (descrição)`, 300, true),
  }));
  unicos(servicos, "Serviços");
  const servicoIds = new Set(servicos.map((s) => s.id));

  const planos = lista(doc.planos, "Planos", 10).map((p, n) => {
    const nome = texto(p?.nome, `Plano ${n + 1} (nome)`, 60);
    const itens = lista(p.servicos, `Plano ${nome}`, 100).map((s) => ({
      servicoId: servicoIds.has(s?.servicoId) ? s.servicoId : falha(`Plano ${nome}: serviço inexistente.`),
      minutos: tempo(s.minutos, `Plano ${nome}`),
    }));
    if (new Set(itens.map((s) => s.servicoId)).size !== itens.length) falha(`Plano ${nome}: serviço repetido.`);
    const imp = p.implantacao && typeof p.implantacao === "object" ? p.implantacao : {};
    const implantacao = {
      minutos: tempo(imp.minutos ?? 0, `Plano ${nome}, implantação`),
      valor: valor(imp.valor ?? 0, `Plano ${nome}, implantação`),
      pctMensalidade: num(imp.pctMensalidade ?? 0, `Plano ${nome}, implantação (% da mensalidade)`, { max: 1000 }),
    };
    return { id: id(p.id, `Plano ${nome}`), nome, recomendado: p.recomendado === true, valorFixo: valor(p.valorFixo ?? 0, `Plano ${nome}`), implantacao, servicos: itens };
  });
  if (!planos.length) falha("Cadastre ao menos um plano.");
  unicos(planos, "Planos");
  const planoIds = new Set(planos.map((p) => p.id));

  const regimes = lista(doc.regimes, "Regimes", 10).map((r, n) => {
    const nome = texto(r?.nome, `Regime ${n + 1} (nome)`, 60);
    return {
      id: id(r.id, `Regime ${nome}`),
      nome,
      faixas: faixas(r.faixas, `Faturamento — ${nome}`, (f, c) => ({ minutos: tempo(f.minutos, c), valor: valor(f.valor, c) })),
    };
  });
  unicos(regimes, "Regimes");

  const criterios = lista(doc.criterios, "Critérios", 60).map((c, n) => {
    const pergunta = texto(c?.pergunta, `Critério ${n + 1} (pergunta)`, 160);
    if (!TIPOS_CRITERIO[c.tipo]) falha(`Critério "${pergunta}": tipo inválido.`);
    const base = {
      id: id(c.id, `Critério "${pergunta}"`),
      pergunta,
      ajuda: texto(c.ajuda, `Critério "${pergunta}" (explicação)`, 300, true),
      tipo: c.tipo,
      cobranca: c.cobranca === "implantacao" ? "implantacao" : "mensal",
      planos: lista(c.planos ?? [], `Critério "${pergunta}" (planos)`, 10).map((p) =>
        planoIds.has(p) ? p : falha(`Critério "${pergunta}": plano inexistente.`),
      ),
    };
    if (c.tipo === "numero")
      return {
        ...base,
        unidade: texto(c.unidade, `Critério "${pergunta}" (unidade)`, 40, true),
        faixas: faixas(c.faixas, `Critério "${pergunta}"`, (f, campo) => ({
          porUnidade: f.porUnidade === true,
          minutos: tempo(f.minutos, campo),
          valor: valor(f.valor, campo),
        })),
      };
    const opcoes = lista(c.opcoes, `Critério "${pergunta}" (opções)`, 20).map((o, i) => ({
      id: id(o?.id, `Critério "${pergunta}", opção ${i + 1}`),
      rotulo: texto(o.rotulo, `Critério "${pergunta}", opção ${i + 1}`, 80),
      minutos: tempo(o.minutos, `Critério "${pergunta}", opção ${i + 1}`),
      valor: valor(o.valor, `Critério "${pergunta}", opção ${i + 1}`),
    }));
    if (opcoes.length < 2) falha(`Critério "${pergunta}": cadastre ao menos duas opções.`);
    unicos(opcoes, `Critério "${pergunta}" (opções)`);
    if (c.tipo === "simnao" && (opcoes.length !== 2 || opcoes[0].id !== "sim" || opcoes[1].id !== "nao"))
      falha(`Critério "${pergunta}": as opções de sim ou não estão inválidas.`);
    return { ...base, opcoes };
  });
  unicos(criterios, "Critérios");

  const extras = lista(doc.extras, "Extras", 200).map((e, n) => {
    const nome = texto(e?.nome, `Extra ${n + 1} (nome)`, 100);
    if (!["mensal", "avulso"].includes(e.tipo)) falha(`Extra "${nome}": escolha mensal ou avulso.`);
    return {
      id: id(e.id, `Extra "${nome}"`),
      nome,
      descricao: texto(e.descricao, `Extra "${nome}" (descrição)`, 300, true),
      tipo: e.tipo,
      minutos: tempo(e.minutos, `Extra "${nome}"`),
      valor: valor(e.valor, `Extra "${nome}"`),
    };
  });
  unicos(extras, "Extras");

  const arredondarPara = ARREDONDAMENTOS.includes(doc.arredondarPara) ? doc.arredondarPara : 0;
  const modalidade = doc.modalidade === "projeto" ? "projeto" : "mensal";
  return { versao: 1, modalidade, arredondarPara, servicos, planos, regimes, criterios, extras };
}

export function opcoesSimNao() {
  return [
    { id: "sim", rotulo: "Sim", minutos: 0, valor: 0 },
    { id: "nao", rotulo: "Não", minutos: 0, valor: 0 },
  ];
}
