// Diálogos da Agenda: ver um compromisso, criar/editar e ver um evento do Google.
import { api } from "../../api.js";
import { formatDateTime, h, icon, openDialog, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { dataDe, eventoParaFormulario, horaDe, minutosDe, validarEvento } from "../../shared/agenda.js";
import { diasEntre, formatarDataCurta, formatarDataLonga, somarDias } from "../../shared/tarefas.js";

const campo = (rotulo, el, dica) => h("label", { class: "field" }, h("span", {}, rotulo), el, dica ? h("span", { class: "hint" }, dica) : null);
const nome = (team, id) => team.find((t) => t.id === id)?.name || "Pessoa sem acesso à agenda";
const ehLink = (v) => /^https?:\/\/\S+$/i.test(v || "");
const ESTADOS = { ok: "No Google", pendente: "Aguardando envio", erro: "Não enviado" };

// "Seg, 14/12 · 09:00 – 10:00" ou "14/12 a 16/12 (dia inteiro)".
export function quando(ev) {
  const d1 = dataDe(ev.start);
  const d2 = dataDe(ev.end);
  if (ev.allDay) return d1 === d2 ? `${formatarDataLonga(d1)} · dia inteiro` : `${formatarDataCurta(d1)} a ${formatarDataCurta(d2)} · dia inteiro`;
  if (d1 === d2 || (diasEntre(d1, d2) === 1 && horaDe(ev.end) === "00:00"))
    return `${formatarDataLonga(d1)} · ${horaDe(ev.start)} – ${horaDe(ev.end) === "00:00" ? "24:00" : horaDe(ev.end)}`;
  return `${formatarDataCurta(d1)} ${horaDe(ev.start)} a ${formatarDataCurta(d2)} ${horaDe(ev.end)}`;
}

function cabecalho(titulo, sub) {
  return h("div", { class: "dialog-head" }, h("h2", {}, titulo), sub ? h("p", { class: "muted small" }, sub) : null);
}

// Detalhes de um compromisso do sistema. Devolve "mudou" quando algo foi alterado.
export async function verEvento(ev, dados) {
  let mudou = false;
  let atual = ev;
  while (true) {
    const acao = await openDialog((close) => {
      const pessoas = [atual.ownerId, ...atual.participants];
      const sync = new Map(atual.sync.map((s) => [s.userId, s]));
      const comPendencia = atual.sync.some((s) => s.state !== "ok");
      return h(
        "div",
        { class: "dialog" },
        cabecalho(atual.title, quando(atual)),
        h(
          "div",
          { class: "dialog-body" },
          h(
            "dl",
            { class: "kv" },
            h("dt", {}, "Empresa"),
            h("dd", {}, atual.company || "Geral da Fintria"),
            atual.location ? [h("dt", {}, "Local"), h("dd", {}, ehLink(atual.location) ? h("a", { href: atual.location, target: "_blank", rel: "noopener noreferrer" }, atual.location) : atual.location)] : null,
            h("dt", {}, "Quem participa"),
            h(
              "dd",
              { class: "agenda-people" },
              pessoas.map((id) => {
                const s = sync.get(id);
                return h(
                  "span",
                  { class: "agenda-person" },
                  nome(dados.team, id),
                  id === atual.ownerId ? h("span", { class: "muted small" }, " (criou)") : null,
                  s ? h("span", { class: `badge ${s.state === "ok" ? "badge-ok" : s.state === "erro" ? "badge-warn" : ""}`, title: s.error || "" }, ESTADOS[s.state] || s.state) : null,
                );
              }),
            ),
            atual.private ? [h("dt", {}, "Visibilidade"), h("dd", {}, icon("lock"), " Particular: só quem participa vê")] : null,
            h("dt", {}, "Alterado"),
            h("dd", {}, `${formatDateTime(atual.updatedAt)}${atual.updatedBy ? ` por ${atual.updatedBy}` : ""}`),
          ),
          atual.description ? h("div", { class: "formula pre" }, atual.description) : null,
          atual.sync.some((s) => s.state === "erro")
            ? h("div", { class: "alert alert-warn" }, "Não foi possível enviar para o Google de alguém: ", atual.sync.find((s) => s.state === "erro").error || "tente de novo.")
            : null,
        ),
        h(
          "div",
          { class: "dialog-foot" },
          atual.canDelete ? h("button", { class: "btn btn-ghost spacer", type: "button", onclick: () => close("excluir") }, icon("trash"), "Excluir") : null,
          atual.canEdit && comPendencia ? h("button", { class: "btn", type: "button", onclick: () => close("sync") }, "Enviar ao Google de novo") : null,
          h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar"),
          atual.canEdit ? h("button", { class: "btn btn-primary", type: "button", onclick: () => close("editar") }, icon("edit"), "Editar") : null,
        ),
      );
    });
    try {
      if (acao === "editar") {
        const salvo = await editarEvento(atual, dados);
        if (!salvo) continue;
        mudou = true;
        atual = salvo;
        continue;
      }
      if (acao === "excluir") {
        if (!confirm(`Excluir "${atual.title}"? ${atual.sync.length ? "Ele também sai do Google Agenda de quem participa." : ""}`)) continue;
        await api("/api/agenda", { action: "delete", id: atual.id, revision: atual.revision });
        toast("Compromisso excluído.");
        return true;
      }
      if (acao === "sync") {
        atual = (await api("/api/agenda", { action: "sync", id: atual.id })).event;
        mudou = true;
        toast(atual.sync.every((s) => s.state === "ok") ? "Enviado ao Google." : "Ainda há envios pendentes.", atual.sync.every((s) => s.state === "ok") ? "info" : "error");
        continue;
      }
    } catch (e) {
      toast(e.message, "error");
      continue;
    }
    return mudou;
  }
}

// Formulário de compromisso. inicial: {date, startTime?, company?}. Devolve o compromisso salvo.
export async function editarEvento(ev, dados, inicial = {}) {
  const v = ev
    ? eventoParaFormulario(ev)
    : {
        title: "",
        description: "",
        location: "",
        allDay: !inicial.startTime,
        date: inicial.date,
        endDate: inicial.date,
        startTime: inicial.startTime || "09:00",
        endTime: inicial.startTime ? horaMais(inicial.startTime, 60) : "10:00",
        participants: [],
        private: false,
      };
  if (v.allDay && !v.startTime) {
    v.startTime = "09:00";
    v.endTime = "10:00";
  }
  const dono = ev ? ev.ownerId : dados.me;
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const titulo = h("input", { class: "input", type: "text", maxlength: 160, value: v.title, required: true, placeholder: "Ex.: Reunião de fechamento" });
    const empresa = h(
      "select",
      { class: "input" },
      h("option", { value: "" }, "Geral da Fintria (sem empresa)"),
      dados.companies.map((c) => h("option", { value: c.id, selected: (ev ? ev.companyId : inicial.company) === c.id }, c.name)),
    );
    const diaInteiro = h("input", { type: "checkbox", checked: v.allDay });
    const data1 = h("input", { class: "input", type: "date", value: v.date, required: true });
    const data2 = h("input", { class: "input", type: "date", value: v.endDate, required: true });
    const hora1 = h("input", { class: "input", type: "time", value: v.startTime, step: 300 });
    const hora2 = h("input", { class: "input", type: "time", value: v.endTime, step: 300 });
    const local = h("input", { class: "input", type: "text", maxlength: 500, value: v.location, placeholder: "Endereço, sala ou link da videochamada" });
    const desc = h("textarea", { class: "input", rows: 4, maxlength: 5000 }, v.description);
    const particular = h("input", { type: "checkbox", checked: v.private });
    const marcados = new Set(v.participants);
    const outros = dados.team.filter((t) => t.id !== dono);
    const pessoas = outros.length
      ? h(
          "div",
          { class: "agenda-pick" },
          outros.map((t) => {
            const cb = h("input", { type: "checkbox", checked: marcados.has(t.id), onchange: () => (cb.checked ? marcados.add(t.id) : marcados.delete(t.id)) });
            return h("label", { class: "switch" }, cb, t.name, t.google ? h("span", { class: "muted small" }, " · Google conectado") : null);
          }),
        )
      : h("p", { class: "muted small" }, "Ninguém mais tem acesso à Agenda.");
    const horas = [hora1, hora2];
    const ajustar = () => {
      for (const x of horas) x.closest(".field").hidden = diaInteiro.checked;
    };
    diaInteiro.addEventListener("change", ajustar);
    // Mudar o início leva o término junto (mesma duração).
    let antes = { d: data1.value, t: hora1.value };
    const mover = () => {
      if (data1.value && antes.d && data2.value) {
        const nova = somarDias(data2.value, diasEntre(antes.d, data1.value));
        data2.value = nova < data1.value ? data1.value : nova;
      }
      if (hora1.value && antes.t && hora2.value && data1.value === data2.value) hora2.value = horaMais(hora2.value, minutosDe(hora1.value) - minutosDe(antes.t));
      antes = { d: data1.value, t: hora1.value };
    };
    data1.addEventListener("change", mover);
    hora1.addEventListener("change", mover);

    const salvar = async (e) => {
      e.preventDefault();
      const event = {
        title: titulo.value,
        description: desc.value,
        location: local.value,
        allDay: diaInteiro.checked,
        date: data1.value,
        endDate: data2.value,
        startTime: hora1.value,
        endTime: hora2.value,
        participants: [...marcados].filter((id) => id !== dono),
        private: particular.checked,
      };
      const botao = e.submitter;
      try {
        validarEvento(event);
        if (botao) botao.disabled = true;
        const r = await api("/api/agenda", { action: "save", id: ev?.id, revision: ev?.revision, company: empresa.value || null, event });
        const falhou = r.event.sync.some((s) => s.state === "erro");
        toast(falhou ? "Salvo, mas não foi possível enviar para o Google de todos." : "Compromisso salvo.", falhou ? "error" : "info");
        close(r.event);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
        if (botao) botao.disabled = false;
      }
    };
    const form = h(
      "form",
      { class: "dialog dialog-wide", onsubmit: salvar },
      cabecalho(ev ? "Editar compromisso" : "Novo compromisso", ev ? null : "Quem participa e tem o Google conectado recebe o compromisso no próprio Google Agenda."),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        campo("Título", titulo),
        h("div", { class: "two" }, campo("Empresa", empresa), h("label", { class: "switch agenda-allday" }, diaInteiro, "Dia inteiro")),
        h("div", { class: "two" }, campo("Início", campoData(data1)), campo("Horário de início", hora1)),
        h("div", { class: "two" }, campo("Término", campoData(data2, { ponta: "fim" })), campo("Horário de término", hora2)),
        campo("Local ou link", local),
        h("div", { class: "field" }, h("span", {}, "Participantes"), pessoas),
        campo("Descrição", desc),
        h("label", { class: "switch" }, particular, "Particular (só quem participa vê)"),
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
    );
    queueMicrotask(ajustar);
    return form;
  });
}

function horaMais(hhmm, min) {
  const t = Math.min(23 * 60 + 55, Math.max(0, minutosDe(hhmm) + min));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

// Evento do Google (só leitura aqui).
export function verGoogle(g) {
  return openDialog((close) =>
    h(
      "div",
      { class: "dialog" },
      cabecalho(g.title, quando(g)),
      h(
        "div",
        { class: "dialog-body" },
        g.location ? h("dl", { class: "kv" }, h("dt", {}, "Local"), h("dd", {}, ehLink(g.location) ? h("a", { href: g.location, target: "_blank", rel: "noopener noreferrer" }, g.location) : g.location)) : null,
        h("p", { class: "muted small" }, "Evento do seu Google Agenda. Só você vê aqui; para alterar, abra no Google."),
      ),
      h(
        "div",
        { class: "dialog-foot" },
        h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar"),
        g.link ? h("a", { class: "btn btn-primary", href: g.link, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Abrir no Google Agenda") : null,
      ),
    ),
  );
}
