// /api/account — dados da própria conta.
// GET  ?view=prefs                                        avisos por e-mail (do n8n)
//      ?view=reminders                                    lembretes de tempo, aparelhos inscritos e chave pública do Web Push
// POST {action:"changePassword", currentPassword, newPassword} | {action:"prefs", events, digest}
//      {action:"reminders", prefs} | {action:"pushSubscribe", endpoint, p256dh, auth}
//      {action:"pushUnsubscribe", endpoint?} | {action:"pushTest"}
// Verificação em duas etapas: GET ?view=mfa; POST {action:"mfaStart"} (segredo e QR code),
//      {action:"mfaEnable", code} (devolve os 10 códigos de recuperação, mostrados uma vez só),
//      {action:"mfaRecovery", code} (novos códigos) | {action:"mfaDisable", code}
//      {action:"mfaForgetDevices"} (os aparelhos lembrados voltam a pedir o código).
// Aplicativo da área de trabalho: GET ?view=devices; POST {action:"deviceRevoke", id}.
// Notificações (sino): GET ?view=unread → {unread}; GET ?view=notifications[&before=<id>][&unread=1] → {items, unread, more};
//      POST {action:"notificationsRead", ids?} (sem ids = todas) → {unread}. Não há exclusão.
// Trilha da Central de Soluções: GET ?view=help → {steps}; POST {action:"helpStep", step, done} → {steps}.
// Trilha da Fintria (048): GET ?view=onboarding → {doc, revision?, profiles?, profileId};
//      POST {action:"onboardingSave", revision, doc} (só administrador).
import { createDb } from "./db.js";
import { bucket, createIdentity } from "./identity.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { validarOnboarding } from "../assets/js/shared/onboarding.js";
import { enviarParaAparelhos } from "./lembretes.js";
import { readSession } from "./session.js";
import { alertasDoSistema } from "../assets/js/shared/saude.js";
import { conferirCodigo, enderecoOtp, hashRecuperacao, matrizQr, novoSegredo, novosCodigosRecuperacao } from "./totp.js";
import { createVault } from "./vault.js";
import { vapidConfigurado } from "./webpush.js";

const B64 = /^[A-Za-z0-9_-]+$/;

// Problemas de agora → alertas no sino dos administradores (o banco abre e fecha cada um uma vez).
// shortcut: confere a cada atualização do sino de um administrador (1 por minuto); basta com poucos administradores.
async function sincronizarAlertas(rpc, agora) {
  const saude = await rpc("system_health");
  const { abertos, conferidos } = alertasDoSistema(saude, agora);
  await rpc("system_alerts_sync", { p_open: abertos, p_checked: conferidos });
}

export function createAccountHandler({ env, fetchImpl = fetch, now = Date.now }) {
  // Segredo cifrado com a chave do cofre; o id da pessoa entra como dado associado.
  async function duasEtapas(body, session, rpc) {
    const vault = createVault(env);
    if (!vault.configurado) throw new HttpError("A verificação em duas etapas precisa da chave VAULT_KEY na Vercel.", 503);
    const aad = `mfa:${session.userId}`;
    if (body.action === "mfaStart") {
      const segredo = novoSegredo();
      await rpc("mfa_setup_start", { p_secret: vault.cifrar(segredo, aad) });
      const me = await rpc("get_identity");
      const uri = enderecoOtp(segredo, me.email);
      return { secret: segredo.replace(/(.{4})/g, "$1 ").trim(), uri, qr: matrizQr(uri) };
    }
    // Limite de tentativas de código por pessoa (o mesmo do login).
    await createDb(env, { fetchImpl, now }).gateway("login_attempt", { p_bucket: await bucket(`mfa:${session.userId}`) });
    const conferir = (cifra, ultimo) => {
      const passo = conferirCodigo(vault.decifrar(cifra, aad), body.code, now(), ultimo);
      if (passo === null) throw new HttpError("Código inválido ou vencido. Confira a hora do celular e use o código atual.", 400);
      return passo;
    };
    if (body.action === "mfaEnable") {
      const passo = conferir((await rpc("mfa_pending")).secret, 0);
      const codigos = novosCodigosRecuperacao();
      const mfa = await rpc("mfa_enable", { p_step: passo, p_recovery: codigos.map(hashRecuperacao) });
      return { mfa, recoveryCodes: codigos };
    }
    const atual = await rpc("mfa_secret");
    const passo = conferir(atual.secret, Number(atual.lastStep) || 0);
    if (body.action === "mfaDisable") return { mfa: await rpc("mfa_disable", { p_step: passo }) };
    const codigos = novosCodigosRecuperacao();
    return { mfa: await rpc("mfa_new_recovery", { p_step: passo, p_recovery: codigos.map(hashRecuperacao) }), recoveryCodes: codigos };
  }

  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 210_000) : null; // a trilha da Fintria é um documento maior
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = (nome, args) => createDb(env, { fetchImpl, now }).actor(session)(nome, args);
      if (request.method === "GET") {
        const view = new URL(request.url).searchParams.get("view");
        if (view === "mfa") return json({ mfa: await rpc("mfa_status") });
        if (view === "devices") return json({ devices: await rpc("device_list") });
        if (view === "help") return json({ steps: await rpc("help_steps") });
        if (view === "onboarding") return json(await rpc("onboarding_config_get"));
        if (view === "unread") {
          // Administrador: confere a saúde do sistema e abre/fecha os alertas antes de contar.
          if (new URL(request.url).searchParams.get("alerts") === "1") await sincronizarAlertas(rpc, now()).catch(() => {});
          return json({ unread: await rpc("notifications_unread") });
        }
        if (view === "notifications") {
          const q = new URL(request.url).searchParams;
          const before = q.get("before");
          if (before !== null && !/^[1-9]\d{0,17}$/.test(before)) throw new HttpError("Consulta inválida.", 400);
          const r = await rpc("notifications_list", { p_before: before, p_limit: 30, p_unread: q.get("unread") === "1" });
          return json({ items: r.items.slice(0, 30), unread: r.unread, more: r.items.length > 30 });
        }
        if (view === "reminders") return json({ ...(await rpc("reminders_get")), publicKey: vapidConfigurado(env) ? env.VAPID_PUBLIC_KEY : null });
        if (view !== "prefs") throw new HttpError("Consulta inválida.", 400);
        return json({ prefs: await rpc("notify_prefs_get") });
      }
      if (["mfaStart", "mfaEnable", "mfaRecovery", "mfaDisable"].includes(body.action)) return json(await duasEtapas(body, session, rpc));
      if (body.action === "notificationsRead") {
        const ids = body.ids ?? null;
        if (ids !== null && (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every((x) => Number.isSafeInteger(x) && x > 0)))
          throw new HttpError("Notificações inválidas.", 400);
        return json({ unread: await rpc("notifications_read", { p_ids: ids }) });
      }
      if (body.action === "helpStep") {
        if (typeof body.step !== "string" || !/^[a-z0-9-]{1,40}$/.test(body.step) || typeof body.done !== "boolean") throw new HttpError("Passo da trilha inválido.", 400);
        return json({ steps: await rpc("help_step_set", { p_step: body.step, p_done: body.done }) });
      }
      if (body.action === "onboardingSave") {
        if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw new HttpError("Revisão inválida.", 400);
        let doc;
        try {
          doc = validarOnboarding(body.doc);
        } catch (e) {
          throw new HttpError(e.message, 400);
        }
        return json(await rpc("onboarding_config_save", { p_revision: body.revision, p_doc: doc }));
      }
      if (body.action === "mfaForgetDevices") return json({ mfa: await rpc("mfa_forget_devices") });
      if (body.action === "reminders") {
        const p = body.prefs;
        const ok =
          p && typeof p === "object" &&
          ["idle", "longRunning", "dayEnd", "dayEndEmail"].every((k) => typeof p[k] === "boolean") &&
          [p.workStart, p.workEnd].every((v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) &&
          Number.isInteger(p.idleMinutes) && Number.isInteger(p.longHours);
        if (!ok) throw new HttpError("Preferências inválidas.", 400);
        return json({ prefs: await rpc("reminders_save", { p_prefs: p }) });
      }
      if (body.action === "pushSubscribe") {
        const { endpoint, p256dh, auth } = body;
        let https = false;
        try {
          https = new URL(endpoint).protocol === "https:";
        } catch {}
        if (!https || endpoint.length > 1000 || typeof p256dh !== "string" || !B64.test(p256dh) || typeof auth !== "string" || !B64.test(auth))
          throw new HttpError("Inscrição de aviso inválida.", 400);
        await rpc("push_subscribe", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: String(request.headers.get("user-agent") || "").slice(0, 300) });
        return json({ ok: true }, 201);
      }
      if (body.action === "pushUnsubscribe") {
        if (body.endpoint !== undefined && body.endpoint !== null && typeof body.endpoint !== "string") throw new HttpError("Endereço inválido.", 400);
        await rpc("push_unsubscribe", { p_endpoint: body.endpoint ?? null });
        return json({ ok: true });
      }
      if (body.action === "pushTest") {
        if (!vapidConfigurado(env)) throw new HttpError("Avisos no navegador ainda não configurados (chaves VAPID na Vercel).", 503);
        const aparelhos = await rpc("push_mine");
        if (!aparelhos.length) throw new HttpError("Nenhum aparelho inscrito. Ative os avisos neste navegador primeiro.", 409);
        const res = await enviarParaAparelhos(aparelhos, { title: "Aviso de teste", body: "Tudo certo: os lembretes de tempo vão chegar aqui.", url: "/#/conta", tag: "teste" }, env, { fetchImpl, now });
        await rpc("push_results", { p_results: res.map(({ id, ok, gone }) => ({ id, ok, gone })) });
        return json({ sent: res.filter((x) => x.ok).length, total: res.length });
      }
      if (body.action === "deviceRevoke") {
        if (typeof body.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)) throw new HttpError("Aparelho inválido.", 400);
        return json({ devices: await rpc("device_revoke", { p_id: body.id.toLowerCase() }) });
      }
      if (body.action === "prefs") {
        if (typeof body.events !== "boolean" || typeof body.digest !== "boolean") throw new HttpError("Preferências inválidas.", 400);
        return json({ prefs: await createDb(env, { fetchImpl, now }).actor(session)("notify_prefs_save", { p_events: body.events, p_digest: body.digest }) });
      }
      if (body.action !== "changePassword") throw new HttpError("Ação inválida.", 400);
      await createIdentity(env, { fetchImpl, now }).changePassword(session, body.currentPassword, body.newPassword);
      return json({ ok: true });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
