var V = 'scanner-v11';
var SHELL = ['./', 'index.html', 'style.css?v=11', 'scan.js?v=11', 'app-v11.js?v=11', 'manifest.webmanifest', '9-icon-192.png', '10-icon-512.png'];
var NET_FIRST = /\.(?:html|js|mjs|css|webmanifest)$/i;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(V).then(function (c) {
    return Promise.all(SHELL.map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (res) {
        if (res && res.ok) return c.put(u, res);
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('scanner-') === 0 && k !== V; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function handleShare(req) {
  return req.formData().then(function (form) {
    var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var files = form.getAll('files').filter(function (f) { return f && f.size; });
    return caches.open('inbox-v1').then(function (cache) {
      var i = 0;
      return files.reduce(function (p, f) {
        return p.then(function () {
          var key = './__shared/' + id + '/' + (i++);
          var headers = { 'Content-Type': f.type || 'application/octet-stream' };
          headers['X-Filename'] = encodeURIComponent(f.name || 'file');
          return cache.put(new Request(key), new Response(f, { headers: headers }));
        });
      }, Promise.resolve()).then(function () {
        return Response.redirect('./index.html?shared=' + id, 303);
      });
    });
  }).catch(function () {
    return Response.redirect('./index.html?shareerror=1', 303);
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.indexOf('/share-target') > -1) {
    e.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  var fresh = req.mode === 'navigate' || NET_FIRST.test(url.pathname);
  if (fresh) {
    // الشبكة الأول: أي تحديث بيوصل على طول، والكاش بديل وقت انقطاع النت
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) { var copy = res.clone(); caches.open(V).then(function (c) { c.put(req, copy); }); }
        return res;
      }).catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (hit) {
          if (hit) return hit;
          return req.mode === 'navigate' ? caches.match('index.html') : undefined;
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) { var copy = res.clone(); caches.open(V).then(function (c) { c.put(req, copy); }); }
        return res;
      });
    })
  );
});
