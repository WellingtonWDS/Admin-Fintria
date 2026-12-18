// Verificação em duas etapas contra PostgreSQL + PostgREST reais: ativação, login com código e
// com código de recuperação, exigência para administradores e para quem tem o Apoio, redefinição.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { codigoDoPasso, passoAtual } from "../../server/totp.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const ADMIN = ["admin@teste.local", "SenhaAdmin123"];

before(async () => {
  db = await startDb({ adminEmail: ADMIN[0], adminPassword: ADMIN[1] });
  server = createDevServer({
    env: {
      AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
      DB_API_URL: db.apiUrl,
      DB_JWT_SECRET: db.jwtSecret,
      DB_ALLOW_LOCAL_HTTP: "true",
      VAULT_KEY: randomBytes(32).toString("base64"),
    },
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login(...ADMIN)).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

const segredo = (r) => r.data.secret.replace(/\s/g, "");
// Código de um passo à frente: o da ativação já foi usado (o mesmo código não vale duas vezes).
const codigo = (s, mais = 0) => codigoDoPasso(s, passoAtual(Date.now()) + mais);

async function ativar(c) {
  const st = await c.request("/api/account", { action: "mfaStart" });
  assert.equal(st.status, 200, st.text);
  assert.match(st.data.uri, /^otpauth:\/\/totp\/Fintria%20Admin%3A/);
  assert.ok(st.data.qr.length >= 21 && st.data.qr.every((l) => /^[01]+$/.test(l)));
  const s = segredo(st);
  assert.equal((await c.request("/api/account", { action: "mfaEnable", code: "000000" === codigo(s) ? "111111" : "000000" })).status, 400);
  const en = await c.request("/api/account", { action: "mfaEnable", code: codigo(s) });
  assert.equal(en.status, 200, en.text);
  assert.equal(en.data.recoveryCodes.length, 10);
  assert.equal(en.data.mfa.enabled, true);
  assert.equal(en.data.mfa.sessionVerified, true);
  return { s, recuperacao: en.data.recoveryCodes };
}

describe("verificação em duas etapas", () => {
  test("ativação, login com código, recuperação, exigência e redefinição", async () => {
    // Exigir sem ter a própria verificação: recusado.
    assert.equal((await admin.request("/api/users", { action: "mfaEnforce", enforced: true })).status, 400);
    const st0 = await admin.request("/api/account?view=mfa");
    assert.deepEqual([st0.data.mfa.enabled, st0.data.mfa.required, st0.data.mfa.enforced], [false, true, false]);

    const { s, recuperacao } = await ativar(admin);
    assert.equal((await admin.request("/api/account", { action: "mfaStart" })).status, 409);

    // Login: senha certa devolve o passe, sem cookie; a sessão só abre com o código.
    const c = client(base);
    const l = await c.login(...ADMIN);
    assert.equal(l.status, 200, l.text);
    assert.equal(l.data.mfa, true);
    assert.equal(c.cookie, "");
    assert.equal((await c.request("/api/auth", { action: "mfa", ticket: l.data.ticket + "x", code: codigo(s, 1) })).status, 401);
    assert.equal((await c.request("/api/auth", { action: "mfa", ticket: l.data.ticket, code: "12345" })).status, 401);
    const ok = await c.request("/api/auth", { action: "mfa", ticket: l.data.ticket, code: codigo(s, 1) });
    assert.equal(ok.status, 200, ok.text);
    assert.ok(c.cookie);
    assert.equal((await c.request("/api/auth")).data.user.mfa.sessionVerified, true);
    // O mesmo código não vale de novo.
    const c2 = client(base);
    const l2 = await c2.login(...ADMIN);
    assert.equal((await c2.request("/api/auth", { action: "mfa", ticket: l2.data.ticket, code: codigo(s, 1) })).status, 401);
    // Código de recuperação: vale uma vez (com ou sem hífen, minúsculo).
    const rec = await c2.request("/api/auth", { action: "mfa", ticket: l2.data.ticket, code: recuperacao[0].toLowerCase() });
    assert.equal(rec.status, 200, rec.text);
    assert.equal(rec.data.recoveryLeft, 9);
    const c3 = client(base);
    const l3 = await c3.login(...ADMIN);
    assert.equal((await c3.request("/api/auth", { action: "mfa", ticket: l3.data.ticket, code: recuperacao[0] })).status, 401);
    // Senha errada continua 401, sem passe.
    const errada = await client(base).login(ADMIN[0], "errada123");
    assert.equal(errada.status, 401);
    assert.equal(errada.data.ticket, undefined);

    // Pessoa do Apoio sem a verificação; outra só com Tarefas.
    const criar = async (email, modules) => {
      const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules });
      assert.equal(r.status, 201, r.text);
      const u = client(base);
      assert.equal((await u.login(email, SENHA)).status, 200);
      return { u, id: r.data.user.id };
    };
    const { u: apoio, id: apoioId } = await criar("apoio@teste.local", [{ key: "apoio", access: "write" }, { key: "tarefas", access: "read" }]);
    const { u: tarefas } = await criar("tarefas@teste.local", [{ key: "tarefas", access: "read" }]);
    assert.equal((await apoio.request("/api/support?view=overview")).status, 200);

    // Liga a exigência (o admin já tem a verificação).
    const enf = await admin.request("/api/users", { action: "mfaEnforce", enforced: true });
    assert.equal(enf.status, 200, enf.text);
    assert.equal(enf.data.security.enforced, true);
    const linha = (sec, id) => sec.users.find((x) => x.id === id);
    assert.deepEqual([linha(enf.data.security, apoioId).required, linha(enf.data.security, apoioId).enabled], [true, false]);

    // Sem a verificação: identidade pede a ativação e os módulos são recusados.
    const id1 = await apoio.request("/api/auth");
    assert.equal(id1.data.user.mfa.setupRequired, true);
    const bloq = await apoio.request("/api/support?view=overview");
    assert.equal(bloq.status, 403);
    assert.match(bloq.data.error, /duas etapas/);
    assert.equal((await apoio.request("/api/tasks?view=config")).status, 403);
    // Quem não precisa continua normal.
    assert.equal((await tarefas.request("/api/tasks?view=config")).status, 200);
    assert.equal((await tarefas.request("/api/auth")).data.user.mfa.setupRequired, false);

    // Ativa: a sessão atual passa a valer.
    const { s: s2 } = await ativar(apoio);
    assert.equal((await apoio.request("/api/support?view=overview")).status, 200);
    // Obrigatória: não pode desativar.
    assert.equal((await apoio.request("/api/account", { action: "mfaDisable", code: codigo(s2, 1) })).status, 400);
    // Novos códigos de recuperação.
    const nr = await apoio.request("/api/account", { action: "mfaRecovery", code: codigo(s2, 1) });
    assert.equal(nr.status, 200, nr.text);
    assert.equal(nr.data.recoveryCodes.length, 10);

    // Redefinição pelo admin: apaga a verificação e encerra as sessões da pessoa.
    assert.equal((await admin.request("/api/users", { action: "mfaReset", id: apoioId })).status, 200);
    assert.equal((await apoio.request("/api/auth")).status, 401);
    assert.equal((await apoio.login("apoio@teste.local", SENHA)).data.mfa, undefined);
    assert.equal((await apoio.request("/api/auth")).data.user.mfa.setupRequired, true);
    // Não administrador não mexe na segurança.
    assert.equal((await tarefas.request("/api/users?view=security")).status, 403);

    // Desligar a exigência e desativar a própria verificação.
    assert.equal((await admin.request("/api/users", { action: "mfaEnforce", enforced: false })).status, 200);
    assert.equal((await apoio.request("/api/support?view=overview")).status, 200);
    // Simula a passagem do tempo (o código do passo seguinte já foi usado no login acima).
    db.psql("UPDATE adm_private.user_mfa m SET last_step = 0 FROM adm_private.users u WHERE u.id = m.user_id AND u.email = 'admin@teste.local';");
    const off = await admin.request("/api/account", { action: "mfaDisable", code: codigo(s, 1) });
    assert.equal(off.status, 200, off.text);
    assert.equal(off.data.mfa.enabled, false);
    assert.equal((await client(base).login(...ADMIN)).data.mfa, undefined);
    assert.match(db.psql("SELECT string_agg(action, ',' ORDER BY id) FROM adm_private.audit WHERE action LIKE 'mfa.%' OR action LIKE 'security.%';"), /mfa\.enable.*security\.mfa_enforced.*mfa\.reset.*mfa\.disable/);
  });

  test("aparelho guardado: o código é pedido uma vez a cada 7 dias em cada aparelho", async () => {
    const EMAIL = "maria@teste.local";
    assert.equal((await admin.request("/api/users", { action: "create", name: "Maria", email: EMAIL, password: SENHA, modules: [{ key: "tarefas", access: "read" }] })).status, 201);
    const u = client(base);
    assert.equal((await u.login(EMAIL, SENHA)).status, 200);
    const { s } = await ativar(u);
    const pedeCodigo = async (device) => {
      const c = client(base);
      c.device = device;
      const l = await c.login(EMAIL, SENHA);
      assert.equal(l.status, 200, l.text);
      return l.data.mfa === true;
    };

    // Primeiro login no aparelho: pede o código; depois dele o aparelho fica guardado.
    const c = client(base);
    const l = await c.login(EMAIL, SENHA);
    assert.equal(l.data.mfa, true);
    assert.equal(c.device, "");
    assert.equal((await c.request("/api/auth", { action: "mfa", ticket: l.data.ticket, code: codigo(s, 1) })).status, 200);
    assert.match(c.device, /^fa_mfa_device=[\w-]{43}$/);
    assert.ok(c.cookie.startsWith("fa_session="));

    // Mesmo aparelho: só a senha, e a sessão já conta como verificada.
    const mesmo = client(base);
    mesmo.device = c.device;
    const lm = await mesmo.login(EMAIL, SENHA);
    assert.equal(lm.data.mfa, undefined);
    assert.equal((await mesmo.request("/api/auth")).data.user.mfa.sessionVerified, true);
    // Senha errada continua recusada.
    mesmo.cookie = "";
    assert.equal((await mesmo.login(EMAIL, "errada123")).status, 401);
    // Outro aparelho ou cookie adulterado: pede o código.
    assert.equal(await pedeCodigo(""), true);
    assert.equal(await pedeCodigo(c.device.slice(0, -3) + "AAA"), true);
    // Depois de 7 dias: pede o código de novo.
    db.psql("UPDATE adm_private.mfa_trusted SET expires_at = now() - interval '1 second';");
    assert.equal(await pedeCodigo(c.device), true);
    db.psql("UPDATE adm_private.mfa_trusted SET expires_at = now() + interval '7 days';");
    assert.equal(await pedeCodigo(c.device), false);
    // Verificação ativada de novo (ou redefinida): os aparelhos guardados deixam de valer.
    db.psql(`UPDATE adm_private.user_mfa m SET enabled_at = now() FROM adm_private.users x WHERE x.id = m.user_id AND x.email = '${EMAIL}';`);
    assert.equal(await pedeCodigo(c.device), true);
    assert.match(db.psql("SELECT string_agg(details->>'mfa', ',') FROM adm_private.audit WHERE action = 'login' AND details ? 'mfa';"), /aparelho guardado/);

    // Sem "não pedir neste aparelho": não guarda.
    // Simula a passagem do tempo para reaproveitar o código do passo seguinte.
    // e zera o limite de tentativas de login (este teste entra muitas vezes com o mesmo e-mail).
    const passo = () => db.psql(`UPDATE adm_private.user_mfa m SET last_step = 0 FROM adm_private.users x WHERE x.id = m.user_id AND x.email = '${EMAIL}'; DELETE FROM adm_private.login_attempts;`);
    passo();
    const naoGuarda = client(base);
    const ln = await naoGuarda.login(EMAIL, SENHA);
    assert.equal((await naoGuarda.request("/api/auth", { action: "mfa", ticket: ln.data.ticket, code: codigo(s, 1), remember: false })).status, 200);
    assert.equal(naoGuarda.device, "");
    // Guarda de novo, aparece em Minha conta e "Esquecer aparelhos" volta a pedir o código.
    passo();
    const g = client(base);
    const lg = await g.login(EMAIL, SENHA);
    const rg = await g.request("/api/auth", { action: "mfa", ticket: lg.data.ticket, code: codigo(s, 1) }); assert.equal(rg.status, 200, rg.text);
    assert.equal(await pedeCodigo(g.device), false);
    assert.equal((await g.request("/api/account?view=mfa")).data.mfa.trustedDevices, 1);
    const esq = await g.request("/api/account", { action: "mfaForgetDevices" });
    assert.equal(esq.status, 200, esq.text);
    assert.equal(esq.data.mfa.trustedDevices, 0);
    assert.equal(await pedeCodigo(g.device), true);
    // Senha nova (provisória do administrador ou a própria) também esquece.
    passo();
    const g2 = client(base);
    const lg2 = await g2.login(EMAIL, SENHA);
    assert.equal((await g2.request("/api/auth", { action: "mfa", ticket: lg2.data.ticket, code: codigo(s, 1) })).status, 200);
    assert.equal(await pedeCodigo(g2.device), false);
    const id = db.psql(`SELECT id FROM adm_private.users WHERE email = '${EMAIL}';`).trim();
    const nova = await admin.request("/api/users", { action: "resetPassword", id, password: "OutraSenha123" });
    assert.equal(nova.status, 200, nova.text);
    passo();
    const depois = client(base);
    depois.device = g2.device;
    assert.equal((await depois.login(EMAIL, "OutraSenha123")).data.mfa, true);
  });
});
