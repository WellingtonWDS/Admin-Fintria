import { MODULE_ICONS, accessLabel, h, icon } from "../dom.js";

export function renderInicio({ user, page }) {
  const primeiro = user.name.split(/\s+/)[0];
  page.append(
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, `Olá, ${primeiro}`), h("p", {}, "Escolha um módulo para começar."))),
  );
  if (!user.modules.length) {
    page.append(
      h(
        "div",
        { class: "card" },
        h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Nenhum módulo liberado ainda"), h("p", {}, "Peça a um administrador para liberar os módulos que você vai usar.")),
      ),
    );
    return;
  }
  page.append(
    h(
      "div",
      { class: "grid-cards" },
      user.modules.map((m) =>
        h(
          "a",
          { class: "card module-card", href: `#/m/${m.key}` },
          h("div", { class: "icon" }, icon(MODULE_ICONS[m.key] || "box")),
          h("h2", {}, m.name),
          h("p", {}, m.description),
          h(
            "div",
            { class: "row" },
            m.available ? h("span", { class: "badge badge-ok" }, "Disponível") : h("span", { class: "badge badge-warn" }, "Em breve"),
            h("span", { class: "badge" }, accessLabel(m.access)),
          ),
        ),
      ),
    ),
  );
}
