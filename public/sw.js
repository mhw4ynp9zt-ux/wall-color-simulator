const CACHE="wallsim-v5",AI_CACHE="wallsim-ai-v1";
const FILES=["./","index.html","base.jpg","illum.png","aux.png","manifest.webmanifest","icon-192.png","icon-512.png","icon-180.png"];
const AI_HOSTS=["cdn.jsdelivr.net","storage.googleapis.com"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==AI_CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  const url=new URL(e.request.url);
  // AI選択の部品（MediaPipe本体とモデル）は2回目以降すぐ使えるよう端末に保存
  if(AI_HOSTS.includes(url.hostname)){
    e.respondWith(caches.open(AI_CACHE).then(c=>c.match(e.request).then(r=>r||fetch(e.request).then(res=>{if(res.ok)c.put(e.request,res.clone());return res}))));
    return;
  }
  if(url.origin!==location.origin||url.pathname.startsWith("/api/"))return;
  // ページ本体は最新を優先（オフライン時は保存版）、画像などは保存版を優先
  const isPage=e.request.mode==="navigate"||url.pathname.endsWith("/")||url.pathname.endsWith("index.html");
  if(isPage){
    e.respondWith(fetch(e.request).then(res=>{if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}return res}).catch(()=>caches.match(e.request).then(r=>r||caches.match("index.html"))));
    return;
  }
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{
    if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}
    return res;})));
});
