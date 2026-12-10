// Tendência (12 meses + projeção de 3) e indicadores do mês: mais e menos rentáveis,
// empresas sem trabalho apontado e utilização por colaborador.
import { colocar, h } from "../../dom.js";
import { rotuloMes, rotuloMesLongo } from "../../shared/rentabilidade.js";
import { horas, moeda, pct } from "./mes.js";

const COR = { receita: "#257de0", gasto: "#f47230" };
const SERIES = [
  ["receita", "Receita"],
  ["gasto", "Gasto da operação"],
];
const NS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...filhos) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const f of filhos.flat()) if (f) el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return el;
}
const compacto = (v) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: Math.abs(v) >= 10000 ? 0 : 1 })} mil` : v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
function escala(max) {
  if (max <= 0) return { topo: 1000, passo: 250 };
  const bruto = max / 4;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto);
  return { topo: passo * Math.ceil(max / passo), passo };
}

export function renderTendencia(ctx) {
  const { area, dados } = ctx;
  const t = dados.trend;
  let tabela = sessionStorage.getItem("fintria.rentabilidade.tabela") === "1";
  const corpo = h("div");
  const alternar = h("button", { class: "btn btn-sm", type: "button" });
  const desenhar = () => {
    alternar.textContent = tabela ? "Ver gráfico" : "Ver tabela";
    colocar(corpo, tabela ? tabelaTendencia(t) : grafico(t));
  };
  alternar.addEventListener("click", () => {
    tabela = !tabela;
    sessionStorage.setItem("fintria.rentabilidade.tabela", tabela ? "1" : "");
    desenhar();
  });
  desenhar();

  colocar(
    area,
    h(
      "div",
      { class: "card rent-chart" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", {}, "Receita e gasto da operação por mês"),
          h(
            "p",
            { class: "muted small" },
            `12 meses até ${rotuloMesLongo(dados.month).toLowerCase()} e projeção dos 3 seguintes. `,
            t.baseMeses >= 2 ? `Projeção linear com base em ${t.baseMeses} meses fechados.` : "Projeção pouco confiável: menos de 2 meses fechados com dados.",
          ),
        ),
        h(
          "div",
          { class: "row" },
          h(
            "div",
            { class: "legend", "aria-hidden": "true" },
            SERIES.map(([k, n]) => h("span", {}, h("i", { style: `background:${COR[k]}` }), n)),
            h("span", {}, h("i", { class: "proj" }), "Projeção"),
          ),
          alternar,
        ),
      ),
      h("div", { class: "card-body" }, corpo),
    ),
    indicadores(dados.result),
  );
}

function grafico(t) {
  const pontos = [...t.serie.map((p) => ({ ...p, proj: false })), ...t.projecao.map((p) => ({ ...p, proj: true }))];
  const W = 760;
  const H = 280;
  const m = { t: 12, r: 8, b: 28, l: 56 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const { topo, passo } = escala(Math.max(...pontos.flatMap((p) => [p.receita, p.gasto])));
  const y = (v) => m.t + ph - (v / topo) * ph;
  const gw = pw / pontos.length;
  const bw = Math.max(4, Math.min(22, (gw - 10) / 2));
  const barra = (x, v, cor, proj) => {
    const y0 = y(0);
    const y1 = y(v);
    const alt = y0 - y1;
    if (alt <= 0) return null;
    const r = Math.min(4, alt, bw / 2);
    const d = `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + r}V${y0}Z`;
    return s("path", { d, fill: cor, "fill-opacity": proj ? 0.35 : 1, stroke: proj ? cor : null, "stroke-dasharray": proj ? "3 2" : null, "stroke-width": proj ? 1 : null });
  };

  const dica = h("div", { class: "chart-tip", hidden: true, role: "status" });
  const grade = [];
  for (let v = 0; v <= topo + 1e-9; v += passo)
    grade.push(
      s("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? "axis" : "grid" }),
      s("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end", class: "tick" }, compacto(v)),
    );
  const inicioProj = m.l + t.serie.length * gw;
  const svg = s(
    "svg",
    { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "Gráfico de barras: receita e gasto da operação por mês, com projeção de 3 meses. Use “Ver tabela” para os valores." },
    grade,
    s("rect", { x: inicioProj, y: m.t, width: W - m.r - inicioProj, height: ph, class: "proj-area" }),
    s("text", { x: inicioProj + 6, y: m.t + 12, class: "tick" }, "Projeção"),
    pontos.map((p, i) => {
      const x0 = m.l + i * gw + (gw - (bw * 2 + 2)) / 2;
      const alvo = s("rect", { x: m.l + i * gw, y: m.t, width: gw, height: ph + m.b, class: "hit", tabindex: 0 });
      const g = s(
        "g",
        { class: "bar-group" },
        s("rect", { x: m.l + i * gw + 1, y: m.t, width: gw - 2, height: ph, class: "hover-band" }),
        barra(x0, p.receita, COR.receita, p.proj),
        barra(x0 + bw + 2, p.gasto, COR.gasto, p.proj),
        s("text", { x: m.l + i * gw + gw / 2, y: H - 8, "text-anchor": "middle", class: `tick${p.proj ? " tick-proj" : ""}` }, rotuloMes(p.mes)),
        alvo,
      );
      const mostrar = () => {
        g.classList.add("ativo");
        colocar(
          dica,
          h("strong", {}, rotuloMesLongo(p.mes), p.proj ? " (projeção)" : ""),
          SERIES.map(([k, n]) => h("div", { class: "tip-row" }, h("i", { style: `background:${COR[k]}` }), h("span", {}, n), h("b", {}, moeda(p[k])))),
          h("div", { class: "tip-row" }, h("i"), h("span", {}, "Resultado"), h("b", { class: p.resultado < 0 ? "text-danger" : null }, moeda(p.resultado))),
          !p.proj ? h("div", { class: "tip-row" }, h("i"), h("span", {}, "Horas apontadas"), h("b", {}, horas(p.horas))) : null,
        );
        dica.hidden = false;
        const fr = (m.l + i * gw + gw / 2) / W;
        dica.style.left = `${fr * 100}%`;
        dica.style.transform = `translateX(${fr > 0.6 ? "-105%" : "5%"})`;
      };
      const esconder = () => {
        g.classList.remove("ativo");
        dica.hidden = true;
      };
      alvo.addEventListener("mouseenter", mostrar);
      alvo.addEventListener("focus", mostrar);
      alvo.addEventListener("mouseleave", esconder);
      alvo.addEventListener("blur", esconder);
      return g;
    }),
  );
  return h("div", { class: "chart-scroll" }, h("div", { class: "chart-wrap" }, svg, dica));
}

function tabelaTendencia(t) {
  const linha = (p, proj) =>
    h(
      "tr",
      { class: proj ? "muted" : null },
      h("td", {}, rotuloMesLongo(p.mes), proj ? " (projeção)" : ""),
      h("td", { class: "num-col" }, moeda(p.receita)),
      h("td", { class: "num-col" }, moeda(p.gasto)),
      h("td", { class: `num-col ${p.resultado < 0 ? "text-danger" : ""}` }, moeda(p.resultado)),
      h("td", { class: "num-col" }, proj ? "—" : horas(p.horas)),
      h("td", { class: "num-col" }, proj ? "—" : pct(p.ocupacaoPct)),
    );
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "companies" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", {}, "Mês"),
          h("th", { class: "num-col" }, "Receita"),
          h("th", { class: "num-col" }, "Gasto"),
          h("th", { class: "num-col" }, "Resultado"),
          h("th", { class: "num-col" }, "Horas"),
          h("th", { class: "num-col" }, "Ocupação"),
        ),
      ),
      h("tbody", {}, t.serie.map((p) => linha(p, false)), t.projecao.map((p) => linha(p, true))),
    ),
  );
}

function indicadores(r) {
  const comReceita = r.empresas.filter((e) => e.receita > 0 && e.minutos > 0);
  const mais = comReceita.slice(0, 5);
  const menos = [...comReceita].reverse().slice(0, 5);
  const semTrabalho = r.empresas.filter((e) => e.semTrabalho);
  const lista = (itens, valor, vazioTxt) =>
    itens.length
      ? h("ol", { class: "rank" }, itens.map((e) => h("li", {}, h("span", {}, e.nome), valor(e))))
      : h("p", { class: "muted small" }, vazioTxt);
  const resultado = (e) => h("b", { class: e.resultado < 0 ? "text-danger" : null }, `${moeda(e.resultado)} · ${pct(e.margemPct)}`);
  return h(
    "div",
    { class: "grid-cards rent-kpis" },
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Mais rentáveis")), h("div", { class: "card-body" }, lista(mais, resultado, "Sem empresas com receita e tempo apontado no mês."))),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Menos rentáveis")), h("div", { class: "card-body" }, lista(menos, resultado, "Sem empresas com receita e tempo apontado no mês."))),
    h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "Sem trabalho apontado"), h("span", { class: `badge ${semTrabalho.length ? "badge-warn" : "badge-ok"}` }, String(semTrabalho.length))),
      h("div", { class: "card-body" }, lista(semTrabalho, (e) => h("b", {}, moeda(e.receita)), "Todas as empresas com receita tiveram tempo apontado.")),
    ),
    h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "Utilização por colaborador"), h("strong", {}, pct(r.capacidade.ocupacaoPct))),
      h(
        "div",
        { class: "card-body" },
        lista(
          [...r.capacidade.equipe].sort((a, b) => (b.ocupacaoPct || 0) - (a.ocupacaoPct || 0)),
          (p) => h("b", { title: `${horas(p.horas)} de ${horas(p.cargaAteHoje)}` }, `${pct(p.ocupacaoPct)} · ${horas(p.horas)}`),
          "Ninguém com carga mensal cadastrada.",
        ),
      ),
    ),
  );
}
