/* 교인앱 서비스 워커 — 인터넷이 느리거나 끊겨도 앱이 열리게 합니다.
 * 버전은 index.html 의 app.js?v= 숫자를 그대로 따라갑니다(여기는 고칠 것이 없습니다). */
const V = new URL(self.location).searchParams.get('v') || '0';
const PRE = 'jjc-app2-', CACHE = PRE + V;
const SHELL = [
  './', 'app.css?v=' + V, 'app.js?v=' + V, 'config.js?v=' + V, 'phonebook.js?v=' + V, 'mokcheck.js?v=' + V,
  'apps.json', 'manifest.json', 'help.html', 'vendor/html5-qrcode.min.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

// 빠진 파일만 받아 저장본을 채웁니다. 앱 그림은 못 받아도 괜찮습니다.
async function fill() {
  const c = await caches.open(CACHE);
  const need = async list => (await Promise.all(list.map(async u => (await c.match(u)) ? '' : u))).filter(Boolean);
  await c.addAll((await need(SHELL)).map(u => new Request(u, { cache: 'no-cache' })));
  try {
    const d = await (await c.match('apps.json')).json();
    const pics = d.sections.concat(d.staff).flatMap(s => s.items).map(a => a.img).filter(Boolean);
    await Promise.all((await need(pics)).map(u => c.add(u).catch(() => {})));
  } catch (x) {}
}
self.addEventListener('install', e => { e.waitUntil(fill().then(() => self.skipWaiting())); });
// 예전 교인앱(jjc-app/gyoin)의 서비스 워커는 새로 켜질 때 같은 주소의 저장본을 모두 지웁니다.
// 그래서 새 앱을 열 때마다 빠진 것이 있는지 보고 다시 채웁니다(app.js 가 'fill' 을 보냄).
self.addEventListener('message', e => { if (e.data === 'fill') e.waitUntil(fill().catch(() => {})); });

// 같은 주소(github.io)에 교회의 다른 앱들도 있으므로, 이 앱이 만든 저장본만 지웁니다.
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PRE) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const save = (req, res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; };
const saved = (req, opts) => caches.open(CACHE).then(c => c.match(req, opts));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;      // 구글 시트·교적 요청은 건드리지 않음

  // 버전 숫자가 붙은 파일과 그림은 저장본을 먼저 (빠르게 열림)
  if (url.searchParams.get('v') === V || /\/(icons|vendor)\//.test(url.pathname)) {
    e.respondWith(saved(req).then(hit => hit || fetch(req).then(r => save(req, r)).catch(() => saved(req, { ignoreSearch: true }).then(r => r || Response.error()))));
    return;
  }
  // 첫 화면과 앱 목록은 최신 것을 먼저. 3초 안에 답이 없으면 저장본으로 엽니다.
  const page = req.mode === 'navigate' && url.href.split(/[?#]/)[0] === self.registration.scope;
  const key = page ? './' : req;
  const net = fetch(req, { cache: 'no-cache' }).then(r => save(key, r));
  e.waitUntil(net.catch(() => {}));
  // 사용법 화면은 app.css 를 숫자 없이 부르므로, 저장본은 숫자가 달라도 찾아 씁니다.
  const old = saved(key).then(hit => hit || saved(key, { ignoreSearch: true }));
  e.respondWith(old.then(hit => !hit ? net : Promise.race([net, new Promise(ok => setTimeout(ok, 3000, hit))]).catch(() => hit)));
});
