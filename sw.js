// Guarda la app en el teléfono para abrirla sin conexión.
// Los datos (Apps Script) nunca pasan por la caché: la app los guarda por su cuenta.
const CACHE = 'cronometro-v81';
// Las fuentes van en su propia caché para que no se borren al subir de versión
// (si no, tras una actualización sin conexión la app perdería la tipografía).
const CACHE_FUENTES = 'cronometro-fuentes-v1';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', function(e) {
  // cache: 'reload' evita copias viejas de la caché del navegador (GitHub Pages las conserva ~10 min)
  e.waitUntil(
    caches.open(CACHE)
      .then(function(c) { return c.addAll(SHELL.map(function(u) { return new Request(u, { cache: 'reload' }); })); })
      .then(function() { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys()
      // Las cachés son compartidas por origen: borrar solo las de esta app (y conservar las fuentes).
      .then(function(ks) {
        return Promise.all(ks.filter(function(k) {
          return k.startsWith('cronometro-') && k !== CACHE && k !== CACHE_FUENTES;
        }).map(function(k) { return caches.delete(k); }));
      })
      .then(function() { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Apps Script: siempre directo a la red
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;

  // Fuentes de Google: se guardan la primera vez que se ven.
  // Se piden con CORS: una respuesta "opaca" ocupa en la cuota mucho más de lo que pesa
  // y no deja comprobar si falló. Aquí solo se guarda lo que respondió bien.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(CACHE_FUENTES).then(async function(c) {
      const hit = await c.match(req.url, { ignoreVary: true });
      if (hit) return hit;
      try {
        const r = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
        if (r.ok) {
          e.waitUntil(c.put(req.url, r.clone()).catch(function(err) { console.warn('sw: no se pudo guardar la fuente', req.url, err); }));
        }
        return r;
      } catch (err) {
        return Response.error(); // sin conexión y sin copia: la página usa la tipografía de respaldo
      }
    }));
    return;
  }

  if (url.origin !== location.origin) return;

  // Archivos de la app: primero lo guardado, y se actualiza en segundo plano
  // (siempre revalidando contra el servidor, no contra la caché del navegador)
  e.respondWith(caches.open(CACHE).then(async function(c) {
    const key = req.mode === 'navigate' ? new Request(url.origin + url.pathname) : req;
    const hit = await c.match(key, { ignoreSearch: true });
    const red = fetch(req.url, { cache: 'no-cache' })
      .then(async function(r) {
        if (r.ok) {
          try { await c.put(key, r.clone()); }
          catch (err) { console.warn('sw: no se pudo guardar', url.pathname, err); }
        }
        return r;
      })
      .catch(function() { return null; }); // sin conexión: es lo esperado, no es un error
    // Con copia guardada se responde ya, pero se mantiene vivo el worker hasta
    // terminar de guardar la versión nueva (si no, el navegador puede cortarlo).
    if (hit) { e.waitUntil(red); return hit; }
    const enRed = await red;
    if (enRed) return enRed;
    // Sin red y sin copia: solo una navegación recibe la página principal.
    // Una imagen, un script u otro archivo faltante recibe un error, no HTML.
    if (req.mode === 'navigate') {
      const inicio = await c.match('./index.html');
      if (inicio) return inicio;
    }
    return Response.error();
  }));
});
