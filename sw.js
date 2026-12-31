/* MessageX — service worker (PWA + push).
   Caminhos relativos: funciona em /MessageX/ (GitHub Pages) e em / (workers.dev).
   index/sw/manifest: rede sempre, sem cache HTTP (no-store) — versão nova
   aparece na hora e ninguém fica preso na velha. Ícones: cache-first.
   Ao mudar o app, suba o número do CACHE e o marcador mx-version do index. */
const CACHE = "messagex-shell-v21";
const ICONS = "https://messagex-contas.rukasuu.workers.dev/icons/";
const SHELL = ["./", "./index.html", "./manifest.webmanifest",
  ICONS + "icon-192.png", ICONS + "icon-512.png",
  ICONS + "icon-maskable-192.png", ICONS + "icon-maskable-512.png",
  ICONS + "apple-touch-icon.png", ICONS + "favicon.png", ICONS + "badge-96.png"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.allSettled(SHELL.map(u =>
        cache.add(new Request(u, { cache: "reload" })))))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      /* API/CDN: direto na rede */
  if (url.pathname.includes("/api/")) return;            /* backend same-origin: idem */

  const isPage = req.mode === "navigate" ||
    url.pathname.endsWith("/") || url.pathname.endsWith("/index.html");
  const isManifest = url.pathname.endsWith("/manifest.webmanifest");
  if (isPage || isManifest) {
    /* rede de verdade, ignorando o cache HTTP: fetch(req) comum podia
       devolver a cópia velha revalidada e prender a pessoa nela.
       O cache do SW só entra se a rede falhar (offline). */
    event.respondWith(
      fetch(new Request(url.href, {
        cache: "no-store", credentials: "same-origin",
        headers: req.headers
      }))
        .then(res => {
          if (res.ok && isPage && !req.headers.get("range")) {
            const copy = res.clone();
            caches.open(CACHE).then(cache => cache.put("./index.html", copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => isPage
          ? caches.match("./index.html", { ignoreSearch: true })
              .then(hit => hit || caches.match("./", { ignoreSearch: true }))
          : caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  /* estáticos do shell (ícones, manifest): cache-first com atualização em fundo */
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      const network = fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || network;
    })
  );
});

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch (e) { data = { body: event.data ? event.data.text() : "" }; }
  const title = data.title || "MessageX";
  const isCall = data.kind === "call" || /chamada/i.test(String(data.body || ""));
  const options = {
    body: data.body || "Nova mensagem",
    icon: data.icon || ICONS + "icon-192.png",
    badge: ICONS + "badge-96.png",
    tag: isCall ? "messagex-call" : "messagex-msg",
    renotify: true,
    requireInteraction: isCall,
    vibrate: isCall ? [200, 100, 200, 100, 200] : [80],
    data: { url: data.url || "./" }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});

/* O navegador trocou a inscrição: re-assina com a mesma chave e avisa a página
   aberta pra ela registrar a nova no backend (o token fica no localStorage,
   que o SW não alcança). Sem página aberta, a próxima abertura re-sincroniza. */
self.addEventListener("pushsubscriptionchange", event => {
  const key = event.oldSubscription && event.oldSubscription.options
    ? event.oldSubscription.options.applicationServerKey : null;
  if (!key) return;
  event.waitUntil(
    self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .then(sub => self.clients.matchAll({ type: "window", includeUncontrolled: true })
        .then(clients => clients.forEach(c =>
          c.postMessage({ type: "mx-push-resubscribed", subscription: sub.toJSON() }))))
      .catch(() => {})
  );
});
