// #/saude (só administrador): migrações que faltam aplicar na VPS, fila de avisos e fluxos do n8n.
import { api } from "../api.js";
import { anexar, colocar, formatDateTime, h, icon } from "../dom.js";
import { migracoesFaltando, situacaoFluxos } from "../shared/saude.js";

const RAW = "https://raw.githubusercontent.com/WellingtonWDS/admin-fintria/main/database/migrations";

// avisos(0) = "nenhum aviso", avisos(1) = "1 aviso", avisos(3) = "3 avisos".
const avisos = (n) => (n ? `${n} aviso${n > 1 ? "s" : ""}` : "nenhum aviso");
const maiuscula = (t) => t[0].toUpperCase() + t.slice(1);

const selo = (ok, textoOk, textoRuim) => h("span", { class: `badge ${ok ? "badge-ok" : "badge-warn"}` }, ok ? textoOk : textoRuim);

function painel(titulo, iconeNome, situacao, corpo, lista = null) {
  return h(
    "section",
    { class: "card dash-panel" },
    h("div", { class: "dash-panel-head" }, h("h2", {}, icon(iconeNome), titulo), situacao),
    h("div", { class: "dash-body" }, lista, h("div", { class: "dash-msg stack" }, corpo)),
  );
}

const comandos = (m) => {
  const f = `${m}.sql`;
  return [
    `curl -fsSL ${RAW}/${f} -o /tmp/${f}`,
    `docker cp /tmp/${f} postgres_apps:/tmp/${f}`,
    `docker exec postgres_apps psql -U postgres -d fintria_admin -v ON_ERROR_STOP=1 -f /tmp/${f}`,
  ].join("\n");
};

function migracoes(esperadas, aplicadas) {
  const faltando = migracoesFaltando(esperadas, aplicadas);
  const ultima = aplicadas.at(-1);
  return painel(
    "Migrações do banco",
    "box",
    selo(!faltando.length, "Em dia", `${faltando.length} para aplicar`),
    [
      h("p", { class: "muted small" }, ultima ? `Mais recente aplicada na VPS: ${ultima}.` : "Não foi possível ler as migrações aplicadas."),
      faltando.length
        ? [
            h("p", {}, "Aplique na VPS, nesta ordem, os comandos de cada migração:"),
            faltando.map((m) => h("div", {}, h("strong", {}, m), h("pre", { class: "support-text whats-preview" }, comandos(m)))),
          ]
        : h("p", {}, "Todas as migrações do sistema estão aplicadas."),
    ],
  );
}

function fila(o) {
  const ok = !o.stuck;
  return painel(
    "Fila de avisos",
    "bell",
    selo(ok, "Andando", "Parada"),
    [
      h("p", {}, `${maiuscula(avisos(o.pending))} aguardando envio. ${maiuscula(avisos(o.failed7d))} sem envio nos últimos 7 dias.`),
      ok ? null : h("p", {}, `${maiuscula(avisos(o.stuck))} parado${o.stuck > 1 ? "s" : ""} desde ${formatDateTime(o.oldestStuck)}. Confira se o fluxo 4 (Reenviar avisos) está ativo no n8n.`),
      o.lastError ? h("p", { class: "muted small" }, `Último erro de envio: ${o.lastError}`) : null,
    ],
  );
}

function fluxos(heartbeats, agora) {
  const lista = situacaoFluxos(heartbeats, agora);
  const parados = lista.filter((f) => f.atrasado).length;
  return painel(
    "Fluxos do n8n",
    "tool",
    selo(!parados, "Rodando", `${parados} parado${parados > 1 ? "s" : ""}`),
    h("p", { class: "muted small" }, "Parado = não rodou no horário em que deveria. Abra o fluxo no n8n e confira se está ativo e as últimas execuções."),
    h(
      "ul",
      { class: "dash-list" },
      lista.map((f) =>
        h(
          "li",
          {},
          h(
            "div",
            { class: "dash-row" },
            h("div", { class: "dash-item" }, h("strong", {}, f.nome), h("span", {}, f.ultima ? `Última vez: ${formatDateTime(f.ultima)}` : "Ainda sem registro"), h("span", {}, f.quando)),
            f.regra ? selo(!f.atrasado, "Em dia", "Parado") : h("span", { class: "badge badge-off" }, "Sob demanda"),
          ),
        ),
      ),
    ),
  );
}

export async function renderSaude({ page }) {
  const corpo = h("div", { class: "stack" }, h("p", { class: "muted" }, "Carregando…"));
  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Saúde do sistema"), h("p", { class: "page-desc" }, "Confira se o banco está atualizado e se os avisos e os fluxos do n8n estão rodando."))),
    corpo,
  );
  try {
    const { expected, health } = await api("/api/health");
    if (!health) return colocar(corpo, migracoes(expected, expected.filter((m) => m < "047")), h("p", { class: "muted small" }, "Depois de aplicar a 047, a tela mostra também a fila de avisos e os fluxos do n8n."));
    colocar(corpo, migracoes(expected, health.migrations), fila(health.outbox), fluxos(health.heartbeats, health.now));
  } catch (e) {
    colocar(corpo, h("p", { class: "muted" }, e.message));
  }
}
