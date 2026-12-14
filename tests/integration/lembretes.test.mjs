// Lembretes de tempo: aparelhos inscritos, preferências, aviso de teste, regras do banco
// (sem cronômetro, cronômetro longo, fechar o dia) e a chamada do n8n que envia os avisos.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { chavesVapid, decifrar, navegador } from "../helpers/webpush.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const SECRET = randomBytes(32).toString("hex");
const { env: VAPID } = chavesVapid();
const enviados = []; // avisos que chegaram ao "serviço de push"
const hoje = hojeBrasil();

// O serviço de push é falso: guarda o que recebe. Endereços com "vencido" respondem 410.
async function fakeFetch(url, init) {
  if (String(url).startsWith("https://push.exemplo.test/")) {
    enviados.push({ url: String(url), init });
    return new Response(null, { status: String(url).includes("vencido") ? 410 : 201 });
  }
  return fetch(url, init);
}

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = createDevServer({
    fetchImpl: fakeFetch,
    env: {
      AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
      DB_API_URL: db.apiUrl,
      DB_JWT_SECRET: db.jwtSecret,
      DB_ALLOW_LOCAL_HTTP: "true",
      N8N_SECRET: SECRET,
      ...VAPID,
    },
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

const n8n = async (corpo) => {
  const texto = JSON.stringify(corpo);
  const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
  return { status: r.status, data: await r.json() };
};
// Regras do banco num "agora" escolhido (como a integração).
const CLAIMS = '{"role":"adm_identity_gateway","iss":"fintria-admin-api","aud":"fintria-admin-postgrest","purpose":"integration"}';
// O registro do envio guarda a hora real; aqui ele recebe a hora simulada, para as regras de
// intervalo (90 min, 2 por dia) valerem a qualquer hora em que o teste rode.
const tomar = (quando, util = true) => {
  const antes = Number(db.psql("SELECT coalesce(max(id), 0) FROM adm_private.reminder_log;").trim());
  const saida = db.psql(`SELECT set_config('request.jwt.claims', '${CLAIMS}', false); SELECT adm_api.int_reminders_take(${util}, ${quando})::text;`);
  db.psql(`UPDATE adm_private.reminder_log SET sent_at = ${quando} WHERE id > ${antes};`);
  return JSON.parse(saida.trim().split("\n").at(-1)).items;
};
const as = (hora) => `('${hoje} ${hora}'::timestamp AT TIME ZONE 'America/Sao_Paulo')`;

describe("lembretes de tempo", () => {
  let ana, anaId, cId, nav;
  const prefs = { idle: true, longRunning: true, dayEnd: true, dayEndEmail: true, workStart: "08:00", workEnd: "18:00", idleMinutes: 30, longHours: 1 };

  test("preparação e preferências", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)013_lembretes(,|$)/);
    const u = await admin.request("/api/users", { action: "create", name: "Ana Teste", email: "ana@teste.local", password: SENHA, modules: [{ key: "tarefas", access: "write" }], team: { role: "operador", scope: "linked", monthlyHours: 200 } });
    assert.equal(u.status, 201, u.text);
    anaId = u.data.user.id;
    ana = client(base);
    assert.equal((await ana.login("ana@teste.local", SENHA)).status, 200);
    const e = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Alfa Ltda", status: "ativa", members: [{ userId: anaId, lead: true }] } });
    cId = e.data.company.id;

    const r = await ana.request("/api/account?view=reminders");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.publicKey, VAPID.VAPID_PUBLIC_KEY);
    assert.deepEqual(r.data.devices, []);
    assert.equal(r.data.prefs.workEnd, "18:00");
    assert.equal(r.data.prefs.dayEndEmail, false);
    assert.equal((await ana.request("/api/account", { action: "reminders", prefs: { ...prefs, workStart: "04:00" } })).status, 400);
    assert.equal((await ana.request("/api/account", { action: "reminders", prefs: { ...prefs, idleMinutes: 5 } })).status, 400);
    assert.equal((await ana.request("/api/account", { action: "reminders", prefs: { ...prefs, idle: "sim" } })).status, 400);
    const s = await ana.request("/api/account", { action: "reminders", prefs });
    assert.equal(s.status, 200, s.text);
    assert.deepEqual(s.data.prefs, prefs);
  });

  test("aparelhos: inscrever, aviso de teste e inscrição vencida", async () => {
    assert.equal((await ana.request("/api/account", { action: "pushTest" })).status, 409);
    nav = navegador();
    const vencido = navegador("https://push.exemplo.test/envio/vencido");
    assert.equal((await ana.request("/api/account", { action: "pushSubscribe", ...nav.inscricao, endpoint: "http://inseguro.test/x" })).status, 400);
    assert.equal((await ana.request("/api/account", { action: "pushSubscribe", ...nav.inscricao, p256dh: "curta" })).status, 400);
    for (const n of [nav, vencido]) assert.equal((await ana.request("/api/account", { action: "pushSubscribe", ...n.inscricao })).status, 201);
    assert.equal((await ana.request("/api/account?view=reminders")).data.devices.length, 2);
    enviados.length = 0;
    const t = await ana.request("/api/account", { action: "pushTest" });
    assert.equal(t.status, 200, t.text);
    assert.deepEqual(t.data, { sent: 1, total: 2 });
    const ok = enviados.find((x) => !x.url.includes("vencido"));
    assert.equal(JSON.parse(decifrar(ok.init.body, nav.ua, nav.auth)).title, "Aviso de teste");
    // A vencida (410) sai da lista.
    assert.equal((await ana.request("/api/account?view=reminders")).data.devices.length, 1);
    // Outra pessoa não vê nem apaga o aparelho da Ana.
    assert.equal((await admin.request("/api/account?view=reminders")).data.devices.length, 0);
  });

  test("regra: sem cronômetro no horário (no máximo 2 por dia, com intervalo)", () => {
    assert.deepEqual(tomar(as("10:00"), false).filter((i) => i.userId === anaId), []); // feriado/fim de semana
    assert.deepEqual(tomar(as("08:20")).filter((i) => i.userId === anaId), []); // ainda dentro dos 30 min do início
    const a = tomar(as("10:00")).filter((i) => i.userId === anaId);
    assert.deepEqual(a.map((i) => i.kind), ["sem_cronometro"]);
    assert.equal(a[0].push.length, 1);
    assert.deepEqual(tomar(as("10:15")).filter((i) => i.userId === anaId), []); // menos de 90 min
    assert.deepEqual(tomar(as("11:45")).filter((i) => i.userId === anaId).map((i) => i.kind), ["sem_cronometro"]);
    assert.deepEqual(tomar(as("14:00")).filter((i) => i.userId === anaId), []); // já foram 2 hoje
  });

  test("regra: fechar o dia depois do expediente (push e e-mail, uma vez)", () => {
    assert.deepEqual(tomar(as("17:50")).filter((i) => i.kind === "fechar_dia"), []);
    const f = tomar(as("18:30")).filter((i) => i.userId === anaId);
    assert.deepEqual(f.map((i) => i.kind), ["fechar_dia"]); // e não "sem cronômetro" (fora do expediente)
    assert.equal(f[0].email, true);
    assert.equal(f[0].emailTo, "ana@teste.local");
    assert.equal(f[0].data.daily, 8 * 3600);
    assert.deepEqual(tomar(as("19:00")).filter((i) => i.kind === "fechar_dia"), []);
    assert.deepEqual(tomar(as("20:31")).filter((i) => i.kind === "fechar_dia"), []);
  });

  test("n8n: cronômetro longo vira aviso cifrado no aparelho", async () => {
    assert.equal((await ana.request("/api/time", { action: "timer", op: "start", company: cId })).status, 200);
    // Ligado "há 70 minutos", sem atravessar a meia-noite (o encerramento automático fecharia).
    db.psql(`UPDATE adm_private.time_sessions SET started_at = greatest(now() - interval '70 minutes', ('${hoje}'::timestamp AT TIME ZONE 'America/Sao_Paulo') + interval '1 minute') WHERE user_id = '${anaId}' AND ended_at IS NULL;`);
    const longa = Number(db.psql(`SELECT extract(epoch FROM now() - started_at)::int FROM adm_private.time_sessions WHERE user_id = '${anaId}' AND ended_at IS NULL;`)) >= 3600;
    enviados.length = 0;
    const r = await n8n({ action: "reminders" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.pushReady, true);
    assert.equal(typeof r.data.businessDay, "boolean");
    assert.ok(Array.isArray(r.data.emails));
    if (longa) {
      const msg = enviados.map((x) => JSON.parse(decifrar(x.init.body, nav.ua, nav.auth))).find((m) => m.tag === "cronometro-longo");
      assert.ok(msg, "aviso de cronômetro longo enviado");
      assert.match(msg.body, /Alfa Ltda/);
      assert.equal(msg.url, "/#/inicio");
      // Não repete na próxima rodada.
      enviados.length = 0;
      await n8n({ action: "reminders" });
      assert.equal(enviados.filter((x) => JSON.parse(decifrar(x.init.body, nav.ua, nav.auth)).tag === "cronometro-longo").length, 0);
    }
    assert.equal((await ana.request("/api/time", { action: "timer", op: "stop" })).status, 200);
  });

  test("desinscrever", async () => {
    assert.equal((await ana.request("/api/account", { action: "pushUnsubscribe", endpoint: nav.inscricao.endpoint })).status, 200);
    assert.deepEqual((await ana.request("/api/account?view=reminders")).data.devices, []);
  });
});
