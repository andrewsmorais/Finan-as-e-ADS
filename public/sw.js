self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.mode !== "navigate" || url.origin !== self.location.origin || url.pathname !== "/") return;
  event.respondWith(fetch(request,{cache:"no-store"}).catch(() => new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Finanças &amp; ADS</title><main style="font:1.1rem system-ui;max-width:30rem;margin:16vh auto;padding:2rem"><strong>Finanças &amp; ADS</strong><h1>Você está offline</h1><p>Conecte o celular à internet para consultar suas contas.</p><a href="/">Tentar novamente</a></main></html>',
    {headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}}
  )));
});
