/* Escala Guarda-Vidas — service worker.
   Publicação: este arquivo vai na RAIZ do site, ao lado do index.html
   (sw.js), junto de manifest.webmanifest, icon-192.png e icon-512.png.
   Ele faz três coisas:
   1. Mostra as notificações de plantão (no Android, só o service worker
      consegue mostrar notificação — era por isso que os avisos não
      chegavam mesmo com a permissão aceita).
   2. Deixa a página instalável como aplicativo e abrindo sem internet.
   3. Quando o navegador roda a tarefa periódica em segundo plano,
      confere a lista de avisos guardada pelo app (IndexedDB) e avisa
      dos plantões mesmo com o app fechado. */
"use strict";

var CACHE = "egv-cache-v12";
var APP_SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

function appUrl() {
  var scope = self.registration.scope;
  /* Se o service worker estiver em assets/ (reserva), o app fica um nível acima. */
  if (/\/assets\/$/.test(scope)) return scope.slice(0, -"assets/".length);
  return scope;
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(APP_SHELL).catch(function () {}); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
      .then(function () { return checkDueAlerts(); })
  );
});

/* Página: rede primeiro (para nunca abrir uma versão velha do app),
   guardando uma cópia para abrir sem internet. Arquivos do app:
   cópia guardada primeiro, rede como reserva. */
self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put("./index.html", copy); });
        return res;
      }).catch(function () {
        return caches.match("./index.html").then(function (cached) {
          return cached || caches.match("./");
        });
      })
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || network;
    })
  );
});

/* ---------- avisos de plantão em segundo plano ---------- */
function idbOpen() {
  return new Promise(function (resolve) {
    try {
      var req = indexedDB.open("egv-alertas", 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("kv"); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
    } catch (e) { resolve(null); }
  });
}
function idbGetAlerts() {
  return idbOpen().then(function (db) {
    if (!db) return [];
    return new Promise(function (resolve) {
      try {
        var req = db.transaction("kv", "readonly").objectStore("kv").get("alerts");
        req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
        req.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
  });
}
function idbPutAlerts(alerts) {
  return idbOpen().then(function (db) {
    if (!db) return;
    try { db.transaction("kv", "readwrite").objectStore("kv").put(alerts, "alerts"); } catch (e) {}
  });
}

/* Mostra os avisos vencidos e ainda válidos (véspera 17h, dia 6h) e
   marca cada um como mostrado só depois de aparecer de verdade. */
function checkDueAlerts() {
  if (!self.registration || typeof self.registration.showNotification !== "function") {
    return Promise.resolve();
  }
  return idbGetAlerts().then(function (alerts) {
    var now = Date.now();
    var due = alerts.filter(function (a) {
      return a && !a.shown && a.at <= now && now <= a.validUntil;
    });
    if (!due.length) return;
    var chain = Promise.resolve();
    due.forEach(function (a) {
      chain = chain.then(function () {
        return self.registration.showNotification(a.title, {
          body: a.body,
          tag: a.key,
          icon: "icon-192.png",
          badge: "icon-192.png",
          data: { url: appUrl() }
        }).then(function () { a.shown = true; }).catch(function () {});
      });
    });
    return chain.then(function () { return idbPutAlerts(alerts); });
  }).catch(function () {});
}

self.addEventListener("periodicsync", function (event) {
  if (event.tag === "egv-alertas") event.waitUntil(checkDueAlerts());
});

self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "egv-check-alerts") {
    event.waitUntil(checkDueAlerts());
  }
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || appUrl();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clients) {
      for (var i = 0; i < clients.length; i++) {
        if ("focus" in clients[i]) return clients[i].focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
