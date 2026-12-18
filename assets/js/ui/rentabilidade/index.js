// Módulo Rentabilidade: visão do mês, tendência (12 meses + projeção), revisão de planos e simulador.
// #/m/rentabilidade[/mes|tendencia|revisar|simulador]
// Os cálculos vêm de /api/profit (assets/js/shared/rentabilidade.js no servidor).
import { api } from "../../api.js";
import { colocar, h, toast } from "../../dom.js";
import { rotuloMesLongo, somarMeses } from "../../shared/rentabilidade.js";
import { renderCapacidade } from "./capacidade.js";
import { renderMes } from "./mes.js";
import { renderRevisao } from "./revisao.js";
import { renderSimulador } from "./simulador.js";
import { renderTendencia } from "./tendencia.js";

const CHAVE = "fintria.rentabilidade";
const ABAS = [
  ["mes", "Visão do mês"],
  ["tendencia", "Tendência e indicadores"],
  ["revisar", "Revisar planos"],
  ["simulador", "Simulador"],
  ["capacidade", "Capacidade"],
];

export async function renderRentabilidade(ctx) {
  // Interruptores e aba ficam no navegador; o mês escolhido só vale até fechar a aba.
  const guardado = (() => {
    try {
      return JSON.parse(localStorage.getItem(CHAVE)) || {};
    } catch {
      return {};
    }
  })();
  const [abaRota] = ctx.rota || [];
  const aba = ABAS.some(([k]) => k === abaRota) ? abaRota : ABAS.some(([k]) => k === guardado.aba) ? guardado.aba : "mes";
  const estado = { mes: sessionStorage.getItem(`${CHAVE}.mes`), admin: !!guardado.admin, inativas: !!guardado.inativas, aba };
  const guardar = () => {
    localStorage.setItem(CHAVE, JSON.stringify({ admin: estado.admin, inativas: estado.inativas, aba: estado.aba }));
    sessionStorage.setItem(`${CHAVE}.mes`, estado.mes);
  };
  let dados;

  const abas = h("nav", { class: "tabs", "aria-label": "Seções da rentabilidade" });
  const barra = h("div", { class: "rent-bar" });
  const conteudo = h("div", { class: "stack" });
  colocar(ctx.page.appendChild(h("div", { class: "stack" })), abas, barra, conteudo);

  async function carregar() {
    const q = new URLSearchParams();
    if (estado.mes) q.set("month", estado.mes.slice(0, 7));
    if (estado.admin) q.set("admin", "1");
    if (estado.inativas) q.set("inactive", "1");
    try {
      dados = await api(`/api/profit?${q}`);
    } catch (e) {
      return toast(e.message, "error");
    }
    estado.mes = dados.month;
    guardar();
    desenhar();
  }

  function interruptor(campo, texto, dica) {
    const cb = h("input", { type: "checkbox", checked: estado[campo] });
    cb.addEventListener("change", () => {
      estado[campo] = cb.checked;
      carregar();
    });
    return h("label", { class: "switch small", title: dica }, cb, texto);
  }

  function desenhar() {
    colocar(
      abas,
      ABAS.map(([k, t]) =>
        h("a", { href: `#/m/rentabilidade/${k}`, "aria-current": k === estado.aba ? "page" : null }, t),
      ),
    );
    const mudar = (n) => {
      estado.mes = somarMeses(dados.month, n);
      carregar();
    };
    colocar(
      barra,
      h(
        "div",
        { class: "row nowrap" },
        h("button", { class: "btn btn-sm", type: "button", "aria-label": "Mês anterior", onclick: () => mudar(-1) }, "‹"),
        h("strong", { class: "date-title" }, rotuloMesLongo(dados.month)),
        h("button", { class: "btn btn-sm", type: "button", "aria-label": "Próximo mês", onclick: () => mudar(1) }, "›"),
        dados.month !== `${dados.today.slice(0, 7)}-01`
          ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => ((estado.mes = null), carregar()) }, "Mês atual")
          : h("span", { class: "badge badge-warn" }, "Mês em andamento"),
      ),
      h(
        "div",
        { class: "row" },
        interruptor("admin", "Incluir horas do admin", "Conta o tempo apontado por administradores no valor do minuto e na capacidade."),
        interruptor("inativas", "Incluir empresas suspensas/encerradas", "Considera a receita e o tempo de empresas que não estão ativas."),
      ),
    );
    const c = { ...ctx, area: conteudo, dados, admin: estado.admin, recarregar: carregar };
    if (estado.aba === "tendencia") return renderTendencia(c);
    if (estado.aba === "revisar") return renderRevisao(c);
    if (estado.aba === "simulador") return renderSimulador(c);
    if (estado.aba === "capacidade") return renderCapacidade(c);
    return renderMes(c);
  }

  await carregar();
}
