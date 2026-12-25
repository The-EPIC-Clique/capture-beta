// Lets the page open without a connection. It only ever asks this same site for these files.
const NAME = "epic-capture-23b7ccd65a00";
const FILES = ["./", "invite.html", "invite.js", "app.js", "logic.js", "files.js", "local.js", "script.js", "music.js", "menu-music.js", "recorder.js", "saira.woff2", "logo.webp", "logo-layers.webp", "style.css", "icon.png", "app.webmanifest"];

addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((n) => n.startsWith("epic-capture-") && n !== NAME);
  await Promise.all(old.map((n) => caches.delete(n)));
  await clients.claim();
  // After an update, reload the page that is still showing the old version. This happens seconds after opening it.
  // The address has to differ before the #, or the browser only scrolls.
  if (old.length) {
    for (const page of await clients.matchAll({ type: "window" })) {
      const url = new URL(page.url);
      url.search = `v=${NAME.split("-").pop()}`;
      page.navigate(url.href).catch(() => {});
    }
  }
})()));
addEventListener("fetch", (e) => {
  if (e.request.method === "GET" && new URL(e.request.url).origin === location.origin) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(e.request)));
  }
});
