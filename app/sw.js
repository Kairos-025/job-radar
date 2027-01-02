const CACHE = "radar-21";
const SHELL = ["./", "index.html", "style.css", "app.js", "icons.js", "resume.js", "ai.js", "data/extra.json", "data/bank.json", "data/template.txt", "data/resume-prompt.txt", "data/my-prompt.txt", "data/examples.txt", "images/squiggles.png", "images/icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "no-cache" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith("radar-") && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || (url.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname))) return;
  e.respondWith(fetch(e.request, url.origin === location.origin && e.request.mode !== "navigate" ? { cache: "no-cache" } : {}).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch { /* an empty push still shows something */ }
  e.waitUntil(self.registration.showNotification(d.title || "Job radar", { body: d.body || "New jobs are on your radar.", icon: "images/icon-maskable.png", badge: "images/icon-192.png", tag: "radar-" + Date.now(), data: d.hash || "#jobs" }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then(w => w[0] ? w[0].focus().then(c => c.navigate("./" + (e.notification.data || ""))) : self.clients.openWindow("./" + (e.notification.data || ""))));
});
