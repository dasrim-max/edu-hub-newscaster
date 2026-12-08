// 뉴스캐스터 오프라인 저장(서비스 워커, 기상캐스터 스튜디오와 같은 방식). 범위: /newscaster/
// - 앱 화면(HTML·CSS·JS·사진·글꼴, 쓰는 공통 모듈 /shared/…): 인터넷이 되면 늘 새로 받아 저장하고, 안 되면 저장해 둔 것을 쓴다
// - 배경 지우기 엔진·모델(버전이 고정된 주소): 한 번 받으면 저장해 둔 것을 쓴다
// 영상·사진·입력한 글은 여기서 다루지 않는다(공통 local 모듈: localStorage·IndexedDB).
const CACHE = "nc-v1.0";   // 바꾸면 태블릿마다 배경 지우기 파일(10MB)을 다시 받으므로 저장 방식이 바뀔 때만 바꾼다
const APP = "/newscaster/";
const SHELL = [
  APP, `${APP}index.html`, `${APP}manifest.webmanifest`, `${APP}css/newscaster.css`,
  ...["app", "art", "boot", "camera", "cut", "data", "guard", "offline", "record", "stage"].map((f) => `${APP}js/${f}.js`),
  ...["icon-192.png", "icon-512.png", "studio-gold.webp", "studio-blue.webp", "studio-neon.webp", "street-school.webp", "street-road.webp", "street-park.webp",
    ...["weather", "talk", "sports", "science", "eco", "traffic", "shop", "culture", "breaking"].map((id) => `bg-${id}.webp`)].map((f) => `${APP}img/${f}`),
  // 로그인 없이 열 때 쓰는 공통 모듈(initApp 은 교사·학생일 때만 로그인 모듈을 불러온다)
  ...["app", "config", "embed", "util", "dialog", "ui", "design", "app-styles", "local"].map((f) => `/shared/${f}.js`),
  "/shared/ui/js/theme.js", "/shared/ui/js/ui.js",
  ...["tokens", "components", "app-window", "fonts", "skin-apple"].map((f) => `/shared/ui/css/${f}.css`),
  ...["Regular", "Bold", "Black"].map((w) => `/shared/ui/fonts/CookieRun-${w}.woff2`),
];
const PINNED = ["https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/", "https://storage.googleapis.com/mediapipe-models/"];
const isPinned = (url) => PINNED.some((p) => url.startsWith(p));
const isShell = (url) => {
  const u = new URL(url);
  return u.origin === self.location.origin && (u.pathname.startsWith(APP) || u.pathname.startsWith("/shared/"));
};

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})));   // 하나가 실패해도 나머지는 저장
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("nc-") && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/** 인터넷 먼저(4초 넘게 걸리면 저장본), 받으면 저장본도 새로 */
async function networkFirst(req) {
  const c = await caches.open(CACHE);
  const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; });
  const timeout = new Promise((ok) => setTimeout(ok, 4000));
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
  } catch { /* 인터넷 안 됨 */ }
  const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === "navigate" ? await c.match(APP) : null);
  if (hit) return hit;
  return net;   // 저장본도 없으면 끝까지 기다린다
}

/** 저장본 먼저, 없으면 받아서 저장 */
async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (isPinned(req.url)) e.respondWith(cacheFirst(req));
  else if (isShell(req.url)) e.respondWith(networkFirst(req));
});

// 화면이 "배경 지우기 파일을 미리 받아 둬" 라고 보내면 받아 둔다(촬영 전에 인터넷이 끊겨도 되게)
self.addEventListener("message", (e) => {
  if (e.data?.type !== "warm") return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    let ok = true;
    for (const u of e.data.urls || []) {
      if (!isPinned(u) || await c.match(u)) continue;
      try { const res = await fetch(u); if (res.ok) await c.put(u, res); else ok = false; } catch { ok = false; }
    }
    for (const u of SHELL) if (!(await c.match(u, { ignoreSearch: true }))) ok = false;
    e.source?.postMessage({ type: "warmed", ok });
  })());
});
