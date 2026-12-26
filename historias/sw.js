/* Conta que Eu Desenho — modo sem internet.
   A página é buscada na rede primeiro (para vir sempre a versão nova) e guardada;
   vozes e fundos ficam guardados na primeira vez que tocam (ou no botão "Usar sem internet").
   Nada é enviado para servidor nenhum: só guarda no aparelho o que veio deste site. */
const CORE = 'cqed-core-v1', MEDIA = 'cqed-media-v1';
const CORE_FILES = ['./', './index.html', './manifest.webmanifest', './icone-192.png', './icone-512.png'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CORE).then(c => c.addAll(CORE_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('cqed-') && k !== CORE && k !== MEDIA).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// áudio pede pedaços (Range); a resposta guardada é o arquivo inteiro, então recortamos aqui
async function withRange(req, resp){
  const range = req.headers.get('range'); if (!range || resp.status !== 200) return resp;
  const buf = await resp.arrayBuffer(), m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  const size = buf.byteLength, start = m[1] ? +m[1] : 0, end = m[2] ? Math.min(+m[2], size-1) : size-1;
  return new Response(buf.slice(start, end+1), {status:206, statusText:'Partial Content', headers:{
    'Content-Type': resp.headers.get('Content-Type') || 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end-start+1), 'Accept-Ranges': 'bytes'}});
}

self.addEventListener('fetch', ev => {
  const req = ev.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  const path = url.pathname;
  // vozes e fundos: do aparelho primeiro; se não tiver, baixa e guarda
  if (/\/(vozes|fundos)\/|\/familia\/v-/.test(path)){
    ev.respondWith((async () => {
      const cache = await caches.open(MEDIA), key = url.origin + path;
      let resp = await cache.match(key);
      if (!resp){ resp = await fetch(key); if (resp.ok) await cache.put(key, resp.clone()); }
      return withRange(req, resp);
    })());
    return;
  }
  // histórias da família (cifradas): o índice vem da rede primeiro; as vozes têm nome único, saem do aparelho
  // página e ícones: rede primeiro (versão nova), aparelho se estiver sem internet
  if (req.mode === 'navigate' || /\/historias\/(index\.html)?$/.test(path) || /\.(webmanifest|png)$|\/familia\/indice\.bin$/.test(path)){
    ev.respondWith((async () => {
      const cache = await caches.open(CORE);
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
        const resp = await fetch(req, {signal: ctl.signal}); clearTimeout(t);
        if (resp.ok) cache.put(req.mode === 'navigate' ? './index.html' : req, resp.clone());
        return resp;
      } catch (e){
        return (await cache.match(req, {ignoreSearch:true})) || (req.mode === 'navigate' && await cache.match('./index.html')) || Response.error();
      }
    })());
  }
});
