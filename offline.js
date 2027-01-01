// Lets the page open without a connection. It only ever asks this same site for these files.
const NAME = "epic-capture-7fde55c2ae51";
const FILES = ["./", "invite.html", "invite.js", "app.js", "ui.js", "echo.svg", "logic.js", "files.js", "guide.js", "guide-head.js", "tracker.js", "local.js", "script.js", "music.js", "menu-music.js", "voice.js", "flash.js", "recorder.js", "saira.woff2", "logo.webp", "logo-layers.webp", "style.css", "icon.png", "app.webmanifest"];

// The face tracker is 18 MB, so it is saved the first time someone scans their own face instead of on the first visit.
const LATER = /\/tracker\/[a-z_]+\.js$/;

addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((n) => n.startsWith("epic-capture-") && n !== NAME);
  await Promise.all(old.map((n) => caches.delete(n)));
  await clients.claim();
  // After an update, a page still showing the old version should reload. It is asked first, because someone may be typing.
  // Pages from before this question existed don't answer and are reloaded right away.
  // The address has to differ before the #, or the browser only scrolls.
  if (old.length) {
    for (const page of await clients.matchAll({ type: "window" })) {
      const answered = await new Promise((ok) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => ok(true);
        page.postMessage("updated", [port2]);
        setTimeout(() => ok(false), 1500);
      });
      if (answered) continue;
      const url = new URL(page.url);
      url.search = `v=${NAME.split("-").pop()}`;
      page.navigate(url.href).catch(() => {});
    }
  }
})()));
addEventListener("fetch", (e) => {
  if (e.request.method === "GET" && new URL(e.request.url).origin === location.origin) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(async (hit) => {
      if (hit) return hit;
      const got = await fetch(e.request);
      if (got.ok && LATER.test(new URL(e.request.url).pathname)) await caches.open(NAME).then((c) => c.put(e.request, got.clone())).catch(() => {});
      return got;
    }));
  }
});
