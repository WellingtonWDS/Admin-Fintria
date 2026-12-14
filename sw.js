// Service worker do Fintria Admin: só mostra os avisos (Web Push) e abre o sistema ao clicar.
// Não guarda páginas nem dados em cache: o sistema sempre carrega a versão atual.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { title: "Fintria", body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || "Fintria", {
      body: d.body || "",
      tag: d.tag || undefined,
      renotify: !!d.tag,
      icon: "/assets/img/icon-192.png",
      badge: "/assets/img/badge-96.png",
      lang: "pt-BR",
      data: { url: typeof d.url === "string" && d.url.startsWith("/") ? d.url : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const destino = new URL(e.notification.data?.url || "/", self.location.origin).href;
  e.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const aberta = janelas.find((c) => new URL(c.url).origin === self.location.origin);
      if (aberta) {
        await aberta.focus();
        return aberta.navigate(destino).catch(() => null);
      }
      return self.clients.openWindow(destino);
    })(),
  );
});

// O navegador pode trocar a inscrição: inscreve de novo com a mesma chave e avisa o sistema.
self.addEventListener("pushsubscriptionchange", (e) => {
  const chave = e.oldSubscription?.options?.applicationServerKey;
  if (!chave) return;
  e.waitUntil(
    self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave }).then((s) => {
      const j = s.toJSON();
      return fetch("/api/account", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pushSubscribe", endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }),
      });
    }),
  );
});
