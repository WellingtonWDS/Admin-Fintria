// Campo de data com atalhos (Hoje, Amanhã, Mês que vem…). Envolve o <input type="date"> que já
// existe: o atalho preenche o valor e dispara "input" e "change", como se a pessoa tivesse digitado.
import { colocar, h, icon } from "../dom.js";
import { atalhosPara, dataDoAtalho, dentroDe, diaSemanaCurto } from "../shared/datas.js";
import { formatarDataCurta, hojeBrasil } from "../shared/tarefas.js";

let aberto = null;
function fechar() {
  aberto?.menu.remove();
  aberto?.botao.setAttribute("aria-expanded", "false");
  aberto = null;
  document.removeEventListener("pointerdown", fora, true);
  document.removeEventListener("keydown", teclas, true);
}
function fora(e) {
  if (aberto && !aberto.menu.contains(e.target) && !aberto.botao.contains(e.target)) fechar();
}
function teclas(e) {
  if (!aberto) return;
  const itens = [...aberto.menu.querySelectorAll("button:not(:disabled)")];
  const i = itens.indexOf(document.activeElement);
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation(); // não fecha a janela (dialog) em volta
    const b = aberto.botao;
    fechar();
    b.focus();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    itens[(i + (e.key === "ArrowDown" ? 1 : -1) + itens.length) % itens.length]?.focus();
  } else if (e.key === "Tab") fechar();
}

function abrir(botao, input, sentido, ponta) {
  if (aberto?.botao === botao) return fechar();
  fechar();
  const hoje = hojeBrasil();
  const menu = h(
    "div",
    { class: "date-menu", role: "menu", "aria-label": "Atalhos de data" },
    atalhosPara(sentido).map(([k, rotulo]) => {
      const dia = dataDoAtalho(k, hoje, ponta);
      return h(
        "button",
        {
          type: "button",
          role: "menuitem",
          class: input.value === dia ? "atual" : null,
          disabled: !dentroDe(dia, input.min, input.max),
          onclick: () => {
            input.value = dia;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            fechar();
            botao.focus();
          },
        },
        h("span", {}, rotulo),
        h("small", {}, `${diaSemanaCurto(dia)} ${formatarDataCurta(dia)}`),
      );
    }),
  );
  // Dentro de uma janela (dialog), o menu fica nela; senão, na página.
  (botao.closest("dialog") || document.body).append(menu);
  const r = botao.closest(".date-field").getBoundingClientRect();
  const alto = menu.offsetHeight;
  const largura = Math.max(220, menu.offsetWidth);
  menu.style.left = `${Math.max(8, Math.min(innerWidth - largura - 8, r.right - largura))}px`;
  menu.style.top = `${r.bottom + 6 + alto > innerHeight - 8 ? Math.max(8, r.top - alto - 6) : r.bottom + 6}px`;
  aberto = { menu, botao };
  botao.setAttribute("aria-expanded", "true");
  document.addEventListener("pointerdown", fora, true);
  document.addEventListener("keydown", teclas, true);
  (menu.querySelector("button.atual:not(:disabled)") || menu.querySelector("button:not(:disabled)"))?.focus();
}

// sentido: "passado" | "futuro" | "ambos" (quais atalhos aparecem).
// ponta: nos atalhos de mês, "inicio" (dia 1º) ou "fim" (último dia) do mês.
export function campoData(input, { sentido = "ambos", ponta = "inicio" } = {}) {
  const botao = h("button", { type: "button", class: "date-btn", title: "Atalhos de data", "aria-label": "Atalhos de data", "aria-haspopup": "menu", "aria-expanded": "false" }, icon("chevron"));
  botao.addEventListener("click", () => abrir(botao, input, sentido, ponta));
  const campo = h("span", { class: "date-field" });
  colocar(campo, input, botao);
  // Acompanha o campo desabilitado (somente leitura).
  const sincronizar = () => (botao.hidden = input.disabled || input.readOnly);
  sincronizar();
  new MutationObserver(sincronizar).observe(input, { attributes: true, attributeFilter: ["disabled", "readonly"] });
  return campo;
}
