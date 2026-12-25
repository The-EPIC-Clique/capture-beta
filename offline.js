// Lets the page open without a connection. It only ever asks this same site for these files.
const NAME = "epic-capture-6719e1edaa02";
const FILES = ["./", "app.js", "logic.js", "files.js", "local.js", "script.js", "music.js", "menu-music.js", "recorder.js", "saira.woff2", "logo.webp", "logo-layers.webp", "style.css", "icon.png", "app.webmanifest"];

addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n.startsWith("epic-capture-") && n !== NAME).map((n) => caches.delete(n)))).then(() => clients.claim())));
addEventListener("fetch", (e) => {
  if (e.request.method === "GET" && new URL(e.request.url).origin === location.origin) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(e.request)));
  }
});
