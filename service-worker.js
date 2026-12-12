/* Comunidad Segura — service worker (modo sin internet)
 *
 * Qué hace:
 *  - Guarda una copia de la app (HTML, íconos, manifest) para poder abrirla sin señal.
 *  - Con señal, SIEMPRE intenta primero bajar la versión nueva (si la red tarda más de
 *    4 s o no hay, usa la copia guardada). Así no se queda pegada una versión vieja.
 *  - Guarda también el motor de PDF (jsPDF) y las tipografías cuando se cargan una vez.
 *
 * Qué NO hace (a propósito):
 *  - No toca los datos de los informes (IndexedDB).
 *  - No interviene en nada de Google Drive ni en el envío de correo: esas peticiones
 *    pasan directo, igual que antes.
 *
 * Para publicar una versión nueva de la app no hace falta cambiar nada aquí.
 * Solo si cambias la lista de archivos guardados, sube el número de VERSION.
 */
const VERSION = 'cs-v2';
const CACHE = 'comunidad-segura-' + VERSION;
const NETWORK_TIMEOUT_MS = 4000;

// Archivos guardados al instalar (si alguno no existe, se ignora).
const PRECACHE = [
  './',
  'manifest.json',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png',
  'jspdf.umd.min.js',
];

// Otros sitios cuyos archivos se pueden guardar (solo lectura: librería de PDF y tipografías).
const EXTERNOS = [
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/',
  'https://unpkg.com/jspdf@',
  'https://fonts.googleapis.com/',
  'https://fonts.gstatic.com/',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Uno por uno: si falta un archivo, no se cae la instalación.
    await Promise.all(PRECACHE.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) await cache.put(url, res);
      } catch (e) { /* sin red o archivo inexistente: se ignora */ }
    }));
    // Motor de PDF desde CDN, para poder generar informes sin señal.
    try {
      const u = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
      const res = await fetch(new Request(u, { mode: 'no-cors' }));
      if (res) await cache.put(u, res);
    } catch (e) { /* se guardará la próxima vez que se use con señal */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.startsWith('comunidad-segura-') && k !== CACHE)
          .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

// Intenta la red; si tarda demasiado o falla, usa lo guardado.
function redPrimero(request, esPagina) {
  return new Promise((resolve) => {
    let resuelto = false;
    const usarCopia = async () => {
      const cache = await caches.open(CACHE);
      let copia = await cache.match(request, { ignoreSearch: true });
      if (!copia && esPagina) copia = await cache.match('./', { ignoreSearch: true });
      return copia;
    };
    const timer = setTimeout(async () => {
      const copia = await usarCopia();
      if (copia && !resuelto) { resuelto = true; resolve(copia); }
    }, NETWORK_TIMEOUT_MS);

    fetch(request).then(async (res) => {
      clearTimeout(timer);
      if (res && res.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, res.clone()).catch(() => {});
        if (esPagina) cache.put('./', res.clone()).catch(() => {});
      }
      if (!resuelto) { resuelto = true; resolve(res); }
    }).catch(async () => {
      clearTimeout(timer);
      const copia = await usarCopia();
      if (!resuelto) {
        resuelto = true;
        resolve(copia || Response.error());
      }
    });
  });
}

// Para librerías y tipografías: primero lo guardado, y si no hay, la red (y se guarda).
async function copiaPrimero(request) {
  const cache = await caches.open(CACHE);
  const copia = await cache.match(request);
  if (copia) return copia;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                       // envíos (POST) pasan directo
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {              // la propia app
    event.respondWith(redPrimero(req, req.mode === 'navigate'));
    return;
  }
  if (EXTERNOS.some((p) => req.url.startsWith(p))) {      // jsPDF y tipografías
    event.respondWith(copiaPrimero(req));
    return;
  }
  // Todo lo demás (Google Drive / Apps Script, correo, etc.) NO se toca.
});
