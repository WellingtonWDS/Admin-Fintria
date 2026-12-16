// Fase 14a: acesso do aplicativo da área de trabalho (chave por aparelho, token Bearer),
// envio de períodos registrados sem internet e lembretes entregues ao aplicativo.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const NOVA = "SenhaNova12345";

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123", senhaProvisoria: true });
  // Só a Ana fica com senha provisória; o admin já trocou.
  db.psql("UPDATE adm_private.users SET must_change_password = false WHERE email = 'admin@teste.local';");
  server = createDevServer({
    env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true" },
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

// Chamadas como o aplicativo: sem cookie e sem Origin.
async function app(path, body, token) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, data, text };
}
const minutosEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const CLAIMS = '{"role":"adm_identity_gateway","iss":"fintria-admin-api","aud":"fintria-admin-postgrest","purpose":"integration"}';

describe("aplicativo da área de trabalho", () => {
  let ana, anaId, aId, chave, token;

  test("preparação", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)024_aparelhos(,|$)/);
    const u = await admin.request("/api/users", { action: "create", name: "Ana Teste", email: "ana@teste.local", password: SENHA, modules: [{ key: "tarefas", access: "write" }], team: { role: "operador", scope: "linked", monthlyHours: 200 } });
    assert.equal(u.status, 201, u.text);
    anaId = u.data.user.id;
    const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Alfa Ltda", status: "ativa", members: [{ userId: anaId, lead: true }] } });
    assert.equal(r.status, 201, r.text);
    aId = r.data.company.id;
  });

  test("login no aplicativo: senha provisória é recusada; depois da troca, recebe a chave", async () => {
    const provisoria = await app("/api/device", { action: "login", email: "ana@teste.local", password: SENHA, name: "Notebook da Ana", platform: "Windows" });
    assert.equal(provisoria.status, 403, provisoria.text);
    assert.match(provisoria.data.error, /senha provisória/);
    // A sessão aberta pela tentativa foi encerrada.
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.sessions WHERE user_id = '${anaId}' AND revoked_at IS NULL;`).trim(), "0");

    ana = client(base);
    assert.equal((await ana.login("ana@teste.local", SENHA)).status, 200);
    assert.equal((await ana.request("/api/account", { action: "changePassword", currentPassword: SENHA, newPassword: NOVA })).status, 200);

    assert.equal((await app("/api/device", { action: "login", email: "ana@teste.local", password: "errada123456", name: "X" })).status, 401);
    const r = await app("/api/device", { action: "login", email: "ana@teste.local", password: NOVA, name: "Notebook da Ana", platform: "Windows", version: "0.1.0" });
    assert.equal(r.status, 200, r.text);
    assert.match(r.data.deviceToken, /^fad_[A-Za-z0-9_-]{43}$/);
    assert.ok(r.data.accessToken && r.data.expiresAt > Date.now());
    assert.equal(r.data.device.name, "Notebook da Ana");
    chave = r.data.deviceToken;
    token = r.data.accessToken;
    // O banco guarda só o hash.
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.devices WHERE token_hash LIKE 'fad_%';`).trim(), "0");
  });

  test("token Bearer: só nas rotas do aplicativo e não vale como cookie", async () => {
    const me = await app("/api/device?view=me", null, token);
    assert.equal(me.status, 200, me.text);
    assert.equal(me.data.user.email, "ana@teste.local");
    assert.equal(me.data.device.current, true);
    assert.equal((await app("/api/time?view=current", null, token)).status, 200);
    assert.equal((await app("/api/tasks?view=day&user=mine", null, token)).status, 200);
    // Gravação sem Origin, só com o token.
    const st = await app("/api/time", { action: "timer", op: "start", company: aId }, token);
    assert.equal(st.status, 200, st.text);
    assert.equal(st.data.session.companyName, "Alfa Ltda");
    // Outras rotas não aceitam o token.
    assert.equal((await app("/api/account?view=devices", null, token)).status, 401);
    // Token do aplicativo usado como cookie, ou cookie usado como token: recusados.
    const comoCookie = await fetch(`${base}/api/time?view=current`, { headers: { cookie: `fa_session=${token}` } });
    assert.equal(comoCookie.status, 401);
    const cookieComoToken = ana.cookie.split("=").slice(1).join("=");
    assert.equal((await app("/api/time?view=current", null, cookieComoToken)).status, 401);
    // Sem token, a gravação continua exigindo a mesma origem.
    assert.equal((await app("/api/time", { action: "timer", op: "pause" })).status, 403);
  });

  test("renovar o token com a chave; uma sessão por aparelho", async () => {
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: "fad_" + "x".repeat(43) })).status, 401);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: "outra" })).status, 401);
    const r = await app("/api/device", { action: "refresh", deviceToken: chave, version: "0.1.1" });
    assert.equal(r.status, 200, r.text);
    // O token anterior deixa de valer.
    assert.equal((await app("/api/time?view=current", null, token)).status, 401);
    token = r.data.accessToken;
    assert.equal((await app("/api/time?view=current", null, token)).status, 200);
    const lista = await ana.request("/api/account?view=devices");
    assert.equal(lista.status, 200);
    assert.equal(lista.data.devices.length, 1);
    assert.equal(lista.data.devices[0].version, "0.1.1");
    assert.equal(lista.data.devices[0].current, false);
  });

  test("sem internet: períodos entram só na parte livre, uma vez só", async () => {
    // O cronômetro aberto no servidor foi parado no aplicativo, sem internet, há 50 minutos.
    const aberto = (await app("/api/time?view=current", null, token)).data.session;
    db.psql(`UPDATE adm_private.time_sessions SET started_at = now() - interval '3 hours', last_seen_at = now() - interval '2 hours' WHERE id = '${aberto.id}';`);
    const agora = Date.now();
    const iso = (min) => new Date(agora - min * 60000).toISOString();
    // Já existe um registro das 100 às 80 min atrás? Não: o aberto vai de 180 a 50 min atrás.
    const p1 = { id: randomUUID(), company: aId, start: iso(60), end: iso(30) }; // 10 min sobrepostos ao aberto
    const p2 = { id: randomUUID(), company: aId, start: iso(170), end: iso(120) }; // todo sobreposto
    const p3 = { id: randomUUID(), company: aId, start: iso(25), end: iso(5), routine: "nao-existe", key: "2026-01-01" };
    const r = await app("/api/time", { action: "sync", items: [p1, p2, p3], close: { id: aberto.id, at: iso(50) } }, token);
    assert.equal(r.status, 200, r.text);
    const [r1, r2, r3] = r.data.results;
    assert.equal(r1.status, "parcial");
    assert.ok(Math.abs(r1.seconds - 20 * 60) <= 2, String(r1.seconds));
    assert.equal(r2.status, "sobreposto");
    assert.equal(r3.status, "ok");
    const fechado = JSON.parse(db.psql(`SELECT row_to_json(t)::text FROM adm_private.time_sessions t WHERE id = '${aberto.id}';`).trim());
    assert.ok(Math.abs(minutosEntre(fechado.ended_at, new Date(agora).toISOString()) - 50) <= 1);
    // Reenvio (a resposta se perdeu): nada entra de novo.
    const de = await app("/api/time", { action: "sync", items: [p1, p3] }, token);
    assert.deepEqual(de.data.results.map((x) => x.status), ["ja_enviado", "ja_enviado"]);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.time_sessions WHERE user_id = '${anaId}' AND deleted_at IS NULL;`).trim(), "3");
    // Validações.
    assert.equal((await app("/api/time", { action: "sync", items: [{ ...p1, id: "x" }] }, token)).status, 400);
    assert.equal((await app("/api/time", { action: "sync", items: [{ ...p1, id: randomUUID(), start: "ontem" }] }, token)).status, 400);
    const futuro = await app("/api/time", { action: "sync", items: [{ id: randomUUID(), company: aId, start: iso(-60), end: iso(-90) }] }, token);
    assert.equal(futuro.data.results[0].status, "invalido");
  });

  test("lembretes chegam ao aplicativo mesmo sem avisos no navegador", async () => {
    db.psql(`INSERT INTO adm_private.reminder_prefs (user_id, long_hours) VALUES ('${anaId}', 1);`);
    assert.equal((await app("/api/time", { action: "timer", op: "start", company: aId }, token)).status, 200);
    db.psql(`UPDATE adm_private.time_sessions SET started_at = now() - interval '2 minutes' - interval '1 hour', last_seen_at = now() WHERE user_id = '${anaId}' AND ended_at IS NULL;`);
    const saida = db.psql(`SELECT set_config('request.jwt.claims', '${CLAIMS}', false); SELECT adm_api.int_reminders_take(true, now())::text;`);
    // (Depois das 18 h também sai o "fechar o dia"; aqui só interessa o cronômetro longo.)
    const itens = JSON.parse(saida.trim().split("\n").at(-1)).items.filter((i) => i.kind === "cronometro_longo");
    assert.deepEqual(itens.map((i) => [i.userId, i.push.length]), [[anaId, 0]]);
    const n = await app("/api/device?view=notices", null, token);
    assert.equal(n.status, 200, n.text);
    const aviso = n.data.notices.find((x) => x.tag === "cronometro-longo");
    assert.match(aviso.title, /Cronômetro ligado há mais de 1 h/);
    assert.match(aviso.body, /Alfa Ltda/);
    // Entregue uma vez só.
    assert.equal((await app("/api/device?view=notices", null, token)).data.notices.length, 0);
  });

  test("desconectar: em Minha conta, ao sair do aplicativo e ao trocar a senha", async () => {
    const lista = (await ana.request("/api/account?view=devices")).data.devices;
    const outra = admin; // outra pessoa não desconecta o aparelho da Ana
    assert.equal((await outra.request("/api/account", { action: "deviceRevoke", id: lista[0].id })).status, 404);
    const r = await ana.request("/api/account", { action: "deviceRevoke", id: lista[0].id });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.data.devices, []);
    assert.equal((await app("/api/time?view=current", null, token)).status, 401);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: chave })).status, 401);

    // Sair do aplicativo.
    const l2 = await app("/api/device", { action: "login", email: "ana@teste.local", password: NOVA, name: "PC 2" });
    assert.equal(l2.status, 200, l2.text);
    const sair = await app("/api/device", { action: "logout" }, l2.data.accessToken);
    assert.equal(sair.status, 200, sair.text);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: l2.data.deviceToken })).status, 401);

    // Trocar a senha desconecta todos os computadores.
    const l3 = await app("/api/device", { action: "login", email: "ana@teste.local", password: NOVA, name: "PC 3" });
    assert.equal(l3.status, 200, l3.text);
    assert.equal((await ana.request("/api/account", { action: "changePassword", currentPassword: NOVA, newPassword: "OutraSenha123" })).status, 200);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: l3.data.deviceToken })).status, 401);
    assert.equal((await app("/api/time?view=current", null, l3.data.accessToken)).status, 401);
    // O navegador continua.
    assert.equal((await ana.request("/api/time?view=current")).status, 200);
  });

  test("redefinir a verificação em duas etapas desconecta os computadores", async () => {
    const l = await app("/api/device", { action: "login", email: "ana@teste.local", password: "OutraSenha123", name: "PC 4" });
    assert.equal(l.status, 200, l.text);
    db.psql(`INSERT INTO adm_private.user_mfa (user_id, secret, enabled_at) VALUES ('${anaId}', 'v1:abc', now());`);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: l.data.deviceToken })).status, 200);
    const r = await admin.request("/api/users", { action: "mfaReset", id: anaId });
    assert.equal(r.status, 200, r.text);
    assert.equal((await app("/api/device", { action: "refresh", deviceToken: l.data.deviceToken })).status, 401);
  });

  test("verificação em duas etapas: o aplicativo pede o código", async () => {
    // Admin sem verificação ativa entra normalmente; a pessoa com verificação recebe o ticket.
    db.psql(`INSERT INTO adm_private.user_mfa (user_id, secret, enabled_at) SELECT id, 'v1:abc', now() FROM adm_private.users WHERE email = 'admin@teste.local';`);
    const r = await app("/api/device", { action: "login", email: "admin@teste.local", password: "SenhaAdmin123", name: "PC" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.mfa, true);
    assert.ok(r.data.ticket);
    assert.equal(r.data.deviceToken, undefined);
  });
});
