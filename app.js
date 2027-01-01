/* 장유중앙교회 교인앱 */
(function () {
  'use strict';
  const CFG = window.JJC_CONFIG;
  const V = (/[?&]v=(\d+)/.exec((document.currentScript || {}).src || '') || [])[1] || '0';   // index.html 의 app.js?v= 숫자
  const VERSION = '새 교인앱 ' + V + '판';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = n => '<svg class="i" aria-hidden="true"><use href="#i-' + esc(n) + '"/></svg>';

  /* ---------- 저장소(이 폰에만) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  // 목장 열쇠는 목자 앱(mokja/index.html)과 함께 쓰므로 따옴표 없이 그대로 둠 (예전에 따옴표로 저장한 것도 읽음)
  const mokjaKey = () => { try { return (localStorage.getItem('jjc_mokja_key') || '').replace(/[^A-Za-z0-9]/g, ''); } catch (e) { return ''; } };
  let profile = store.get('jjc_profile', null);
  let family = store.get('jjc_family', []);
  let last = store.get('jjc_last', null);      // {date, service}
  let queue = store.get('jjc_queue', []);      // 인터넷 안 될 때 쌓아 두는 출석
  let APPS = null;
  let BASE = null;                                    // apps.json 원본
  let SHEET_ROWS = store.get('jjc_apps_cache', []);   // 시트에서 받은 앱 줄(공개분은 이 폰에 저장해 두었다가 인터넷이 안 될 때 씀)
  let ADMIN_ROWS = [];                                // 목회자 '앱 관리' 화면용 전체 줄
  let pendingCheckin = null;                   // QR 주소로 들어왔을 때 {loc}

  /* ---------- 시간·예배 구분 (한국 시간 기준) ---------- */
  function kst(d) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
      .formatToParts(d || new Date()).reduce((o, x) => (o[x.type] = x.value, o), {});
    return { date: p.year + '-' + p.month + '-' + p.day, min: (+p.hour) * 60 + (+p.minute), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
  }
  // 예배 시간표: 시트 「예배시간」 탭에서 받은 것(이 폰에 저장해 둠). 아직 없으면 config.js 의 SERVICES. 서버(Code.gs)와 같은 규칙입니다.
  const HM = /^([01]\d|2[0-4]):[0-5]\d$/;
  const okServices = l => (Array.isArray(l) ? l : []).filter(s => s && s.id && s.name && HM.test(s.start) && HM.test(s.from) && HM.test(s.to) && (s.date || Array.isArray(s.dow)));
  let SVC = okServices(store.get('jjc_services2', []));
  let svcLive = false;                                // 서버(Code.gs)가 예배 시간 기능을 아는 새 판인지
  const rawServices = () => SVC.length ? SVC : CFG.SERVICES;                        // 시트에 적힌 그대로(「예배 시간」 관리 화면용)
  /* 매달 첫 주일은 1부·2부 없이 연합예배(CFG.JOINT). 「매주」로 적힌 1부·2부를 둘째 주부터로 보고 첫 주일에는 연합예배를 넣음.
     시트에서 「매월 몇째」를 정해 둔 예배는 그대로 따르고, 같은 이름의 정기 예배가 이미 있으면 더 넣지 않음 */
  const REST_NTH = [2, 3, 4, 5], everyWeek = s => !s.date && !(s.nth && s.nth.length);
  const jointRow = (l, J) => { const b = J && l.find(s => s.id === J.like && !s.date); return b && { name: J.name, dow: [0], nth: [1], start: b.start, from: J.from, to: J.to, place: b.place || '' }; };
  const hasJoint = (l, J) => l.some(s => !s.date && s.name === J.name);
  // 연합예배로 드리는 절기(J.dates) 가운데 아직 시트에 없는 것: 그날 하루짜리 특별 예배로
  const jointDays = (l, J) => { const j = jointRow(l, J), t = kst().date; return !j ? [] : Object.keys(J.dates || {}).filter(d => d >= t && !l.some(s => s.date === d && s.name === J.name)).sort().map(d => ({ name: J.name, date: d, start: j.start, from: j.from, to: j.to, place: j.place })); };
  function services() {
    const l = rawServices(), J = CFG.JOINT; if (!J) return l;
    let out = l; const j = jointRow(l, J);
    if (l.some(s => J.split.includes(s.id) && everyWeek(s))) {
      out = l.map(s => J.split.includes(s.id) && everyWeek(s) ? Object.assign({}, s, { nth: REST_NTH }) : s);
      if (j && !hasJoint(l, J)) out = out.concat(Object.assign({ id: J.like }, j));
    }
    return out.concat(jointDays(l, J).map(s => Object.assign({ id: 'joint' + s.date.replace(/-/g, '') }, s)));
  }
  function setServices(l) { SVC = okServices(l); svcLive = true; store.set('jjc_services2', SVC); }
  const hm = t => { const p = t.split(':'); return +p[0] * 60 + +p[1]; };
  const endMin = s => hm(s.to) <= hm(s.from) ? hm(s.to) + 1440 : hm(s.to);          // 자정을 넘기는 예배
  const resting = (s, date) => !!s.rest && (!s.restFrom || date >= s.restFrom) && (!s.restTo || date <= s.restTo);
  // 매월 몇 번째 요일(nth): 1~5, 9=마지막. 비어 있으면 매주
  function nthOk(s, date) {
    if (!s.nth || !s.nth.length) return true;
    const d = +date.slice(8), last = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 0)).getUTCDate();
    return s.nth.includes(Math.ceil(d / 7)) || (s.nth.includes(9) && d + 7 > last);
  }
  // 특별 예배(date)는 dateTo 가 있으면 그날까지 날마다(dow 가 있으면 그 요일만)
  function onDay(k) {
    const l = services().filter(s => s.date
      ? k.date >= s.date && k.date <= (s.dateTo || s.date) && (!s.dow || !s.dow.length || s.dow.includes(k.dow))
      : s.dow.includes(k.dow) && nthOk(s, k.date) && !resting(s, k.date));
    const sp = l.filter(s => s.date);                 // 특별 예배가 출석 시간을 모두 덮는 정기 예배는 그날 없는 것(출석도 특별 예배로 남음)
    return sp.length ? l.filter(s => s.date || !sp.some(x => hm(x.from) <= hm(s.from) && endMin(x) >= endMin(s))) : l;
  }
  const dayOff = (n, d) => kst(new Date((d ? +d : Date.now()) + n * 864e5));
  function serviceAt(d) {
    const pick = (k, min) => onDay(k).filter(s => min >= hm(s.from) && min < endMin(s)).sort((a, b) => !!b.date - !!a.date || hm(a.start) - hm(b.start))[0];
    const t = kst(d);
    return pick(t, t.min) || pick(dayOff(-1, d), t.min + 1440) || null;             // 뒤: 어젯밤에 시작한 예배(송구영신 등)
  }
  function serviceOf(d) { const s = serviceAt(d); return s ? s.name : '기타'; }
  /* 첫 화면 배너: 고른 행사까지 남은 시간을 보여 줌. pick 이 비어 있으면 「다음 예배」(기본).
     pick = 특별 예배의 id 또는 직접 넣은 행사(events)의 id. 끝나면 저절로 「다음 예배」로 돌아감 */
  const DAY = /^\d{4}-\d{2}-\d{2}$/, EV_ID = /^[a-z0-9]{2,30}$/;
  function okBanner(b) {
    b = b && typeof b === 'object' ? b : {};
    const txt = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
    return { pick: EV_ID.test(b.pick || '') ? b.pick : '', cd: b.cd !== false, events: (Array.isArray(b.events) ? b.events : []).slice(0, 20)
      .filter(e => e && EV_ID.test(e.id || '') && txt(e.name, 20) && DAY.test(e.date || ''))
      .map(e => ({ id: e.id, name: txt(e.name, 20), date: e.date, dateTo: DAY.test(e.dateTo || '') && e.dateTo > e.date ? e.dateTo : '', start: HM.test(e.start || '') ? e.start : '', place: txt(e.place, 12) })) };
  }
  let BANNER = okBanner(store.get('jjc_banner', null) || CFG.BANNER);
  let setLive = false;                                // 서버(Code.gs)가 앱 설정 저장을 아는 새 판인지
  /* 앱 순서: 「앱 관리 → 순서 바꾸기」에서 정함. 묶음 이름 → 앱 번호(id) 목록. 목록에 없는 앱(나중에 넣은 앱)은 그 묶음 맨 끝에 */
  function okOrder(o) {
    const out = {};
    Object.keys(o && typeof o === 'object' ? o : {}).forEach(k => {
      if (/^[a-z]{2,20}$/.test(k) && Array.isArray(o[k])) out[k] = o[k].filter(x => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{1,40}$/.test(x)).slice(0, 100);
    });
    return out;
  }
  let ORDER = okOrder(store.get('jjc_order', null));
  function setSettings(o) {
    setLive = true; BANNER = okBanner(o.banner || CFG.BANNER); store.set('jjc_banner', BANNER);
    ORDER = okOrder(o.apporder); store.set('jjc_order', ORDER);
  }
  const dayMs = d => Date.parse(d + 'T00:00:00+09:00');
  function bannerNow() {
    const id = BANNER.pick, now = Date.now(); if (!id) return null;
    const s = services().find(x => x.id === id && x.date);
    if (s) {
      const last = dayMs(s.dateTo || s.date);
      for (let d = dayMs(s.date), i = 0; d <= last && i < 400; d += 864e5, i++) {
        if (s.dow && s.dow.length && !s.dow.includes(kst(new Date(d)).dow)) continue;
        if (now >= d + endMin(s) * 6e4) continue;                                    // 이미 끝난 날
        const start = d + (hm(s.start) + (hm(s.start) < hm(s.from) ? 1440 : 0)) * 6e4;
        return { id, kind: '특별 예배', name: s.name, place: s.place, start, timed: true, open: now >= d + hm(s.from) * 6e4, begun: now >= start };
      }
      return null;
    }
    const e = BANNER.events.find(x => x.id === id);
    if (!e || now >= dayMs(e.dateTo || e.date) + 864e5) return null;
    const start = dayMs(e.date) + (e.start ? hm(e.start) * 6e4 : 0);
    return { id, kind: '교회 행사', name: e.name, place: e.place, start, timed: !!e.start, open: false, begun: now >= start, to: e.dateTo };
  }
  function clock(t) {
    const m = hm(t) % 1440, h = Math.floor(m / 60), w = h < 1 || h >= 22 ? '밤' : h < 6 ? '새벽' : h < 12 ? '오전' : h < 18 ? '오후' : '저녁';
    return w + ' ' + (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0');
  }
  /* 목회일정 앱(plan)에서 교인에게 보이기로 고른 것. a: 이번 주 일정, c: 예배·모임 쉼·변경.
     출석 구분(serviceAt)은 건드리지 않고 첫 화면 안내에만 씀 */
  const okPlan = p => { const l = (v, f) => (Array.isArray(v) ? v : []).filter(x => x && typeof x.n === 'string' && x.n && DAY.test(x.d || '') && f(x)).slice(0, 60); p = p && typeof p === 'object' ? p : {}; return { a: l(p.a, () => 1), c: l(p.c, x => DAY.test(x.u || '') && (x.k === '쉼' || x.k === '변경')) }; };
  let PLAN = okPlan(CFG.PLAN_URL ? store.get('jjc_plan', null) : null);
  const planRest = (s, date) => !s.date && PLAN.c.some(x => x.k === '쉼' && Array.isArray(x.s) && x.s.includes(s.id) && date >= x.d && date <= x.u);
  // 지금 출석할 수 있는 예배, 없으면 다음 예배. quiet(날마다 있는 새벽기도회 등)는 출석은 받되 첫 화면에는 안내하지 않음
  function nextService() {
    const t = kst(), cur = serviceAt();
    if (cur && !cur.quiet && !planRest(cur, t.date)) return { now: true, s: cur };
    for (let i = 0; i < 15; i++) {
      const k = dayOff(i);
      const s = onDay(k).filter(x => !x.quiet && !planRest(x, k.date) && (i || hm(x.start) > t.min)).sort((a, b) => hm(a.start) - hm(b.start) || !!b.date - !!a.date)[0];
      if (s) return { now: false, s, day: i === 0 ? '오늘' : i === 1 ? '내일' : i > 6 ? koDate(k.date) : DOWS[k.dow] };
    }
    return null;
  }
  const DOWS = ['주일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const koDate = d => +d.slice(5, 7) + '월 ' + +d.slice(8) + '일';

  /* ---------- 작은 도우미 ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  async function sha(text) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
  }
  function fillMokjang(sel, val) {
    sel.innerHTML = CFG.MOKJANGS.map(m => '<option>' + esc(m) + '</option>').join('');
    if (val) sel.value = val;
  }
  function findApp(id) {
    const all = APPS.sections.flatMap(s => s.items).concat(APPS.staff.items);
    return all.find(a => a.id === id);
  }
  function openUrl(url) { if (url) location.href = url; }

  /* ---------- 화면 모드: 자동 / 라이트 / 나이트 ---------- */
  const THEME_NAME = { auto: '기기 따라', light: '밝게', dark: '어둡게' };
  const raw = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} } };
  const setAttr = (k, v) => { const d = document.documentElement; v ? d.setAttribute(k, v) : d.removeAttribute(k); };
  function paintBar() { const m = document.querySelector('meta[name="theme-color"]'); if (!m) return; const s = getComputedStyle(document.documentElement); m.content = s.getPropertyValue('--hero').trim() || '#6A0A60'; }
  function getTheme() { const t = raw.get('jjc_theme'); return t === 'light' || t === 'dark' ? t : 'auto'; }
  function applyTheme(t) { const v = t === 'auto' ? '' : t; raw.set('jjc_theme', v); setAttr('data-theme', v); paintBar(); }
  // 색: 절기 따라 · 교회색 · 등불(기본) · 하늘 · 숲 · 노을 — 밝기와 따로 고릅니다
  const COLOR_NAME = { season: '절기 따라', plum: '교회색', lamp: '등불', sky: '하늘', forest: '숲', sunset: '노을' };
  function getColor() { const c = raw.get('jjc_color'); return COLOR_NAME[c] ? c : 'lamp'; }
  function applyColor(c) { raw.set('jjc_color', c); paintColor(); }
  // 절기 색: 대림·사순 보라, 성탄·부활 금색, 성령강림 빨강, 주현·창조 초록. 해마다 부활절을 계산해 날짜를 정합니다 (목회일정 앱과 같은 규칙)
  const HUE = { '주현절': 'grn', '사순절': 'vio', '부활절': 'gold', '성령강림절': 'red', '창조절': 'grn', '대림절': 'vio', '성탄절': 'gold' }, HUE_NAME = { vio: '보라', gold: '금색', red: '빨강', grn: '초록' };
  function seasonsOf(y) {
    const a = y % 19, b = y / 100 | 0, c = y % 100, h = (19 * a + b - (b >> 2) - ((b - ((b + 8) / 25 | 0) + 1) / 3 | 0) + 15) % 30, l = (32 + 2 * (b % 4) + 2 * (c >> 2) - h - c % 4) % 7, m = (a + 11 * h + 22 * l) / 451 | 0, n = h + l - 7 * m + 114;
    const D = (m, d) => new Date(Date.UTC(y, m - 1, d)), go = (d, k) => new Date(+d + k * 864e5), sun = d => go(d, (7 - d.getUTCDay()) % 7), e = D(n / 31 | 0, n % 31 + 1);
    return [['주현절', sun(D(1, 6))], ['사순절', go(e, -42)], ['부활절', e], ['성령강림절', go(e, 49)], ['창조절', sun(D(9, 1))], ['대림절', sun(D(11, 27))], ['성탄절', D(12, 25)]].map(x => ({ n: x[0], d: x[1].toISOString().slice(0, 10) }));
  }
  function seasonNow(t) { const y = +t.slice(0, 4), l = [y - 1, y, y + 1].flatMap(seasonsOf), k = l.filter(x => x.d <= t).length; return { n: l[k - 1].n, hue: HUE[l[k - 1].n], next: l[k] }; }
  // 교회력으로 부르는 이름: 주일이면 「성탄절 첫째주일」, 평일이면 「성탄절 첫째주간」 (교적앱과 같은 규칙)
  function weekName(t) {
    const day = 864e5, at = x => Date.parse(x + 'T00:00:00Z'), now = at(t), dow = new Date(now).getUTCDay(), s = seasonNow(t), y = +t.slice(0, 4);
    const start = at([y - 1, y, y + 1].flatMap(seasonsOf).filter(x => x.d <= t).pop().d), first = start + (7 - new Date(start).getUTCDay()) % 7 * day, sun = now - dow * day;
    if (sun < first) return s.n;
    const n = Math.round((sun - first) / (7 * day)), ORD = ['첫', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
    if (!n && !dow && s.n === '부활절') return '부활주일';
    if (!n && !dow && s.n === '성령강림절') return '성령강림주일';
    return s.n + ' ' + (ORD[n] || n + 1 + '번') + '째' + (dow ? '주간' : '주일');
  }
  /* PC 오른쪽 위에 늘 붙어 있는 날짜 상자. 주일에는 주보에 적힌 이름(송년주일 등)을 함께 보여 줌 */
  let dayAt = 0;
  function renderDay() {
    const t = kst().date, c = store.get('jjc_week', null) || {}, nm = c.d === t && c.n ? c.n : weekName(t);
    $('dayD').textContent = dayName(t).replace('(일)', '(주일)');
    $('dayW').textContent = nm.split('/').map(x => x.trim()).filter(Boolean).join(' · ');
    if (new Date(t + 'T00:00:00Z').getUTCDay() || c.d === t || Date.now() - dayAt < 6e5 || !matchMedia('(min-width:960px)').matches) return;
    dayAt = Date.now();
    fetch('/jjc-app/jubo-data/latest.json').then(r => r.json()).then(j => { const w = (j.weeks || []).concat(j.week || []).find(x => x && x.date === t && x.title); if (w) { store.set('jjc_week', { d: t, n: String(w.title) }); renderDay(); } }).catch(() => {});
  }
  function paintColor() {   // 다음에 열 때 첫 그림부터 절기 색이도록 jjc_tone 에 남겨 둡니다
    let v = getColor(); if (v === 'season') { v = 's-' + seasonNow(kst().date).hue; if (raw.get('jjc_tone') !== v) raw.set('jjc_tone', v); } else if (v === 'plum') v = '';
    if ((document.documentElement.getAttribute('data-color') || '') !== v) setAttr('data-color', v);
    paintBar();
  }
  const SIZE_NAME = { m: '보통', l: '크게', xl: '아주 크게' };
  function getSize() { const z = raw.get('jjc_size'); return SIZE_NAME[z] ? z : 'm'; }
  /* 폰에서 위로 올릴 때: off 로고 상자 윗부분을 남김(처음 값) · on 「화면 넓게」 전경과 로고 상자가 모두 올라감 */
  const mouse = matchMedia('(hover:hover) and (pointer:fine)'), isPhone = () => !mouse.matches && innerWidth < 960;
  function getWide() { return raw.get('jjc_wide') === 'on' ? 'on' : 'off'; }
  function applyWide(v) { raw.set('jjc_wide', v === 'on' ? v : ''); pin(); }
  function applySize(z) { const v = z === 'm' ? '' : z; raw.set('jjc_size', v); setAttr('data-size', v); fitText(); }
  function markTheme() {
    const s = seasonNow(kst().date); $('sznNow').textContent = '지금은 ' + s.n + ' ' + HUE_NAME[s.hue]; $('sznNext').textContent = dayName(s.next.d) + '부터 ' + s.next.n;
    const on = (sel, key, cur) => document.querySelectorAll(sel).forEach(b => { const y = b.dataset[key] === cur; b.classList.toggle('on', y); b.setAttribute('aria-pressed', y); });
    on('#thMode button', 'mode', getTheme()); on('#thColor button', 'colorSet', getColor()); on('#thSize button', 'sizeSet', getSize()); on('#thWide button', 'wide', getWide());
    $('thWideBox').hidden = !isPhone();
  }
  const openTheme = () => { markTheme(); $('themeModal').hidden = false; };
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(getTheme()));

  /* ---------- 화면 시작 ---------- */
  async function init() {
    BASE = store.get('jjc_app2_base', null);
    const fresh = fetch('apps.json', { cache: 'no-cache' }).then(r => r.json());
    if (!BASE) {
      try { BASE = await fresh; store.set('jjc_app2_base', BASE); }
      catch (e) { BASE = { sections: [], staff: { items: [] } }; toast('앱 목록을 불러오지 못했어요'); }
    } else fresh.then(b => {
      if (JSON.stringify(b) === JSON.stringify(BASE)) return;
      BASE = b; store.set('jjc_app2_base', b); APPS = mergeApps(BASE, SHEET_ROWS);
      if (profile && !$('main').hidden) { renderHome(); renderStaff(); }
    }).catch(() => {});
    APPS = mergeApps(BASE, SHEET_ROWS);
    fillMokjang($('obMokjang')); fillMokjang($('meMokjang'));
    applyTheme(getTheme()); paintColor();

    const q = new URLSearchParams(location.search);
    if (q.get('action') === 'checkin') {
      pendingCheckin = { loc: q.get('loc') || 'main_hall' };
    }
    const go = q.get('go');                                 // 아이콘을 길게 눌러 바로 열기 (manifest.json 의 shortcuts)
    if (location.search) history.replaceState(null, '', location.pathname);   // 주소에서 꼬리표 지우기

    if (!profile) openOnboard('first'); else showMain();
    bindEvents();
    if (profile && go === 'scan') openScanner();
    if (profile && go === 'card') openCard();
    if (profile) silentVerify();
    showInstallBar();
    flushQueue();
    refreshSheetApps(); refreshPlan();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js?v=' + V).catch(() => {});
      const fill = () => { if (navigator.onLine && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('fill'); };   // 저장본이 빠졌으면 다시 채움
      setTimeout(fill, 4000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fill(); });
    }
  }

  function showMain() {
    $('onboard').hidden = true; $('main').hidden = false;
    renderHome(); renderMe(); renderStaff();
    if (pendingCheckin) { const p = pendingCheckin; pendingCheckin = null; startUrlCheckin(p.loc); }
  }

  /* ---------- 앱 목록: apps.json + 시트 「앱목록」 ---------- */
  // 시트 줄이 apps.json과 같은 id면 그 항목을 덮어쓰고(숨김이면 감춤), 새 id면 해당 묶음 맨 끝에 붙입니다.
  // admin=true 이면 숨긴 줄도 남기고 표시(_hidden/_src/_new)를 붙여 '앱 관리' 화면에서 씁니다.
  // apps.json 의 move: 시트에 적힌 묶음(from) 대신 다른 묶음(to)에 보여 줄 앱
  const moveOf = (base, id) => ((base && base.move) || []).find(m => m.id === id);
  const sheetSection = (id, place) => { const m = moveOf(BASE, id); return m && m.to === place ? m.from : place; };   // 시트에는 원래 묶음 이름으로 저장
  function inOrder(list, ids) {
    if (!ids || !ids.length) return list;
    const at = a => { const i = ids.indexOf(a.id); return i < 0 ? 1e6 : i; };
    return list.map((a, i) => [a, i]).sort((x, y) => at(x[0]) - at(y[0]) || x[1] - y[1]).map(x => x[0]);
  }
  function mergeApps(base, rows, admin, order = ORDER) {
    const out = JSON.parse(JSON.stringify(base || { sections: [], staff: { items: [] } }));
    out.sections = out.sections || []; out.staff = out.staff || { items: [] }; out.staff.items = out.staff.items || [];
    const locate = id => {
      for (const sec of out.sections) { const i = sec.items.findIndex(a => a.id === id); if (i > -1) return { list: sec.items, i, sec }; }
      const j = out.staff.items.findIndex(a => a.id === id);
      return j > -1 ? { list: out.staff.items, i: j } : null;
    };
    const curPlace = at => at.sec ? at.sec.id : (at.list[at.i].role === 'pastor' ? 'pastor' : 'staff');
    const placeItem = (item, r) => {
      if (r.target === 'all') { const sec = out.sections.find(x => x.id === r.section); if (sec) { delete item.role; sec.items.push(item); } return; }
      if (r.target === 'pastor') item.role = 'pastor'; else delete item.role;
      out.staff.items.push(item);
    };
    (rows || []).forEach(r => {
      if (!r || !r.id) return;
      const mv = moveOf(base, r.id);
      if (mv && r.section === mv.from) r = Object.assign({}, r, { section: mv.to });
      const at = locate(r.id), hidden = r.status === '숨김';
      if (hidden && !admin) { if (at) at.list.splice(at.i, 1); return; }
      if (!r.title) return;                                   // 내용 없는 줄은 무시
      const f = { id: r.id, icon: r.icon || '📱', title: r.title, desc: r.desc || '', url: r.url || '' };
      if (isPic(r.icon)) f.img = r.icon;                       // 그림 아이콘(시트에 data:image로 저장)
      const dated = !!(r.open || r.close);
      if (dated) { f.open = r.open || '2000-01-01'; f.close = r.close || ''; }
      if (admin) { f._src = 'sheet'; f._new = !at; f._hidden = hidden; }
      if (at) {
        const m = Object.assign({}, at.list[at.i], f);
        if (!f.img && r.icon && r.icon !== at.list[at.i].icon) { delete m.img; delete m.glyph; }   // 이모지를 새로 골랐으면 그것을 보여 줌
        if (!dated) { delete m.open; delete m.close; }
        const want = r.target === 'all' ? r.section : r.target;
        if (want && want !== curPlace(at)) { at.list.splice(at.i, 1); placeItem(m, r); }   // 다른 곳으로 옮김
        else at.list[at.i] = m;
        return;
      }
      placeItem(f, r);
    });
    out.sections.forEach(s => { s.items = inOrder(s.items, order[s.id]); });
    if (order.staff || order.pastor) out.staff.items = inOrder(out.staff.items.filter(a => a.role === 'pastor'), order.pastor).concat(inOrder(out.staff.items.filter(a => a.role !== 'pastor'), order.staff));
    return out;
  }
  function isPic(v) { return typeof v === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v); }
  function pinNow() { try { return sessionStorage.getItem('jjc_pin') || ''; } catch (e) { return ''; } }
  // PIN이 맞는지는 서버(Apps Script)만 압니다. 돌려주는 값: { role: 'staff'|'pastor' } 또는 { err: '안내 문구' }
  const PIN_OK = /^\d{4,8}$/;
  // 기기 번호(무작위, 이 폰에만) + 서버가 준 '아는 기기' 표 → 서버가 기기별로 잠그고, 남이 목사님 폰을 잠그지 못하게 함
  function devId() {
    let d = store.get('jjc_dev', '');
    if (!/^[a-f0-9]{20,40}$/.test(d)) { d = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); store.set('jjc_dev', d); }
    return d;
  }
  const withDev = p => (p && 'pin' in p ? Object.assign({}, p, { dev: devId(), dtok: store.get('jjc_dtok', '') }) : p);
  async function askPin(pin) {
    if (!PIN_OK.test(pin)) return { err: 'PIN은 숫자 4~8자리입니다.' };
    if (!CFG.GAS_URL) return { err: '구글 시트가 연결되지 않아 PIN을 확인할 수 없어요.' };
    try {
      const d = await gasPost({ action: 'pin_check', pin });
      if (d && d.ok && (d.role === 'staff' || d.role === 'pastor')) { if (d.dtok) store.set('jjc_dtok', d.dtok); return { role: d.role, weak: !!d.weak }; }
      const m = String((d && d.error) || '');
      return { err: /알 수 없는 요청/.test(m) ? '서버(Apps Script)를 새 버전으로 배포해야 합니다. 목사님께 알려 주세요.' : (m || 'PIN이 맞지 않습니다') };
    } catch (e) { return { err: isNetErr(e) ? '인터넷 연결을 확인한 뒤 다시 해 주세요.' : 'PIN을 확인하지 못했어요.' }; }
  }
  /* ---------- 서버(구글 Apps Script) 부르기 ----------
     구글 서버가 가끔 수십 초씩 답을 안 할 때가 있어서: 시간 제한을 두고, 읽기는 자동으로 몇 번 더 시도합니다. */
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  async function gasFetch(url, opts, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    try { const r = await fetch(url, Object.assign({}, opts, { signal: ctl.signal })); return await r.json(); }
    finally { clearTimeout(t); }
  }
  async function gasGet(payload, tries) {
    payload = withDev(payload);
    const n = tries || 3; let err;
    for (let i = 0; i < n; i++) {
      try { return await gasFetch(CFG.GAS_URL + '?' + new URLSearchParams(payload).toString(), {}, 12000); }
      catch (e) { err = e; if (i < n - 1) await sleepMs(1500); }
    }
    throw err;
  }
  function gasPost(payload, ms) {
    payload = withDev(payload);
    return gasFetch(CFG.GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) }, ms || 20000);
  }
  // 인터넷·서버 지연 때문에 생긴 오류인지 (시간 초과, 연결 실패, 서버가 엉뚱한 답을 줌)
  const isNetErr = e => !!e && (e.name === 'AbortError' || e instanceof TypeError || e instanceof SyntaxError);
  const netMsg = e => isNetErr(e) ? '서버가 잠시 느려요. 조금 뒤 다시 불러오기를 눌러 주세요.' : ((e && e.message) || '실패');
  async function sheetGet(payload) { return gasGet(payload); }
  // 목회일정 앱에서 고른 일정을 받아 첫 화면에 반영. 실패하면 저장해 둔 것을 그대로 씀
  let planAt = 0;
  async function refreshPlan() {
    if (!CFG.PLAN_URL) return;
    planAt = Date.now();
    try {
      const d = await gasFetch(CFG.PLAN_URL + '?action=public', {}, 12000);
      if (!d || !d.ok || !Array.isArray(d.a)) return;
      const p = okPlan(d); if (JSON.stringify(p) === JSON.stringify(PLAN)) return;
      PLAN = p; store.set('jjc_plan', p);
      if (profile && !$('main').hidden) { renderNext(); renderPlan(); }
    } catch (e) {}
  }
  const dayName = d => koDate(d) + '(' + '일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()] + ')';
  const planId = x => x.d + x.k + x.n;
  function renderPlan() {
    const t = kst().date, to = dayOff(6).date, soon = dayOff(7).date, hid = store.get('jjc_plan_x', []);
    // 쉼·변경 안내: 7일 전부터 끝나는 날까지. 닫으면 이 폰에서는 다시 나오지 않음
    $('svcNote').innerHTML = PLAN.c.filter(x => x.d <= soon && x.u >= t && !hid.includes(planId(x))).map(x => {
      const names = (Array.isArray(x.s) ? x.s : []).map(id => (services().find(s => s.id === id) || {}).name).filter(Boolean).join(' · ') || x.n;
      const span = x.u > x.d ? (x.d > t ? dayName(x.d) + '부터 ' : '') + dayName(x.u) + '까지' : (x.d === t ? '오늘 ' : '') + dayName(x.d);
      const sub = [x.m, x.k === '변경' ? [HM.test(x.t || '') ? clock(x.t) : '', x.p].filter(Boolean).join(' · ') : ''].filter(Boolean).join(' · ');
      return '<div class="band-n plan-n"><span><b>' + esc(x.k === '쉼' ? names.replace(/\s*(쉼|쉽니다)$/, '') + ' 쉽니다' : x.n) + '</b>' + esc(span) + (sub ? '<br>' + esc(sub) : '') + '</span><button class="bx" type="button" data-planx="' + esc(planId(x)) + '" aria-label="이 안내 닫기">' + svg('x') + '</button></div>';
    }).join('');
    renderWeek(t, to);
  }
  // 이번 주 교회 일정: 하루에 한 줄. 같은 날 일정이 여럿이면 첫 일정만 보이고 「자세히 보기」로 펼침. 날이 많으면 세 줄까지만 먼저 보임
  const WK_ROWS = 3, wkOpen = new Set();
  function renderWeek(t, to) {
    const days = {};
    PLAN.a.filter(x => x.d <= to && (x.e || x.d) >= t).forEach(x => { const k = x.d < t ? t : x.d; (days[k] = days[k] || []).push(x); });
    const keys = Object.keys(days).sort(), rest = keys.length - WK_ROWS;
    const sub = x => { const w = [HM.test(x.t || '') ? clock(x.t) : '', x.p, x.e && x.e > x.d ? dayName(x.e) + '까지' : ''].filter(Boolean); return w.length ? '<small>' + w.map(v => '<span class="nb">' + esc(v) + '</span>').join(' · ') + '</small>' : ''; };
    $('weekSec').hidden = !keys.length;
    $('weekList').innerHTML = keys.map((k, i) => {
      const l = days[k].filter(x => x.d === k).concat(days[k].filter(x => x.d !== k)), more = l.slice(1), on = wkOpen.has(k);      // 그날 시작하는 일정이 먼저, 이어지는 일정은 뒤로
      const head = '<span class="wd" aria-label="' + esc(dayName(k)) + '"><b>' + +k.slice(8) + '</b><i>' + (k === t ? '오늘' : '일월화수목금토'[new Date(k + 'T00:00:00Z').getUTCDay()]) + '</i></span><span class="tx"><b>' + esc(l[0].n) + '</b>' + sub(l[0]);
      return '<li class="wk"' + (i >= WK_ROWS && !wkOpen.has('all') ? ' hidden' : '') + '>' + (more.length
        ? '<button class="wk-h" type="button" data-wk="' + k + '" aria-expanded="' + on + '" aria-controls="wk-' + k + '">' + head + '<span class="wk-m"><span>외 ' + more.length + '개</span><span class="mo"><span>' + (on ? '접기' : '자세히 보기') + '</span>' + svg('go') + '</span></span></span></button>' +
          '<ul class="wk-d" id="wk-' + k + '"' + (on ? '' : ' hidden') + '>' + more.map(x => '<li><b>' + esc(x.n) + '</b>' + sub(x) + '</li>').join('') + '</ul>'
        : '<div class="wk-h">' + head + '</span></div>') + '</li>';
    }).join('') + (rest > 0 && !wkOpen.has('all') ? '<li class="wk wk-all"><button type="button" data-wk="all">일정 더 보기 (' + rest + '일)' + svg('go') + '</button></li>' : '');
    fitText('.wkc .tx b,.wkc .tx small,.wk-d b');
  }
  $('weekList').addEventListener('click', e => {
    const b = e.target.closest('[data-wk]'); if (!b) return;
    const k = b.dataset.wk, on = !wkOpen.has(k); wkOpen[on ? 'add' : 'delete'](k);
    if (k === 'all') { const first = $('weekList').querySelector('.wk[hidden]'); $('weekList').querySelectorAll('.wk[hidden]').forEach(li => { li.hidden = false; }); b.parentNode.remove(); const f = first && first.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
    else { b.setAttribute('aria-expanded', on); b.querySelector('.mo span').textContent = on ? '접기' : '자세히 보기'; $('wk-' + k).hidden = !on; }
    fitText('.wkc .tx b,.wkc .tx small,.wk-d b');
  });
  document.addEventListener('click', e => { const b = e.target.closest('[data-planx]'); if (!b) return; const now = PLAN.c.map(planId); store.set('jjc_plan_x', store.get('jjc_plan_x', []).filter(k => now.includes(k)).concat(b.dataset.planx)); renderPlan(); });
  // 시트에 올라온 앱 줄을 받아 홈에 반영. 실패하거나 예전 Code.gs면 조용히 넘어가고 apps.json(+저장해 둔 목록)만 보여 줍니다.
  let sheetAt = 0;
  async function refreshSheetApps(force) {
    if (!CFG.GAS_URL) return;
    try {
      const d = await sheetGet({ action: 'apps', pin: pinNow() });
      if (!d || !d.ok || !Array.isArray(d.items)) return;
      sheetAt = Date.now();
      if (Array.isArray(d.services) && d.sv >= 3) { setServices(d.services); renderSvcAdmin(); }
      const ord = JSON.stringify(ORDER);
      if (d.settings && typeof d.settings === 'object') setSettings(d.settings);
      renderBanAdmin(); tickHome();
      const same = JSON.stringify(d.items) === JSON.stringify(SHEET_ROWS) && ord === JSON.stringify(ORDER);
      SHEET_ROWS = d.items;
      store.set('jjc_apps_cache', d.items.filter(x => !x.target || x.target === 'all'));
      if (force || !same) { APPS = mergeApps(BASE, SHEET_ROWS); if (profile && !$('main').hidden) { renderHome(); renderStaff(); } }
    } catch (e) { /* 인터넷이 없으면 저장해 둔 목록 그대로 */ }
  }

  /* ---------- 홈 ---------- */
  function iconHtml(a) {
    if (a.img) return '<span class="ic"><img src="' + esc(a.img) + '" alt=""></span>';
    if (a.glyph) return '<span class="ic gl" style="background:' + esc(/^#[0-9A-Fa-f]{6}$/.test(a.color) ? a.color : '#6A0A60') + '">' + svg(a.glyph) + '</span>';
    return '<span class="ic em">' + esc(a.icon || '•') + '</span>';
  }
  // 닫는 날이 정해진 앱: 언제까지 열려 있는지
  function untilText(a) {
    if (!a.open || !a.close) return '';
    const d = Math.round((Date.parse(a.close) - Date.parse(kst().date)) / 864e5), p = a.close.split('-');
    return d < 0 ? '' : d === 0 ? '오늘까지' : d <= 7 ? d + '일 남음' : +p[1] + '/' + +p[2] + '까지';
  }
  const SPECIAL = ['summary', 'phonebook', 'mokcheck', 'mokstat'];
  function cardHtml(a, cls) {
    const u = untilText(a);
    const inner = '<span class="md">' + iconHtml(a) + '</span><span class="tx"><b class="nm">' + esc(a.title) + '</b><span class="ds">' + esc(a.desc || '') + '</span></span>' + (u ? '<span class="until">' + u + '</span>' : '');
    const go = '<span class="go">' + svg('go') + '</span>';
    if (a.special === 'mokja') {
      const has = !!mokjaKey();
      return '<div class="' + cls + ' has-opts">' + inner + '<span class="opts">' +
        '<button type="button" class="btn primary" data-mokja="open">' + (has ? '목장 열기' : '링크 등록') + '</button>' +
        (has ? '<button type="button" class="btn" data-mokja="set">링크 변경</button>' : '') +
        (a.guide ? '<a class="btn" href="' + esc(a.guide) + '">사용 안내</a>' : '') + '</span></div>';
    }
    if (a.options) return '<button type="button" class="' + cls + '" data-opts="' + esc(a.id) + '">' + inner + go + '</button>';
    if (SPECIAL.includes(a.special)) return '<button type="button" class="' + cls + '" data-special="' + a.special + '">' + inner + go + '</button>';
    if (a.url) return '<a class="' + cls + '" href="' + esc(a.url) + '">' + inner + go + '</a>';
    return '<div class="' + cls + ' soon">' + inner + '<span class="until">준비 중</span></div>';
  }
  function openOptions(id) {
    const a = findApp(id); if (!a || !a.options) return;
    $('optTitle').textContent = a.title;
    $('optList').innerHTML = a.options.map(x => x.url ? '<a class="row" href="' + esc(x.url) + '"><span class="tx"><b class="nm">' + esc(x.label) + '</b></span><span class="go">' + svg('go') + '</span></a>'
      : '<div class="row soon"><span class="tx"><b class="nm">' + esc(x.label) + '</b></span><span class="until">준비 중</span></div>').join('');
    $('optModal').hidden = false;
  }
  // 시즌 앱: open 날짜부터 close 날짜까지만 보임 (한국 날짜 기준)
  function isOpen(a) {
    if (!('open' in a)) return true;
    const today = kst().date;
    return !!a.open && today >= a.open && (!a.close || today <= a.close);
  }
  // PC 화면: 앱이 한두 개뿐인 묶음이 나란히 오면 반씩 나눠 한 줄에 놓음 (휴대폰에서는 영향 없음)
  function sectionsHtml(list) {
    const l = list.filter(s => s.items.some(isOpen)), few = s => s && s.items.filter(isOpen).length <= 2;
    let out = '';
    for (let i = 0; i < l.length; i++) {
      if (few(l[i]) && few(l[i + 1])) { out += sectionHtml(l[i], true) + sectionHtml(l[i + 1], true); i++; } else out += sectionHtml(l[i]);
    }
    return out;
  }
  const SEC_EN = { worship: 'Worship &amp; Word', season: 'Season &amp; Mission', grow: 'Education &amp; Club', office: 'Church Office', etc: 'More' };   // PC 화면의 작은 글자
  function sectionHtml(sec, half) {
    const items = sec.items.filter(isOpen);
    if (!items.length) return '';
    return '<section class="sec sec-' + esc(sec.id) + (half ? ' half' : '') + '"><div class="sh"><div>' + (SEC_EN[sec.id] ? '<span class="eng" aria-hidden="true">' + SEC_EN[sec.id] + '</span>' : '') + '<h2>' + esc(sec.title) + '</h2></div><span class="cnt"><b>' + items.length + '</b>개</span></div><div class="tiles">' + items.map(a => cardHtml(a, 'tile')).join('') + '</div></section>';
  }
  let cdAt = 0;                                       // 카운트다운이 끝나는 때 (0이면 없음)
  function renderNext() {
    const n = nextService(), b = bannerNow(), box = document.querySelector('.next');
    box.hidden = !n && !b; if (box.hidden) { cdAt = 0; return; }
    const at = x => (x.now ? clock(x.s.start) + ' 시작' : x.day + ' ' + clock(x.s.start)) + (x.s.place ? ' · ' + x.s.place : '');
    const put = (id, t) => { if ($(id).textContent !== t) { $(id).textContent = t; fitText('#' + id); } };
    box.classList.toggle('event', !!b);
    box.classList.toggle('now', b ? b.open : n.now);
    cdAt = 0;
    let more = '';
    if (b) {
      const k = kst(new Date(b.start)), t = kst(), off = Math.round((dayMs(k.date) - dayMs(t.date)) / 864e5);
      const day = off === 0 ? '오늘' : off === 1 ? '내일' : koDate(k.date) + ' ' + DOWS[k.dow];
      put('nxLabel', b.open ? '지금 출석할 수 있어요' : b.begun ? (b.to ? '지금 함께하고 있어요' : '오늘이에요') : b.kind);
      $('nxLabel').classList.toggle('kind', !b.open && !b.begun);      // 「특별 예배」 같은 종류 이름만 쓰일 때: PC에서는 숨김
      put('nxName', b.name);
      put('nxWhen', (b.begun && b.to ? koDate(b.to) + '까지' : day + (b.timed ? ' ' + clock(String(Math.floor(k.min / 60)).padStart(2, '0') + ':' + String(k.min % 60).padStart(2, '0')) : '')) + (b.place ? ' · ' + b.place : ''));
      if (!b.begun && BANNER.cd) cdAt = b.start;         // 목회자가 카운트다운을 껐으면 이름과 날짜만
      $('cd').classList.toggle('days', !b.timed);
      if (n && n.s.id !== b.id) more = (n.now ? '지금 출석할 수 있어요' : '다음 예배') + ' · ' + n.s.name + ' · ' + at(n).split(' · ')[0];
    } else { $('nxLabel').classList.remove('kind'); put('nxLabel', n.now ? '지금 출석할 수 있어요' : '다음 예배'); put('nxName', n.s.name); put('nxWhen', at(n)); }
    $('nxMore').hidden = !more; put('nxMore', more);
    $('cd').hidden = !cdAt; if (cdAt) tickCd();
  }
  function tickCd() {
    const left = Math.ceil((cdAt - Date.now()) / 1000);
    if (left <= 0) return renderNext();
    const two = v => String(v).padStart(2, '0'), set = (id, v) => { v = String(v); if ($(id).textContent !== v) $(id).textContent = v; };
    const days = $('cd').classList.contains('days');
    set('cdD', days ? Math.ceil(left / 86400) : Math.floor(left / 86400)); set('cdDu', days ? '일 남았어요' : '일');
    set('cdH', two(Math.floor(left / 3600) % 24)); set('cdM', two(Math.floor(left / 60) % 60)); set('cdS', two(left % 60));
  }
  setInterval(() => { if (cdAt && document.visibilityState === 'visible' && !$('main').hidden && !$('tab-home').hidden) tickCd(); }, 1000);
  function renderAtt() {
    const done = last && last.date === kst().date, b = $('attBadge');
    b.classList.toggle('on', !!done);
    b.innerHTML = done ? svg('check') + '오늘 출석 완료 · ' + esc(last.service) : '오늘은 아직 출석 전이에요';
  }
  function renderHome() {
    renderDay();
    $('helloName').textContent = profile.name;
    const duty = dutyOf(profile);                       // 내 정보에서 고른 직분을 이름 뒤 괄호에
    $('helloTitle').textContent = duty ? ' 님' : ' 성도님';
    $('helloDuty').textContent = duty ? '(' + duty + ')' : ''; $('helloDuty').hidden = !duty;
    $('helloMsg').textContent = kst().dow === 0
      ? (CFG.GREETING_SUNDAY || '오늘도 은혜로운 예배 되세요!')
      : (CFG.GREETING_WEEKDAY || '오늘도 주님 안에서 평안하세요.');
    renderCard(); renderNext(); renderAtt(); renderPlan();
    const pn = $('pendingNote');
    pn.hidden = !queue.length;
    pn.textContent = queue.length ? '보관한 출석 ' + queue.length + '건은 자동으로 다시 보냅니다' : '';
    $('sections').innerHTML = sectionsHtml(APPS.sections);
    fitText();
  }
  // 앱 제목·설명·인사말이 두 줄로 밀리지 않게: 칸보다 길면 글자를 조금 줄임 (그래도 넘치면 …)
  const FIT = '.tile .nm,.tile .ds,.row .nm,.row .ds,#helloMsg,#nxName,#nxWhen,#nxMore,#meTitle,#helloWho,#photoNote,.ib-tx b,.ib-tx i,.wkc .tx b,.wkc .tx small,.wk-d b';
  function fitText(sel, few) {
    const all = typeof sel !== 'string'; let short = false;
    if (all) $('sections').classList.toggle('few', few === true);       // PC: 설명이 길어 잘릴 때만 한 줄에 놓는 앱을 한 칸 줄임
    const l = [...document.querySelectorAll(all ? FIT : sel)];
    l.forEach(e => { e.style.fontSize = ''; e.classList.remove('two'); });
    l.map(e => { const box = e.id === 'helloMsg' ? e.parentNode : e; return [e, box.clientWidth, e.scrollWidth, parseFloat(getComputedStyle(e).fontSize)]; }).forEach(([e, w, need, fs]) => {
      if (!w || need <= w) return;
      if (e.id === 'helloMsg' && need > w * (innerWidth < 960 ? 1.3 : 1.16)) return e.classList.add('two');      // 인사말이 아주 길거나 글자를 크게 해 둔 경우만 두 줄
      const k = Math.floor(w / need * 98) / 100, min = e.id === 'photoNote' ? .6 : e.id === 'meTitle' || e.id === 'helloWho' ? .7 : e.id === 'helloMsg' ? .75 : e.id === 'nxName' ? .5 : innerWidth >= 960 && e.closest('.tile,.row') ? .74 : .78;
      e.style.fontSize = Math.max(min, k) * fs + 'px';
      if (k < min && innerWidth >= 960 && getSize() === 'm' && e.closest('#sections')) short = true;
      if (k < min && (getSize() !== 'm' || e.id || e.closest('.wkc'))) { e.style.fontSize = ''; e.classList.add('two'); }       // 글자를 크게 해 둔 폰은 자르지 말고 두 줄로
    });
    if (all && short && few !== true && !(document.fonts && document.fonts.status === 'loading')) return fitText(null, true);       // 글꼴이 다 온 뒤에만 판단
    clearDisc(false);
  }
  // 이름이 길어 교회 로고에 닿을 때만 글 묶음을 그만큼 아래로 내림 (로고는 그대로)
  function clearDisc(small) {
    const box = document.querySelector('.next'), disc = document.querySelector('.hero .disc'); if (!box || !disc) return;
    box.style.marginTop = ''; if (!small) disc.classList.remove('sm');
    const d = disc.getBoundingClientRect(), R = d.width / 2, cx = d.left + R, cy = d.top + R; if (!R || !box.offsetWidth) return;
    let push = 0;
    ['nxName', 'nxWhen'].forEach(id => {
      const r = document.createRange(); r.selectNodeContents($(id));
      [...r.getClientRects()].forEach(q => {
        const dx = Math.max(0, cx - q.right), low = dx < R ? cy + Math.sqrt(R * R - dx * dx) : -1e9;             // 글 오른쪽 끝에서 로고가 내려온 높이
        if (q.width > 2 && q.bottom > cy - R) push = Math.max(push, low + 4 - (q.top + q.height * .14));
      });
    });
    if (push > 0 && !small && innerWidth >= 960) { disc.classList.add('sm'); return clearDisc(true); }      // PC: 전경이 줄지 않게 로고를 먼저 작게
    if (push > 0) box.style.marginTop = parseFloat(getComputedStyle(box).marginTop) + Math.ceil(push) + 'px';
  }
  let fitT = 0;
  addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(() => fitText(), 120); });
  if (document.fonts && document.fonts.addEventListener) { document.fonts.addEventListener('loadingdone', fitText); document.fonts.ready.then(fitText); }   // 글꼴이 늦게 오면 다시 맞춤
  // 화면을 켜 둔 채 시간이 지나도 '다음 예배'와 출석 표시가 맞도록
  const tickHome = () => { if (getColor() === 'season') paintColor(); if (profile && !$('main').hidden) { renderDay(); renderNext(); renderAtt(); } };
  setInterval(tickHome, 30000);
  // 앱을 켜 둔 채로 다시 볼 때: 10분이 지났으면 앱 목록과 예배 시간도 새로 받음
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; tickHome(); if (sheetAt && Date.now() - sheetAt > 6e5) refreshSheetApps(); if (Date.now() - planAt > 6e5) refreshPlan(); });

  /* ---------- 사역자 탭 ---------- */
  // 권한: 'staff'(사역자) 또는 'pastor'(목회자 — 사역자용도 모두 보임). 앱을 닫으면 다시 잠깁니다.
  function role() { try { const r = sessionStorage.getItem('jjc_staff'); return r === 'staff' || r === 'pastor' ? r : ''; } catch (e) { return ''; } }
  function renderStaff(keep) {
    const r = role();
    $('staffLock').hidden = !!r; $('staffBody').hidden = !r;
    if (r !== 'pastor') ordDraft = null;
    if (!r) return;
    const st = APPS.staff;
    const list = l => l.filter(isOpen).map(a => cardHtml(a, 'row')).join('');
    const zone = (title, sub, inner) => '<section class="zone"><h2>' + esc(title) + '</h2>' + (sub ? '<p class="muted small">' + esc(sub) + '</p>' : '') + inner + '</section>';
    const rows = h => h && '<div class="rows">' + h + '</div>';
    const pastorList = list(st.items.filter(a => a.role === 'pastor'));
    const staffList = list(st.items.filter(a => a.role !== 'pastor'));
    // 순서: 목회자 전용 → 사역자 전용 → 앱 관리 (사역자·목자는 '사역자·목자' 칸만)
    $('staffBody').innerHTML = '<div class="role-bar"><span>' + (r === 'pastor' ? '목회자로 열림' : '사역자·목자로 열림') + '</span><button type="button" id="btnLock">' + svg('lock') + '잠그기</button></div>' +
      (r === 'pastor' && pastorList ? zone(st.pastorTitle || '목회자 전용', '목회자 PIN에서만 보여요', rows(pastorList)) : '') +
      zone('사역자·목자', '', (rows(staffList) || '<p class="muted">아직 열린 앱이 없어요.</p>') + '<div id="summaryBox"></div>') +
      (r === 'pastor' ? '<section class="zone adm"><div id="banAdmin"></div></section><section class="zone adm"><div id="svcAdmin"></div></section><section class="zone adm"><div id="appAdmin"></div>' + (CFG.CARD_VERIFY ? '<div id="cardAdmin"></div>' : '') + '</section>' : '');
    fitText();
    if (r === 'pastor') { renderBanAdmin(); renderSvcAdmin(); if (keep === true) renderAppAdmin(); else loadAppAdmin(); }
    if (r === 'pastor' && CFG.CARD_VERIFY) loadCardAdmin();
  }
  async function showSummary() {
    const box = $('summaryBox');
    box.innerHTML = '<div class="card"><p class="muted">불러오는 중…</p></div>';
    box.scrollIntoView({ behavior: 'smooth' });
    if (!CFG.GAS_URL) { box.innerHTML = '<div class="card"><p class="muted">연습 모드입니다. 구글 시트 주소(GAS_URL)를 연결하면 목장별 출석이 여기에 보입니다.</p></div>'; return; }
    try {
      const pin = sessionStorage.getItem('jjc_pin') || '';
      const d = await gasGet({ action: 'summary', pin });
      if (!d.ok) throw new Error(d.error || '실패');
      const rows = d.groups.map(g => '<tr><td>' + esc(g.mokjang) + '</td><td><b>' + g.count + '</b>명<div class="names">' + esc(g.names.join(', ')) + '</div></td></tr>').join('');
      box.innerHTML = '<div class="card"><div class="sum-head"><h2>오늘 QR 출석</h2><button class="btn" id="sumRefresh" type="button">새로고침</button></div>' +
        '<p class="muted small">' + esc(d.date) + ' · 합계 ' + d.total + '명 · ' + esc(d.services.join(' / ') || '아직 없음') + '</p>' +
        (rows ? '<table class="tbl"><tr><th>목장</th><th>출석</th></tr>' + rows + '</table>' : '<p class="muted">오늘 QR을 찍은 분이 없어요.</p>') + '</div>';
    } catch (e) {
      box.innerHTML = '<div class="card"><p class="err">현황을 불러오지 못했어요. ' + esc(netMsg(e)) + '</p><button class="btn" id="sumRefresh" type="button">다시 불러오기</button></div>';
    }
  }

  /* ---------- 교인 전화번호 찾기: 누를 때만 phonebook.js 를 불러옴 (교적앱 계정으로 따로 로그인) ---------- */
  const addon = (file, name) => window[name] ? Promise.resolve(window[name]) : new Promise((ok, no) => {
    const el = document.createElement('script');
    el.src = file + '?v=' + V; el.onload = () => ok(window[name]); el.onerror = () => { el.remove(); no(new Error('load')); };
    document.head.appendChild(el);
  });
  const phonebook = () => addon('phonebook.js', 'JJC_PHONEBOOK');
  const openPhonebook = () => phonebook().then(p => p.open()).catch(() => toast('인터넷 연결을 확인한 뒤 다시 해 주세요'));

  // 우리 목장 출석 체크: 목장 링크를 아직 등록하지 않았으면 먼저 등록
  function openMokcheck() {
    if (!mokjaKey() && !mokjaRegister()) return;
    addon('mokcheck.js', 'JJC_MOKCHECK').then(m => m.open(mokjaKey())).catch(() => toast('인터넷 연결을 확인한 뒤 다시 해 주세요'));
  }

  const openMokstat = () => addon('mokcheck.js', 'JJC_MOKCHECK').then(m => m.status(showSummary)).catch(() => toast('인터넷 연결을 확인한 뒤 다시 해 주세요'));

  /* ---------- 목자 앱: 목장 열쇠는 이 폰에만 저장 ---------- */
  function mokjaKeyFrom(text) {
    const t = String(text || '').trim();
    const m = /[?&]k=([A-Za-z0-9]{6,32})/.exec(t);
    if (m) return m[1];
    return /^[A-Za-z0-9]{6,32}$/.test(t) ? t : '';
  }
  function mokjaRegister() {
    const v = prompt('카톡으로 받은 "우리 목장 앱" 링크를 붙여 넣어 주세요.\n(이 폰에만 저장됩니다)');
    if (v == null) return false;
    const k = mokjaKeyFrom(v);
    if (!k) { toast('링크를 다시 확인해 주세요'); return false; }
    try { localStorage.setItem('jjc_mokja_key', k); } catch (e) {} renderStaff(); toast('등록했어요');
    return true;
  }
  function mokjaOpen() {
    let k = mokjaKey();
    if (!k) { if (!mokjaRegister()) return; k = mokjaKey(); }
    const a = findApp('mokja');
    location.href = a.url + '?k=' + encodeURIComponent(k);
  }

  /* ---------- 내 교인 카드: 사진은 이 폰에만 저장 ---------- */
  const getPhoto = () => store.get('jjc_photo', '');
  function readPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const W = 480, H = 600, c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d'), r = Math.max(W / img.width, H / img.height), w = img.width * r, h = img.height * r;
        x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('read')); };
      img.src = url;
    });
  }
  function photoHtml(initial) {
    const p = getPhoto();
    return p ? '<img src="' + p + '" alt="내 사진">' : '<span>' + esc(initial || '?') + '</span>';
  }
  function renderCard() {
    if (!profile) return;
    const ini = (profile.name || '?').trim().charAt(0);
    $('photoThumb').innerHTML = photoHtml(ini); $('btnProfile').innerHTML = photoHtml(ini);
    const staff = profile.mokjang === '교역자', duty = dutyOf(profile);
    // 이름 님 (직분). 직분을 고르지 않은 분은 이름 성도 (목장)
    $('meTitle').innerHTML = '<span class="nb">' + esc(profile.name) + (duty ? ' 님' : ' 성도') + '</span> <span class="nb paren">(' + esc(duty || profile.mokjang) + ')</span>';
    $('meSub').textContent = profile.mokjang; $('meSub').hidden = !duty || staff;
    fitText('#meTitle');
    $('btnPhotoDel').hidden = !getPhoto();
    $('btnPhotoUndo').hidden = !store.get('jjc_photo_prev', '');
    $('idcPhoto').innerHTML = photoHtml(ini);
    $('idcName').textContent = profile.name + (profile.mokjang === '교역자' ? ' 님' : ' 성도');
    $('idcMok').textContent = profile.mokjang;
  }
  let cardTimer = null;
  function tickCard() {
    $('idcTime').textContent = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'medium' }).format(new Date());
  }
  function openCard() {
    renderCard(); tickCard(); clearInterval(cardTimer); cardTimer = setInterval(tickCard, 1000);
    $('cardModal').hidden = false;
    refreshCardStatus();
  }
  function closeCard() { clearInterval(cardTimer); $('cardModal').hidden = true; }

  /* ---------- 교인 카드 "교회 확인" (CARD_VERIFY가 켜졌을 때만) ---------- */
  const NOTE_DEFAULT = '장유중앙교회 안에서 쓰는 교인 카드입니다.<br>공식 신분증이 아니며, 교회의 확인을 받은 카드가 아닙니다.';
  async function cardHash() { return (await sha('card:' + getPhoto())).slice(0, 24); }
  function fmtDate(d) { return String(d || '').replace(/-/g, '.'); }
  function setCardUi(badge, tone, action, note) {
    const b = $('idcBadge'), a = $('cardAction');
    b.hidden = !badge; b.className = 'idc-badge ' + (tone || ''); b.textContent = badge || '';
    a.hidden = !action; a.innerHTML = action || '';
    $('cardNote').innerHTML = note || NOTE_DEFAULT;
  }
  async function cardCall(method, payload) {
    return method === 'GET' ? gasGet(payload) : gasPost(payload);
  }
  function applyCardStatus(st, date) {
    if (st === '확인됨') setCardUi('교회 확인 완료 · ' + fmtDate(date), 'ok', '', '교회(목회자)가 직접 만나 확인한 카드입니다.<br>확인 후 1년 동안 유효하며, 사진을 바꾸면 다시 확인받아야 합니다.');
    else if (st === '대기') setCardUi('확인 대기 중', 'wait', '', '확인 요청을 보냈어요. 교역자를 만나 이 카드의 사진과 얼굴을 확인받으면 완료됩니다.');
    else setCardUi('', '', '<button id="btnCardReq" class="btn primary big" type="button">교회 확인 요청' + (st === '만료' ? ' (기간이 지났어요)' : '') + '</button>',
      '교역자가 직접 만나 사진과 얼굴을 확인하면 "교회 확인 완료"가 붙습니다. 사진은 서버로 보내지 않습니다.');
  }
  async function refreshCardStatus() {
    if (!CFG.CARD_VERIFY) { setCardUi('', '', '', ''); return; }
    if (!CFG.GAS_URL) { setCardUi('', '', '', '구글 시트가 연결되면 사용할 수 있어요.'); return; }
    if (!getPhoto()) { setCardUi('', '', '', '먼저 내 정보에서 사진을 등록해 주세요.'); return; }
    const hash = await cardHash();
    setCardUi('확인 중…', 'wait', '', '');
    try {
      const d = await cardCall('GET', { action: 'card_status', name: profile.name, phone4: profile.phone4, hash });
      if (!d.ok) throw new Error(d.error);
      if (d.status === '확인됨') store.set('jjc_card_ok', { hash, date: d.date }); else store.del('jjc_card_ok');
      applyCardStatus(d.status, d.date);
    } catch (e) {
      const c = store.get('jjc_card_ok', null);
      if (c && c.hash === hash) setCardUi('교회 확인 완료 · ' + fmtDate(c.date) + ' (오프라인)', 'ok', '', '인터넷이 연결되면 다시 확인합니다.');
      else setCardUi('', '', '', '확인 상태를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.');
    }
  }
  async function requestCardCheck() {
    const hash = await cardHash();
    try {
      const d = await cardCall('POST', { action: 'card_request', name: profile.name, mokjang: profile.mokjang, phone4: profile.phone4, hash });
      if (!d.ok) throw new Error(d.error);
      applyCardStatus(d.status, d.date); toast('확인 요청을 보냈어요');
    } catch (e) { toast('요청하지 못했어요. 인터넷을 확인해 주세요'); }
  }

  /* 목회자 PIN: 확인 대기 · 확인된 목록 */
  async function loadCardAdmin() {
    const box = $('cardAdmin'); if (!box) return;
    box.innerHTML = '<div class="card"><h2>교인 카드 확인</h2><p class="muted small">불러오는 중…</p></div>';
    if (!CFG.GAS_URL) { box.innerHTML = '<div class="card"><h2>교인 카드 확인</h2><p class="muted small">구글 시트 연결 후 사용할 수 있어요.</p></div>'; return; }
    try {
      const d = await cardCall('GET', { action: 'card_list', pin: sessionStorage.getItem('jjc_pin') || '' });
      if (!d.ok) throw new Error(d.error);
      const row = (x, op, label) => '<li><div><b>' + esc(x.name) + '</b> <span class="muted small">' + esc(x.mokjang) + ' · ' + esc(x.phone4) + '</span><div class="muted small">' +
        (op === 'approve' ? '요청 ' + fmtDate(x.requested) : (x.status === '만료' ? '만료 · 확인 ' : '확인 ') + fmtDate(x.approved)) + '</div></div>' +
        '<button type="button" class="btn ' + (op === 'approve' ? 'primary' : 'danger-soft') + '" data-card-op="' + op + '" data-n="' + esc(x.name) + '" data-p="' + esc(x.phone4) + '" data-h="' + esc(x.hash) + '" data-m="' + esc(x.mokjang) + '">' + label + '</button></li>';
      box.innerHTML = '<div class="card"><h2>교인 카드 확인</h2>' +
        '<p class="muted small" style="margin:-4px 0 10px">성도님을 직접 만나, 폰 카드의 사진과 얼굴이 같은지 보고 승인해 주세요.</p>' +
        '<div class="sub-h">확인 대기 ' + d.pending.length + '명</div><ul class="card-list">' + (d.pending.map(x => row(x, 'approve', '승인')).join('') || '<li class="muted small">대기 중인 요청이 없어요</li>') + '</ul>' +
        '<div class="sub-h">확인된 분 ' + d.confirmed.length + '명 <span class="muted small">(유효 ' + d.validDays + '일)</span></div><ul class="card-list">' + (d.confirmed.map(x => row(x, 'revoke', '해제')).join('') || '<li class="muted small">아직 없어요</li>') + '</ul>' +
        '<button type="button" class="btn" id="btnCardAdminRefresh">새로고침</button></div>';
    } catch (e) { box.innerHTML = '<div class="card"><h2>교인 카드 확인</h2><p class="err">불러오지 못했어요. ' + esc(netMsg(e)) + '</p><button type="button" class="btn" id="btnCardAdminRefresh">다시 불러오기</button></div>'; }
  }
  async function cardAdminOp(btn) {
    const op = btn.dataset.cardOp;
    if (op === 'revoke' && !confirm(btn.dataset.n + ' 님의 교회 확인을 해제할까요?')) return;
    if (op === 'approve' && !confirm(btn.dataset.n + ' 님을 직접 만나 사진과 얼굴을 확인하셨나요?')) return;
    btn.disabled = true;
    try {
      const d = await cardCall('POST', { action: 'card_approve', pin: sessionStorage.getItem('jjc_pin') || '', op, name: btn.dataset.n, mokjang: btn.dataset.m, phone4: btn.dataset.p, hash: btn.dataset.h });
      if (!d.ok) throw new Error(d.error);
      toast(op === 'approve' ? '승인했어요' : '해제했어요');
    } catch (e) { toast('처리하지 못했어요: ' + e.message); }
    loadCardAdmin();
  }

  /* ---------- 목회자 전용: 예배 시간 (특별 예배 넣기 · 방학 · 고치기) ---------- */
  const DOW1 = '일월화수목금토';
  const md = d => d ? +d.slice(5, 7) + '/' + +d.slice(8) : '';
  function svcWhen(s) {
    if (s.date) {
      if (s.dateTo) return koDate(s.date) + ' ~ ' + koDate(s.dateTo) + ' ' + (s.dow && s.dow.length ? dowText(s) : '날마다') + ' ' + clock(s.start);
      return koDate(s.date) + ' ' + DOWS[new Date(s.date + 'T00:00:00Z').getUTCDay()] + ' ' + clock(s.start);
    }
    return dowText(s) + ' ' + clock(s.start);
  }
  const NTH = { 1: '첫째', 2: '둘째', 3: '셋째', 4: '넷째', 5: '다섯째', 9: '마지막' };
  function dowText(s) {
    const d = s.dow.slice().sort((a, b) => a - b), run = d.length > 2 && d.every((x, i) => !i || x === d[i - 1] + 1);
    return (s.nth && s.nth.slice().sort().join() === REST_NTH.join() ? '첫째 주 빼고 매주 ' : s.nth && s.nth.length ? '매월 ' + s.nth.map(n => NTH[n]).join('·') + ' ' : d.length === 1 && !s.date ? '매주 ' : '') +
      (d.length === 7 ? '매일' : d.length === 1 ? DOWS[d[0]] : run ? DOW1[d[0]] + '~' + DOW1[d[d.length - 1]] : d.map(x => DOW1[x]).join('·'));
  }
  function restTag(s) {
    if (!s.rest) return '';
    const t = kst().date;
    if (s.restTo && s.restTo < t) return '';                                         // 방학이 끝남
    const span = s.restFrom || s.restTo ? ' ' + md(s.restFrom) + '~' + md(s.restTo) : '';
    return s.restFrom && s.restFrom > t ? '<span class="tag wait">방학 예정' + span + '</span>' : '<span class="tag off">방학 중' + span + '</span>';
  }
  const restOver = s => !!(s.rest && s.restTo && s.restTo < kst().date);
  function renderSvcAdmin() {
    const box = $('svcAdmin'); if (!box) return;
    const li = s => '<div class="app-li"><div class="nm">' + esc(s.name) + (s.date ? '' : restTag(s) + (s.quiet ? '<span class="tag">첫 화면 안내 안 함</span>' : '')) + '</div>' +
      '<div class="muted">' + esc(svcWhen(s) + (s.place ? ' · ' + s.place : '')) + '</div>' +
      (svcLive ? '<div class="app-ops"><button type="button" class="btn" data-svc-op="edit" data-id="' + esc(s.id) + '">고치기</button>' +
        (s.date ? '<button type="button" class="btn danger-soft" data-svc-op="del" data-id="' + esc(s.id) + '">지우기</button>'
          : '<button type="button" class="btn" data-svc-op="rest" data-id="' + esc(s.id) + '">' + (s.rest && !restOver(s) ? '다시 시작' : '방학 시작') + '</button>') + '</div>' : '') + '</div>';
    const l = rawServices(), J = CFG.JOINT, t = kst().date, sp = l.filter(s => s.date && (s.dateTo || s.date) >= t).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const wk = l.filter(s => !s.date).sort((a, b) => (Math.min(...a.dow) - Math.min(...b.dow)) || hm(a.start) - hm(b.start));
    box.innerHTML = '<div class="card"><h2>예배 시간</h2>' +
      (svcLive ? '<p class="muted small">여기서 바꾸면 성도님들 앱의 「다음 예배」와 출석 기록에 함께 적용돼요.</p><button type="button" class="btn primary big" data-svc-op="special">＋ 특별 예배 넣기</button>'
        : '<p class="muted small">출석 시트의 Apps Script를 새 판으로 배포하면 여기서 예배를 넣고 뺄 수 있어요. (GUIDE.md 1번)</p>') +
      (svcLive || sp.length ? '<div class="sub-h">특별 예배</div>' + (sp.map(li).join('') || '<p class="muted">넣어 둔 특별 예배가 없어요. 성탄절 · 송구영신 예배를 미리 넣어 두면 그날 안내돼요.</p>') : '') +
      '<div class="sub-h">정기 예배</div>' + (svcLive && J && jointTodo(l, J).length
        ? '<div class="app-li"><div class="nm">' + (l.some(s => J.split.includes(s.id) && everyWeek(s)) ? '매달 첫 주일은 ' + esc(J.name) : '절기 ' + esc(J.name)) + '</div>' + jointDays(l, J).map(s => '<div class="muted">' + esc(J.dates[s.date] + ' ' + koDate(s.date)) + '</div>').join('') +
          '<div class="muted">첫 화면에는 저절로 나와요. 아래 단추를 한 번 누르면 출석 기록도 1부·2부 대신 ' + esc(J.name) + '로 남아요.</div><div class="app-ops"><button type="button" class="btn primary" data-svc-op="joint">출석 기록도 맞추기</button></div></div>' : '') + wk.map(li).join('') +
      (svcLive ? '<button type="button" class="btn svc-add" data-svc-op="weekly">＋ 정기 예배 넣기</button>' : '') + '</div>';
  }
  async function svcPost(payload) {
    const d = await gasPost(Object.assign({ pin: pinNow() }, payload));
    if (!d.ok) throw new Error(d.error || '실패');
    if (Array.isArray(d.services)) setServices(d.services);
    renderBanAdmin(); renderSvcAdmin(); tickHome();
  }
  const svcWhy = e => isNetErr(e) ? '서버가 느려요. 잠시 뒤 다시 눌러 주세요.' : e.message;
  let svForm = null, svAuto = true;                   // svAuto: 출석 받는 시간을 시작 시각에 맞춰 저절로 채움
  const pad = m => { m = (m + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  function svErr(m) { const e = $('svErr'); e.hidden = !m; e.textContent = m || ''; }
  function svFill() { const v = $('svStart').value; if (svAuto && HM.test(v)) { $('svFrom').value = pad(hm(v) - 60); $('svTo').value = pad(hm(v) + 120); } }
  const svPicked = id => [...document.querySelectorAll('#' + id + ' input:checked')].map(c => +c.value);
  function svDays() {                                 // 특별 예배는 여러 날일 때만 요일을 물어봄
    const many = $('svDateTo').value > $('svDate').value && !!$('svDate').value;
    $('svDowBox').hidden = svForm.special && !many;
    $('svDowHead').textContent = svForm.special ? '요일 (안 고르면 날마다)' : '요일';
    $('svDateTo').min = $('svDate').value;
  }
  function openSvc(s, special) {
    svForm = s ? { id: s.id, special: !!s.date } : { id: '', special };
    svAuto = !s;
    $('svHead').textContent = s ? '예배 고치기' : special ? '특별 예배 넣기' : '정기 예배 넣기';
    $('svDateBox').hidden = !svForm.special; $('svNthBox').hidden = $('svRestBox').hidden = svForm.special;
    $('svName').value = s ? s.name : ''; $('svName').placeholder = special ? '예: 송구영신예배' : '예: 화요중보기도회';
    $('svDate').value = s && s.date ? s.date : ''; $('svDate').min = s ? '' : kst().date;
    $('svDateTo').value = s && s.dateTo ? s.dateTo : ''; $('svDateTo').min = $('svDate').value;
    document.querySelectorAll('#svNth input').forEach(c => { c.checked = !!(s && s.nth && s.nth.includes(+c.value)); });
    document.querySelectorAll('#svDow input').forEach(c => { c.checked = !!(s && s.dow && s.dow.includes(+c.value)); });
    svDays();
    $('svStart').value = s ? s.start : ''; $('svPlace').value = s ? s.place || '' : '은혜홀';
    $('svFrom').value = s ? s.from : ''; $('svTo').value = s ? s.to.replace('24:', '00:') : '';
    const rest = !!(s && s.rest && !restOver(s));
    $('svShow').checked = !(s && s.quiet); $('svRest').checked = rest; $('svRestDates').hidden = !rest;
    $('svRestFrom').value = rest ? s.restFrom || '' : ''; $('svRestTo').value = rest ? s.restTo || '' : '';
    $('svDel').hidden = !s; svErr(''); $('svSave').disabled = false; $('svcModal').hidden = false;
    if (!s) $('svName').focus();
  }
  async function saveSvc() {
    const v = id => $(id).value.trim(), rest = !svForm.special && $('svRest').checked;
    const s = { id: svForm.id, name: v('svName'), start: v('svStart'), from: v('svFrom'), to: v('svTo') === '00:00' ? '24:00' : v('svTo'), place: v('svPlace') };
    if (!s.name) return svErr('예배 이름을 적어 주세요');
    if (svForm.special) { s.date = v('svDate'); if (!s.date) return svErr('날짜를 골라 주세요');
      const e = v('svDateTo');
      if (e && e < s.date) return svErr('마지막 날이 첫날보다 빨라요');
      if (e > s.date) { s.dateTo = e; s.dow = svPicked('svDow'); } }
    else { s.dow = svPicked('svDow'); if (!s.dow.length) return svErr('요일을 골라 주세요'); s.nth = svPicked('svNth'); s.quiet = !$('svShow').checked; }
    if (!s.start) return svErr('시작 시각을 골라 주세요');
    if (!s.from || !s.to) return svErr('출석 받는 시간을 골라 주세요');
    if (rest) {
      s.rest = true; s.restFrom = v('svRestFrom'); s.restTo = v('svRestTo');
      if (s.restFrom && s.restTo && s.restTo < s.restFrom) return svErr('쉬는 마지막 날이 첫날보다 빨라요');
    }
    svErr(''); $('svSave').disabled = true;
    try { await svcPost({ action: 'service_save', service: s }); $('svcModal').hidden = true; toast('저장했어요'); }
    catch (e) { svErr('저장하지 못했어요. ' + svcWhy(e)); $('svSave').disabled = false; }
  }
  async function delSvc(id, btn) {
    const s = rawServices().find(x => x.id === id); if (!s) return;
    if (!confirm('"' + s.name + '"을(를) 지울까요? 이미 기록된 출석은 그대로 남아요.' + (s.date ? '' : '\n잠시 쉬는 것이라면 지우지 말고 「방학 시작」을 눌러 주세요.'))) return;
    btn.disabled = true;
    try { await svcPost({ action: 'service_delete', id }); $('svcModal').hidden = true; toast('지웠어요'); }
    catch (e) { toast('지우지 못했어요. ' + svcWhy(e)); btn.disabled = false; }
  }
  // 시트 시간표를 첫 주일·절기 연합예배에 맞춤: 연합예배를 넣고 1부·2부는 둘째 주부터로, 절기는 그날 특별 예배로. 도중에 끊겨도 다시 누르면 남은 것만 이어서 함
  function jointTodo(l, J) {
    const j = jointRow(l, J), wk = l.filter(s => J.split.includes(s.id) && everyWeek(s)); if (!j) return [];
    return (wk.length && !hasJoint(l, J) ? [j] : []).concat(wk.map(s => Object.assign({}, s, { nth: REST_NTH })), jointDays(l, J));
  }
  async function jointSave(btn) {
    const J = CFG.JOINT, todo = jointTodo(rawServices(), J);
    btn.disabled = true; btn.textContent = '맞추는 중…';
    try { for (const s of todo) await svcPost({ action: 'service_save', service: s }); toast('출석 기록도 ' + J.name + '로 남아요'); }
    catch (e) { toast('다 맞추지 못했어요. ' + svcWhy(e)); renderSvcAdmin(); }
  }
  async function svcOp(btn) {
    const op = btn.dataset.svcOp, id = btn.dataset.id;
    if (op === 'joint') return jointSave(btn);
    if (op === 'special' || op === 'weekly') return openSvc(null, op === 'special');
    if (op === 'del') return delSvc(id, btn);
    const s = rawServices().find(x => x.id === id); if (!s) return;
    if (op === 'edit') return openSvc(s);
    const on = !(s.rest && !restOver(s));                                             // 방학 시작 / 다시 시작
    btn.disabled = true;
    try { await svcPost({ action: 'service_save', service: Object.assign({}, s, { rest: on, restFrom: '', restTo: '' }) }); toast(on ? s.name + ' 방학이에요. 날짜는 「고치기」에서 정할 수 있어요' : s.name + ' 다시 시작해요'); }
    catch (e) { toast('바꾸지 못했어요. ' + svcWhy(e)); btn.disabled = false; }
  }

  /* ---------- 목회자 전용: 첫 화면 배너 (다음 예배 · 특별 예배 · 행사 고르기) ---------- */
  const evWhen = e => koDate(e.date) + (e.dateTo ? ' ~ ' + koDate(e.dateTo) : ' ' + DOWS[new Date(e.date + 'T00:00:00Z').getUTCDay()]) + (e.start ? ' ' + clock(e.start) : '') + (e.place ? ' · ' + e.place : '');
  const evLeft = l => { const t = kst().date; return l.filter(e => (e.dateTo || e.date) >= t); };                   // 지난 행사는 뺌
  function renderBanAdmin() {
    const box = $('banAdmin'); if (!box) return;
    const cur = bannerNow(), on = cur ? cur.id : '';
    const li = (id, name, sub, ev) => '<div class="pk"><button type="button" class="pick' + (on === id ? ' on' : '') + '" data-ban-op="pick" data-id="' + esc(id) + '" aria-pressed="' + (on === id) + '"' + (setLive ? '' : ' disabled') + '><span class="rb"></span><span class="tx"><b>' + esc(name) + '</b><span class="muted">' + esc(sub) + '</span></span></button>' +
      (ev && setLive ? '<button type="button" class="btn" data-ban-op="edit" data-id="' + esc(id) + '">고치기</button>' : '') + '</div>';
    const list = evLeft(rawServices().filter(s => s.date)).map(s => [s.date + s.start, li(s.id, s.name, svcWhen(s) + (s.place ? ' · ' + s.place : ''))])
      .concat(evLeft(BANNER.events).map(e => [e.date + (e.start || '00:00'), li(e.id, e.name, evWhen(e), true)])).sort((a, b) => a[0].localeCompare(b[0]));
    box.innerHTML = '<div class="card"><h2>첫 화면 배너</h2><p class="muted small">' +
      (setLive ? '첫 화면 큰 자리에 보일 것을 골라 주세요. 행사가 끝나면 저절로 「다음 예배」로 돌아와요.' : '출석 시트의 Apps Script를 새 판으로 배포하면 여기서 행사를 골라 올릴 수 있어요. (GUIDE.md 1번)') + '</p>' +
      li('', '다음 예배', '가장 가까운 예배를 저절로 안내해요 (기본)') + list.map(x => x[1]).join('') +
      (setLive ? '<button type="button" class="btn svc-add" data-ban-op="new">＋ 행사 직접 넣기</button>' +
        '<h3 class="cd-h" id="cdSetH">카운트다운</h3><p class="muted small">행사까지 남은 일 · 시간 · 분 · 초예요. 숨기면 모든 교인 화면에서 행사 이름과 날짜만 보여요.</p><div class="seg cd-set" role="group" aria-labelledby="cdSetH">' +
        [[1, '보이기'], [0, '숨기기']].map(([v, t]) => '<button type="button" data-ban-op="cd" data-id="' + v + '" class="' + (BANNER.cd === !!v ? 'on' : '') + '" aria-pressed="' + (BANNER.cd === !!v) + '">' + t + '</button>').join('') + '</div>' : '') + '</div>';
  }
  async function banSave(pick, events, cd = BANNER.cd) {
    const d = await gasPost({ pin: pinNow(), action: 'setting_save', key: 'banner', value: { pick, cd, events: evLeft(events) } });
    if (!d.ok) throw new Error(d.error || '실패');
    setSettings(d.settings || {}); renderBanAdmin(); tickHome();
  }
  let evId = '';
  function evErr(m) { const e = $('evErr'); e.hidden = !m; e.textContent = m || ''; }
  function openEv(e) {
    evId = e ? e.id : '';
    $('evHead').textContent = e ? '행사 고치기' : '행사 넣기'; $('evSave').textContent = e ? '저장' : '저장하고 첫 화면에 올리기';
    ['Name', 'Date', 'DateTo', 'Start', 'Place'].forEach(k => { $('ev' + k).value = e ? e[k.charAt(0).toLowerCase() + k.slice(1)] || '' : ''; });
    $('evDate').min = e ? '' : kst().date; $('evDateTo').min = $('evDate').value;
    $('evDel').hidden = !e; $('evSave').disabled = $('evDel').disabled = false; evErr(''); $('evModal').hidden = false;
    if (!e) $('evName').focus();
  }
  async function saveEv() {
    const v = id => $(id).value.trim(), e = { id: evId || 'ev' + Date.now().toString(36), name: v('evName'), date: v('evDate'), dateTo: v('evDateTo'), start: v('evStart'), place: v('evPlace') };
    if (!e.name) return evErr('행사 이름을 적어 주세요');
    if (!e.date) return evErr('날짜를 골라 주세요');
    if (e.dateTo && e.dateTo < e.date) return evErr('마지막 날이 첫날보다 빨라요');
    if ((e.dateTo || e.date) < kst().date) return evErr('이미 지난 날짜예요');
    if (!evId && evLeft(BANNER.events).length >= 20) return evErr('행사는 20개까지 넣을 수 있어요. 안 쓰는 행사를 지워 주세요');
    evErr(''); $('evSave').disabled = true;
    try {
      await banSave(evId ? BANNER.pick : e.id, BANNER.events.filter(x => x.id !== e.id).concat([e]));
      $('evModal').hidden = true; toast(evId ? '저장했어요' : '첫 화면에 올렸어요');
    } catch (x) { evErr('저장하지 못했어요. ' + svcWhy(x)); $('evSave').disabled = false; }
  }
  async function delEv() {
    const e = BANNER.events.find(x => x.id === evId); if (!e || !confirm('"' + e.name + '"을(를) 지울까요?')) return;
    $('evDel').disabled = true;
    try { await banSave(BANNER.pick === evId ? '' : BANNER.pick, BANNER.events.filter(x => x.id !== evId)); $('evModal').hidden = true; toast('지웠어요'); }
    catch (x) { evErr('지우지 못했어요. ' + svcWhy(x)); $('evDel').disabled = false; }
  }
  async function banOp(btn) {
    const op = btn.dataset.banOp, id = btn.dataset.id || '';
    if (op === 'new') return openEv(null);
    if (op === 'edit') return openEv(BANNER.events.find(e => e.id === id));
    if (btn.classList.contains('on')) return;
    const all = document.querySelectorAll('#banAdmin button'); all.forEach(x => { x.disabled = true; });
    try {
      if (op === 'cd') { await banSave(BANNER.pick, BANNER.events, id === '1'); toast(id === '1' ? '카운트다운을 보여요' : '카운트다운을 숨겼어요'); }
      else { await banSave(id, BANNER.events); toast(id ? '첫 화면에 올렸어요' : '「다음 예배」로 돌아왔어요'); }
    }
    catch (e) { toast('바꾸지 못했어요. ' + svcWhy(e)); renderBanAdmin(); }
  }

  /* ---------- 목회자 전용: 앱 관리 (추가 · 고치기 · 숨기기 · 삭제) ---------- */
  const SEC_NAME = { worship: '예배 · 말씀', grow: '교육 · 동아리', season: '절기 · 전도', office: '교회 사무 · 신청', etc: '기타', staff: '사역자·목자', pastor: '목회자 전용' };
  let appForm = null;   // {id, builtin, place}
  const inBase = id => !!(BASE && (BASE.sections.some(s => s.items.some(a => a.id === id)) || BASE.staff.items.some(a => a.id === id)));
  function adminView(order) {
    const out = mergeApps(BASE, ADMIN_ROWS, true, order);
    const groups = out.sections.map(s => ({ key: s.id, items: s.items }))
      .concat([{ key: 'staff', items: out.staff.items.filter(a => a.role !== 'pastor') }, { key: 'pastor', items: out.staff.items.filter(a => a.role === 'pastor') }]);
    return groups;
  }
  function findAdminItem(id) {
    for (const g of adminView()) { const a = g.items.find(x => x.id === id); if (a) return { a, place: g.key }; }
    return null;
  }
  function rowOf(a, place, status) {
    return {
      id: a.id, section: SEC_NAME[place] && place !== 'staff' && place !== 'pastor' ? sheetSection(a.id, place) : '',
      target: place === 'staff' || place === 'pastor' ? place : 'all',
      icon: a.icon || '📱', title: a.title, desc: a.desc || '', url: a.url || '',
      open: a.open && a.open !== '2000-01-01' ? a.open : '', close: a.close || '', status
    };
  }
  async function appPost(payload) {
    const d = await gasPost(Object.assign({ pin: pinNow() }, payload));
    if (!d.ok) {
      const sec = payload.app && payload.app.section;
      if ((sec === 'etc' || sec === 'office') && /묶음/.test(d.error || '')) throw new Error('「' + SEC_NAME[sec] + '」에 넣으려면 출석 시트의 Apps Script를 새 판으로 배포해야 해요 (GUIDE.md 참고)');
      throw new Error(d.error || '실패');
    }
    return d;
  }
  async function loadAppAdmin() {
    const box = $('appAdmin'); if (!box) return;
    if (!CFG.GAS_URL) { box.innerHTML = '<div class="card"><h2>앱 관리</h2><p class="muted small">구글 시트(GAS_URL)가 연결되면 쓸 수 있어요.</p></div>'; return; }
    box.innerHTML = '<div class="card"><h2>앱 관리</h2><p class="muted small">불러오는 중…</p></div>';
    try {
      const d = await sheetGet({ action: 'apps_all', pin: pinNow() });
      if (!d.ok) throw new Error(d.error || '실패');
      if (!Array.isArray(d.items)) throw new Error('구글 시트 코드(Code.gs)를 새 버전으로 배포해 주세요');
      ADMIN_ROWS = d.items;
      renderAppAdmin();
    } catch (e) { box.innerHTML = '<div class="card"><h2>앱 관리</h2><p class="err">불러오지 못했어요. ' + esc(netMsg(e)) + '</p><button type="button" class="btn" data-app-op="reload">다시 불러오기</button></div>'; }
  }
  /* 순서 바꾸기: 화살표로 옮겨 보고 「저장」을 눌러야 교인 화면에 적용됨 */
  let ordDraft = null, ordMoved = '';                  // { 묶음: [앱 번호, …] } · 방금 옮긴 앱
  const orderOf = v => { const o = {}; v.forEach(g => { o[g.key] = g.items.map(a => a.id); }); return o; };
  function renderOrder(box) {
    const li = (a, g, i, n) => {
      const b = (op, t, off) => '<button type="button" class="ord-b ' + op + '" data-app-op="ord-' + op + '" data-g="' + esc(g) + '" data-id="' + esc(a.id) + '" aria-label="' + esc(a.title) + ' ' + t + '"' + (off ? ' disabled' : '') + '>' + svg('go') + '</button>';
      const tag = a._hidden ? '<span class="tag off">숨김</span>' : !isOpen(a) ? '<span class="tag wait">기간 아님</span>' : '';
      return '<li class="' + (tag ? 'off' : '') + (ordMoved === a.id ? ' moved' : '') + '">' + iconHtml(a) + '<span class="nm">' + esc(a.title) + tag + '</span>' + (n > 1 ? b('up', '위로', !i) + b('down', '아래로', i === n - 1) : '') + '</li>';
    };
    box.innerHTML = '<div class="card ord"><h2>앱 순서 바꾸기</h2><p class="muted small">화살표를 누르면 한 칸씩 움직여요. 다 고치고 <b>저장</b>을 누르면 모든 교인 화면이 이 순서로 바뀌어요.</p>' +
      adminView(ordDraft).filter(g => g.items.length).map(g => '<h3 class="sub-h">' + esc(SEC_NAME[g.key] || g.key) + '</h3><ul class="ord-l">' + g.items.map((a, i) => li(a, g.key, i, g.items.length)).join('') + '</ul>').join('') +
      '<button type="button" class="link" data-app-op="ord-reset">처음 순서로 되돌리기</button>' +
      '<div class="ord-save"><button type="button" class="btn" data-app-op="ord-cancel">취소</button><button type="button" class="btn primary" data-app-op="ord-save">저장</button></div></div>';
  }
  async function orderOp(op, btn) {
    const box = $('appAdmin'), top = () => box.scrollIntoView({ block: 'start' });
    if (op === 'ord-open') {
      if (!setLive) { btn.disabled = true; await refreshSheetApps(); }        // 저장된 순서를 먼저 받아 온 뒤에 고침
      if (!setLive) { btn.disabled = false; toast('인터넷 연결을 확인한 뒤 다시 해 주세요'); return; }
      ordDraft = orderOf(adminView()); ordMoved = ''; renderAppAdmin(); top();
    } else if (op === 'ord-cancel') { ordDraft = null; renderAppAdmin(); top(); }
    else if (op === 'ord-reset') { ordDraft = orderOf(adminView({})); ordMoved = ''; renderAppAdmin(); top(); toast('처음 순서로 놓았어요. 저장을 눌러야 바뀌어요'); }
    else if (op === 'ord-save') {
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      const first = orderOf(adminView({})), value = {};
      Object.keys(ordDraft).forEach(k => { if (JSON.stringify(ordDraft[k]) !== JSON.stringify(first[k])) value[k] = ordDraft[k]; });   // 바꾼 묶음만 저장
      try {
        const d = await gasPost({ pin: pinNow(), action: 'setting_save', key: 'apporder', value });
        if (!d.ok) throw new Error(d.error || '실패');
        setSettings(d.settings || {}); ordDraft = null; APPS = mergeApps(BASE, SHEET_ROWS);
        renderHome(); renderStaff(true); $('appAdmin').scrollIntoView({ block: 'start' }); toast('앱 순서를 바꿨어요');
      } catch (e) { toast('저장하지 못했어요. ' + svcWhy(e)); renderAppAdmin(); }
    } else {
      const id = btn.dataset.id, l = ordDraft[btn.dataset.g], i = l.indexOf(id), j = i + (op === 'ord-up' ? -1 : 1), y = btn.getBoundingClientRect().top;
      if (i < 0 || j < 0 || j >= l.length) return;
      l[i] = l[j]; l[j] = id; ordMoved = id; renderAppAdmin();
      const same = [...box.querySelectorAll('.ord-b')].filter(b => b.dataset.id === id), nb = same.find(b => b.dataset.appOp === op);
      window.scrollBy({ top: nb.getBoundingClientRect().top - y, behavior: 'instant' });       // 옮긴 앱의 화살표가 손가락 아래 그대로 있게
      (nb.disabled ? same.find(b => !b.disabled) : nb).focus({ preventScroll: true });
    }
  }
  function renderAppAdmin() {
    const box = $('appAdmin'); if (!box) return;
    if (ordDraft) { renderOrder(box); return; }
    const li = a => {
      const plain = !!(a.special || a.options);
      const showNow = a._hidden || ('open' in a && !a.open);
      const tags = (a._hidden ? '<span class="tag off">숨김</span>' : (!isOpen(a) ? '<span class="tag wait">기간 아님</span>' : '')) +
        (a._src === 'sheet' ? '<span class="tag">' + (a._new ? '내가 추가' : '고침') + '</span>' : '');
      const ic = iconHtml(a);
      const ops = plain ? '<div class="muted small" style="margin-top:6px">기본 기능이 들어 있는 앱이라 코드로 관리해요</div>' :
        '<div class="app-ops"><button type="button" class="btn" data-app-op="edit" data-id="' + esc(a.id) + '">고치기</button>' +
        '<button type="button" class="btn" data-app-op="toggle" data-id="' + esc(a.id) + '">' + (showNow ? '보이기' : '숨기기') + '</button>' +
        (a._src === 'sheet' ? '<button type="button" class="btn danger-soft" data-app-op="del" data-id="' + esc(a.id) + '">' + (a._new ? '삭제' : '원래대로') + '</button>' : '') + '</div>';
      return '<div class="app-li' + (a._hidden ? ' off' : '') + '"><div class="t">' + ic + '<div><div class="nm">' + esc(a.title) + tags + '</div><div class="muted small">' + esc(a.url ? a.url.replace(/^https:\/\//, '').slice(0, 44) : '주소 없음 (준비 중으로 보임)') + '</div></div></div>' + ops + '</div>';
    };
    box.innerHTML = '<div class="card"><h2>앱 관리</h2>' +
      '<p class="muted small" style="margin:-4px 0 10px">교인 홈에 보이는 앱을 여기서 바로 추가하고 고칠 수 있어요. 저장하면 성도님들 폰에도 곧 나타납니다.</p>' +
      '<button type="button" class="btn primary big" data-app-op="new" style="margin-top:0">＋ 새 앱 추가</button><button type="button" class="btn big" data-app-op="ord-open">순서 바꾸기</button>' +
      adminView().filter(g => g.items.length).map(g => '<div class="sub-h">' + esc(SEC_NAME[g.key] || g.key) + '</div>' + g.items.map(li).join('')).join('') + '</div>';
  }
  let afPic = '';
  function showPicPrev(fileImg) {
    const box = $('afPicPrev'), src = afPic || fileImg;
    box.innerHTML = src ? '<img src="' + esc(src) + '" alt="">' : esc($('afIcon').value.trim() || '📱');
    $('afPicDel').hidden = !afPic;
  }
  function picToIcon(file) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        URL.revokeObjectURL(url);
        const S = 128, c = document.createElement('canvas'); c.width = S; c.height = S;
        const g = c.getContext('2d'), side = Math.min(im.naturalWidth, im.naturalHeight);
        const sx = (im.naturalWidth - side) / 2, sy = (im.naturalHeight - side) / 2;
        g.imageSmoothingQuality = 'high';
        g.drawImage(im, sx, sy, side, side, 0, 0, S, S);
        let d = c.toDataURL('image/webp', 0.86);
        if (!/^data:image\/webp/.test(d) || d.length > 40000) d = c.toDataURL('image/png');
        if (d.length > 40000) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); d = c.toDataURL('image/jpeg', 0.85); }
        if (d.length > 40000) return no(new Error('그림이 너무 복잡해요. 다른 그림을 골라 주세요'));
        ok(d);
      };
      im.onerror = () => { URL.revokeObjectURL(url); no(new Error('그림 파일을 읽지 못했어요')); };
      im.src = url;
    });
  }
  function afErr(msg) { const e = $('afErr'); e.hidden = !msg; e.textContent = msg || ''; }
  function openAppForm(item, place) {
    appForm = item ? { id: item.id, builtin: inBase(item.id), place } : { id: '', builtin: false, place: 'grow' };
    $('afHead').textContent = item ? '앱 고치기' : '새 앱 추가';
    $('afTitle').value = item ? item.title : ''; $('afDesc').value = item ? (item.desc || '') : '';
    $('afUrl').value = item ? (item.url || '') : '';
    afPic = item && isPic(item.icon) ? item.icon : '';
    $('afIcon').value = item && !isPic(item.icon) ? (item.icon || '') : '';
    $('afPicFile').value = ''; showPicPrev(item && !afPic && item.img ? item.img : '');
    $('afSection').value = appForm.place; $('afSection').disabled = false;
    const op = item && item.open && item.open !== '2000-01-01' ? item.open : '', cl = item && item.close ? item.close : '';
    $('afPeriod').checked = !!(op || cl); $('afDates').hidden = !$('afPeriod').checked;
    $('afOpen').value = op; $('afCloseDate').value = cl;
    afErr(''); $('afSave').disabled = false; $('appModal').hidden = false; $('afTitle').focus();
  }
  async function saveAppForm() {
    const title = $('afTitle').value.trim(), url = $('afUrl').value.trim(), period = $('afPeriod').checked;
    const op = period ? $('afOpen').value : '', cl = period ? $('afCloseDate').value : '';
    if (!title) return afErr('앱 이름을 적어 주세요');
    if (url && !/^https:\/\/\S{4,}$/.test(url)) return afErr('주소는 https:// 로 시작해야 해요');
    if (period && !op && !cl) return afErr('기간을 정하려면 여는 날이나 닫는 날을 골라 주세요');
    if (op && cl && cl < op) return afErr('닫는 날이 여는 날보다 빨라요');
    const mv = moveOf(BASE, appForm.id);
    if (mv && $('afSection').value === mv.from) return afErr('이 앱은 apps.json 의 move 설정으로 「' + SEC_NAME[mv.to] + '」에 놓여 있어요. 그 설정을 빼야 옮길 수 있어요');
    const place = $('afSection').value, prev = appForm.id ? findAdminItem(appForm.id) : null;
    const row = {
      id: appForm.id, section: place === 'staff' || place === 'pastor' ? '' : sheetSection(appForm.id, place), target: place === 'staff' || place === 'pastor' ? place : 'all',
      icon: afPic || $('afIcon').value.trim() || '📱', title, desc: $('afDesc').value.trim(), url, open: op, close: cl,
      status: prev && prev.a._hidden ? '숨김' : '공개'
    };
    if (prev && (prev.place === 'staff' || prev.place === 'pastor') && row.target === 'all' && !confirm('"' + title + '" 앱이 성도님 모두에게 보이게 돼요. 계속할까요?')) return;
    afErr(''); $('afSave').disabled = true;
    try {
      await appPost({ action: 'app_save', app: row });
      $('appModal').hidden = true; toast('저장했어요');
      await refreshSheetApps(true);
    } catch (e) { afErr('저장하지 못했어요: ' + e.message); $('afSave').disabled = false; }
  }
  async function appOp(btn) {
    const op = btn.dataset.appOp, id = btn.dataset.id;
    if (op === 'reload') { loadAppAdmin(); return; }
    if (op === 'new') { openAppForm(null); return; }
    if (/^ord-/.test(op)) { orderOp(op, btn); return; }
    const it = findAdminItem(id); if (!it) return;
    if (op === 'edit') { openAppForm(it.a, it.place); return; }
    btn.disabled = true;
    try {
      if (op === 'toggle') {
        const showNow = it.a._hidden || ('open' in it.a && !it.a.open);
        await appPost({ action: 'app_save', app: rowOf(it.a, it.place, showNow ? '공개' : '숨김') });
        toast(showNow ? '홈에 보이게 했어요' : '홈에서 숨겼어요');
      } else if (op === 'del') {
        if (!confirm(it.a._new ? '"' + it.a.title + '" 앱을 목록에서 지울까요?' : '"' + it.a.title + '" 를 고치기 전 원래 모습으로 되돌릴까요?')) { btn.disabled = false; return; }
        await appPost({ action: 'app_delete', id });
        toast(it.a._new ? '지웠어요' : '원래대로 되돌렸어요');
      }
      await refreshSheetApps(true);
    } catch (e) { toast('처리하지 못했어요: ' + e.message); btn.disabled = false; }
  }

  /* ---------- 교적부에서 내 이름·사진 불러오기 ----------
     읽기 전용: memberCards 문서 "한 건"만 getDoc 합니다. (목록 읽기·쓰기·로그인 없음)
     입력한 이름·번호는 저장하지 않고, 찾은 이름·사진만 이 폰에 기억합니다. */
  const FB_V = '10.12.2';
  let _cardsDb = null, lkFails = 0, lkLockUntil = 0;
  const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/;
  async function cardsDb() {
    if (_cardsDb) return _cardsDb;
    const { initializeApp, getApps } = await import('https://www.gstatic.com/firebasejs/' + FB_V + '/firebase-app.js');
    const { getFirestore } = await import('https://www.gstatic.com/firebasejs/' + FB_V + '/firebase-firestore.js');
    let app = getApps().find(a => a.name === 'gyojeok-cards');
    if (!app) {
      app = initializeApp(CFG.FIREBASE_CARDS, 'gyojeok-cards');
      // 앱 확인(App Check): 카드를 찾을 때만 붙여 확인 횟수를 아낍니다. 지금은 표시만 붙이고 막지 않습니다.
      // 실제 주소(github.io)에서만 붙이며, 실패해도 카드 찾기는 그대로 됩니다.
      if (CFG.APP_CHECK_KEY && /\.github\.io$/.test(location.hostname)) {
        try {
          const ac = await import('https://www.gstatic.com/firebasejs/' + FB_V + '/firebase-app-check.js');
          ac.initializeAppCheck(app, { provider: new ac.ReCaptchaEnterpriseProvider(CFG.APP_CHECK_KEY), isTokenAutoRefreshEnabled: false });
        } catch (e) { console.warn('앱 확인(App Check)을 붙이지 못했습니다:', e); }
      }
    }
    _cardsDb = getFirestore(app);
    return _cardsDb;
  }
  // 문서 ID = SHA-256( NFC 정규화 → 공백 제거한 이름 + "|" + 번호 뒤 4자리 )
  async function memberCardId(nameInput, phoneInput) {
    const name = String(nameInput || '').normalize('NFC').replace(/\s+/g, '');
    const digits = String(phoneInput || '').replace(/\D/g, '');
    if (!name || digits.length < 4) return null;
    return sha(name + '|' + digits.slice(-4));
  }
  async function findMyCard(nameInput, phoneInput) {
    const id = await memberCardId(nameInput, phoneInput);
    if (!id) return { ok: false, reason: 'input' };
    try {
      const { doc, getDoc } = await import('https://www.gstatic.com/firebasejs/' + FB_V + '/firebase-firestore.js');
      const snap = await getDoc(doc(await cardsDb(), 'memberCards', id));
      if (!snap.exists()) return { ok: false, reason: 'notfound' };
      const d = snap.data() || {};
      const photo = typeof d.photo === 'string' && JPEG_URL.test(d.photo) ? d.photo : '';
      return { ok: true, id, name: String(d.name || '').slice(0, 50), photo, mokjang: typeof d.mokjang === 'string' ? d.mokjang.slice(0, 30) : '' };
    } catch (e) {
      return { ok: false, reason: /unavailable/.test(String(e && e.code)) || !navigator.onLine ? 'offline' : 'error' };
    }
  }
  const getRemote = () => store.get('jjc_remote', null);
  function renderLookup(msg, isErr) {
    const m = $('lkMsg'); m.hidden = !msg; m.textContent = msg || ''; m.className = 'lk-msg' + (isErr ? ' err' : '');
    const r = getRemote();
    $('lkResult').innerHTML = r
      ? '<div class="lk-found"><div class="lk-ph">' + (r.photo ? '<img src="' + r.photo + '" alt="">' : '<span>' + esc((r.name || '?').charAt(0)) + '</span>') + '</div>' +
        '<div><b>' + esc(r.name) + '</b><div class="muted small">교적부에서 찾았어요</div></div></div>' +
        (r.photo ? '<button type="button" id="lkUse" class="btn primary big">이 사진을 내 카드 사진으로 쓰기</button>' : '<p class="muted small">교적부에 등록된 사진이 없어요.</p>') +
        '<button type="button" id="lkClear" class="btn link">내 정보 다시 찾기 (지우기)</button>'
      : '';
  }
  function openLookup() { $('lkName').value = ''; $('lkPhone').value = ''; renderLookup(''); $('lookupModal').hidden = false; }
  async function submitLookup(e) {
    e.preventDefault();
    const wait = Math.ceil((lkLockUntil - Date.now()) / 1000);
    if (wait > 0) { renderLookup('잠시 뒤에 다시 해 주세요. (' + wait + '초)', true); return; }
    const name = $('lkName').value, phone = $('lkPhone').value;
    $('lkGo').disabled = true; renderLookup('찾는 중…');
    const r = await findMyCard(name, phone);
    $('lkGo').disabled = false; $('lkPhone').value = '';                      // 번호는 바로 지움
    if (r.ok) {
      lkFails = 0; store.set('jjc_remote', { name: r.name, photo: r.photo }); renderLookup('');
    } else if (r.reason === 'input') {
      renderLookup('이름과 번호 뒤 4자리를 입력해 주세요.', true);
    } else if (r.reason === 'offline') {
      renderLookup('인터넷 연결을 확인해 주세요.', true);
    } else {
      if (++lkFails >= 5) { lkFails = 0; lkLockUntil = Date.now() + 30000; }
      renderLookup(r.reason === 'notfound'
        ? '이름과 번호 뒤 4자리를 다시 확인해 주세요. 계속 안 되면 교회 사무실에 문의해 주세요.'
        : '불러오지 못했어요. 잠시 뒤 다시 해 주세요.', true);
    }
  }

  /* ---------- 처음 등록 = 교적 확인 (로그인) ----------
     성명 + 휴대폰 뒤 4자리를 교적부(memberCards)에서 확인합니다. 한 번 확인되면 다음부터는 바로 들어옵니다. */
  const verifyOn = () => !!(CFG.CARDS_LOOKUP && CFG.FIREBASE_CARDS);
  const MSG_NOTFOUND = '이름과 휴대폰 번호 뒤 4자리를 다시 확인해 주세요. 계속 안 되면 교회 사무실에 문의해 주세요.';
  const MSG_OFFLINE = '인터넷 연결을 확인한 뒤 다시 눌러 주세요.';
  const normTxt = s => String(s || '').trim().normalize('NFC');
  const normName = s => String(s || '').normalize('NFC').replace(/\s+/g, '');
  const last4 = s => String(s || '').replace(/\D/g, '').slice(-4);
  const mokjangIn = m => CFG.MOKJANGS.find(x => normTxt(x) === normTxt(m) && normTxt(m) !== '') || '';
  function failMsg(r) {
    if (r.reason === 'notfound') return MSG_NOTFOUND;
    if (r.reason === 'input') return '이름과 숫자 4자리를 확인해 주세요.';
    if (r.reason === 'wait') return '잠시 뒤에 다시 해 주세요. (' + r.wait + '초)';
    return MSG_OFFLINE;                       // offline / error
  }
  // 화면 쪽 가벼운 방지: 잇달아 5번 틀리면 30초 쉼
  async function guardedFind(n, p) {
    const wait = Math.ceil((lkLockUntil - Date.now()) / 1000);
    if (wait > 0) return { ok: false, reason: 'wait', wait };
    const r = await findMyCard(n, p);
    if (r.ok) lkFails = 0;
    else if (r.reason === 'notfound' || r.reason === 'error') { if (++lkFails >= 5) { lkFails = 0; lkLockUntil = Date.now() + 30000; } }
    return r;
  }
  let obMode = 'first', obCard = null, pinFails = 0, pinLockUntil = 0;
  function obMsg(t, err) { const m = $('obMsg'); m.hidden = !t; m.textContent = t || ''; m.className = 'lk-msg' + (err ? ' err' : ''); }
  function obShow(stage) {
    $('obForm').hidden = stage !== 1; $('obStep2').hidden = stage !== 2;
    $('obStaffPin').hidden = stage !== 'pin'; $('obStaffForm').hidden = stage !== 'staff';
    $('obStaffLink').hidden = stage !== 1 || obMode !== 'first';
    $('obBack').hidden = stage !== 'pin' && stage !== 'staff';
    $('obLead').hidden = stage !== 1;
    $('obHelp').hidden = stage !== 1 || !!pendingCheckin;             // QR을 찍고 온 분은 다른 화면으로 나가지 않게
  }
  function openOnboard(mode) {
    obMode = mode; obCard = null;
    $('main').hidden = true; $('onboard').hidden = false;
    $('obName').value = mode === 'reverify' && profile ? profile.name : '';
    $('obPhone').value = mode === 'reverify' && profile ? profile.phone4 : '';
    $('obLater').hidden = mode !== 'reverify';
    $('obPending').hidden = !(mode === 'first' && pendingCheckin);
    obMsg(''); obShow(1);
  }
  const dutyOf = p => p.duty || (p.mokjang === '교역자' ? '교역자' : '');
  function saveProfile(p) { if (p.duty === undefined && profile && profile.duty && normName(p.name) === normName(profile.name)) p.duty = profile.duty; profile = p; store.set('jjc_profile', profile); }
  function startMain() { showMain(); $('installSlot').appendChild($('installBar')); $('verifyBand').hidden = true; window.scrollTo(0, 0); }
  async function obVerify(e) {
    e.preventDefault();
    const name = $('obName').value.trim(), ph = $('obPhone').value.trim();
    if (!name || !/^\d{4}$/.test(ph)) { obMsg('이름과 숫자 4자리를 확인해 주세요.', true); return; }
    if (!verifyOn()) { obCard = { name, photo: '', mokjang: '', id: '', phone4: ph }; obStage2(); return; }   // 교적 확인을 꺼 둔 경우
    $('obGo').disabled = true; obMsg('확인하는 중…');
    const r = await guardedFind(name, ph);
    $('obGo').disabled = false;
    if (!r.ok) { obMsg(failMsg(r), true); return; }
    obCard = { id: r.id, name: r.name || name, photo: r.photo, mokjang: r.mokjang, phone4: last4(ph) };
    store.set('jjc_remote', { name: obCard.name, photo: obCard.photo });
    if (obMode === 'reverify') {
      applyVerified(obCard);
      $('onboard').hidden = true; $('main').hidden = false; toast('교적 확인이 끝났어요');
      return;
    }
    obStage2();
  }
  function obStage2() {
    const sel = $('obMokjang');
    sel.innerHTML = '<option value="">목장을 골라 주세요</option>' + CFG.MOKJANGS.map(m => '<option>' + esc(m) + '</option>').join('');
    const hit = mokjangIn(obCard.mokjang);                     // 교적의 목장이 앱 목록에 있으면 미리 골라 둠
    sel.value = hit;
    $('obPhoto').innerHTML = obCard.photo ? '<img src="' + obCard.photo + '" alt="">' : '<span>' + esc((obCard.name || '?').charAt(0)) + '</span>';
    $('obWelcome').textContent = obCard.name + ' 성도님, 반갑습니다';
    obMsg(hit ? '' : '소속 목장을 골라 주세요.');
    obShow(2);
  }
  function obFinish(e) {
    e.preventDefault();
    const mok = $('obMokjang').value;
    if (!mok) { obMsg('소속 목장을 골라 주세요.', true); return; }
    const p = { name: obCard.name, mokjang: mok, phone4: obCard.phone4 };
    if (obCard.id) { p.verified = obCard.id; p.verifiedAt = new Date().toISOString(); }
    saveProfile(p); startMain();
  }
  // 교적에 확인된 내용을 프로필에 반영 (이름은 교적 이름으로, 목장이 비어 있으면 채움)
  function applyVerified(card) {
    const p = Object.assign({}, profile, { name: card.name || profile.name, verified: card.id, verifiedAt: new Date().toISOString() });
    if (!p.mokjang) p.mokjang = mokjangIn(card.mokjang);
    saveProfile(p); renderHome(); renderMe(); renderCard();
    $('verifyBand').hidden = true; store.del('jjc_vcheck'); store.del('jjc_vband');
  }
  // 교역자 도움으로 등록 (기존 PIN)
  async function obStaffPin(e) {
    e.preventDefault();
    const wait = Math.ceil((pinLockUntil - Date.now()) / 1000);
    if (wait > 0) { obMsg('잠시 뒤에 다시 해 주세요. (' + wait + '초)', true); return; }
    const pin = $('obPin').value.trim();
    obMsg('확인하는 중…');
    const res = await askPin(pin);
    if (res.role) {
      pinFails = 0; $('obPin').value = '';
      $('osMokjang').innerHTML = '<option value="">소속을 골라 주세요</option>' + CFG.MOKJANGS.map(m => '<option>' + esc(m) + '</option>').join('');
      obMsg(''); obShow('staff'); return;
    }
    $('obPin').value = '';
    if (++pinFails >= 5) { pinFails = 0; pinLockUntil = Date.now() + 30000; }
    obMsg(res.err, true);
  }
  function obStaffRegister(e) {
    e.preventDefault();
    const name = $('osName').value.trim(), mok = $('osMokjang').value, ph = $('osPhone').value.trim();
    if (!name || !mok || !/^\d{4}$/.test(ph)) { obMsg('성명, 소속, 숫자 4자리를 확인해 주세요.', true); return; }
    saveProfile({ name, mokjang: mok, phone4: ph, verified: 'staff', verifiedAt: new Date().toISOString() });
    startMain();
  }
  // 이미 쓰고 있는 분(verified 없음): 평소처럼 들어가고, 뒤에서 조용히 한 번 확인
  async function silentVerify() {
    if (!verifyOn() || !profile) return;
    const v = profile.verified;
    if (v && v !== 'staff') return;
    const today = kst().date, last = store.get('jjc_vcheck', null);
    if (last && last.date === today && last.res === 'notfound') return;      // 오늘 이미 못 찾았으면 다시 부르지 않음
    const r = await findMyCard(profile.name, profile.phone4);
    if (r.ok) { applyVerified(r); return; }
    if (r.reason === 'notfound') {
      store.set('jjc_vcheck', { date: today, res: 'notfound' });
      if (!v && store.get('jjc_vband', '') !== today) { store.set('jjc_vband', today); $('verifyBand').hidden = false; }   // 띠는 하루 한 번
    }
    // offline / error / input 이면 아무것도 하지 않고 다음에 다시 시도
  }
  // 내 정보 저장: 이름이나 뒤 4자리를 바꾸면 다시 확인, 목장만 바꾸면 확인 없이
  async function saveMe(e) {
    e.preventDefault();
    const m = $('meMsg'); const say = (t, err) => { m.hidden = !t; m.textContent = t || ''; m.className = 'lk-msg' + (err ? ' err' : ''); };
    const name = $('meName').value.trim(), ph = $('mePhone').value.trim(), mok = $('meMokjang').value, duty = $('meDuty').value;
    if (!name || !/^\d{4}$/.test(ph)) { say('이름과 숫자 4자리를 확인해 주세요.', true); return; }
    const changed = normName(name) !== normName(profile.name) || ph !== profile.phone4;
    let next;
    if (changed && verifyOn()) {
      $('meGo').disabled = true; say('확인하는 중…');
      const r = await guardedFind(name, ph);
      $('meGo').disabled = false;
      if (!r.ok) { say(failMsg(r), true); return; }                 // 확인에 실패하면 저장하지 않음
      next = { name: r.name || name, mokjang: mok, duty, phone4: ph, verified: r.id, verifiedAt: new Date().toISOString() };
    } else {
      next = Object.assign({}, profile, { mokjang: mok, duty });
      if (changed) next.name = name, next.phone4 = ph;              // 교적 확인을 꺼 둔 경우
    }
    saveProfile(next); say(''); renderHome(); renderCard(); toast('저장했어요');
    showTab('home');
  }

  /* ---------- 내 정보 ---------- */
  function renderMe() {
    $('meName').value = profile.name;
    const ds = (CFG.DUTIES || []).concat(profile.duty && !(CFG.DUTIES || []).includes(profile.duty) ? [profile.duty] : []);
    $('meDuty').innerHTML = '<option value="">고르지 않음</option>' + ds.map(x => '<option' + (x === profile.duty ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
    fillMokjang($('meMokjang'), profile.mokjang); $('mePhone').value = profile.phone4;
    $('famList').innerHTML = family.length
      ? family.map((f, i) => '<li><span>' + esc(f.name) + (f.phone4 ? ' <span class="muted small">(' + esc(f.phone4) + ')</span>' : '') + '</span><button data-del="' + i + '" type="button">삭제</button></li>').join('')
      : '<li class="muted small">아직 없어요</li>';
    $('verLine').textContent = VERSION + (CFG.GAS_URL ? '' : ' · 연습 모드(시트 미연결)');
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    $('installHint').textContent = ios
      ? '사파리 아래 공유 버튼(□↑) → "홈 화면에 추가"를 눌러 주세요.'
      : '아래 버튼을 누르거나, 크롬 메뉴(⋮) → "홈 화면에 추가"를 눌러 주세요.';
  }

  /* ---------- 출석 보내기 ---------- */
  function me() { return { name: profile.name, mokjang: profile.mokjang, phone4: profile.phone4 }; }
  function buildPayload(people, loc) {
    return { action: 'checkin', name: profile.name, mokjang: profile.mokjang, phone4: profile.phone4, loc,
      companions: people.map(p => ({ name: p.name, mokjang: profile.mokjang, phone4: p.phone4 || '' })), scanTs: new Date().toISOString() };
  }
  // 연습 모드: 시트 없이 이 폰 안에서만 중복 검사
  function demoSend(payload) {
    const log = store.get('jjc_demo', []), now = Date.now(), t = kst(), svc = serviceOf();
    const res = [{ name: payload.name, phone4: payload.phone4, self: true }].concat(payload.companions.map(c => ({ name: c.name, phone4: c.phone4 })))
      .map(p => {
        const dup = log.some(l => l.k === p.name + '|' + p.phone4 && l.d === t.date && l.s === svc && now - l.t < 5 * 60000);
        if (!dup) log.push({ k: p.name + '|' + p.phone4, d: t.date, s: svc, t: now });
        return { name: p.name, status: dup ? 'duplicate' : 'saved' };
      });
    store.set('jjc_demo', log.slice(-100));
    return { ok: true, date: t.date, service: svc, results: res, demo: true };
  }
  async function send(payload) {
    if (!CFG.GAS_URL) return demoSend(payload);
    const d = await gasPost(payload, 15000);
    if (!d.ok) throw new Error(d.error || '서버 오류');
    return d;
  }
  async function doCheckin(people, loc) {
    const payload = buildPayload(people, loc);
    toast('출석을 보내는 중이에요…');
    try {
      const d = await send(payload);
      afterSaved(d);
    } catch (e) {
      if (isNetErr(e) || !navigator.onLine) {      // 인터넷이 끊겼거나 서버가 느림 → 보관했다가 자동 재전송
        queue.push(payload); store.set('jjc_queue', queue); renderHome();
        toast(navigator.onLine ? '서버가 느려서 출석을 보관했어요. 자동으로 다시 보냅니다.' : '인터넷이 안 돼서 보관했어요. 연결되면 자동 전송됩니다.');
        setTimeout(flushQueue, 60000);
        showDone({ date: kst().date, service: serviceOf(), results: [{ name: profile.name, status: 'queued' }].concat(people.map(p => ({ name: p.name, status: 'queued' }))) });
      } else { toast('출석 실패: ' + e.message); }
    }
  }
  function afterSaved(d) {
    const mine = d.results[0];
    if (mine && (mine.status === 'saved' || mine.status === 'duplicate')) {
      last = { date: d.date, service: d.service }; store.set('jjc_last', last);
    }
    renderHome(); showDone(d);
  }
  let flushing = false;
  async function flushQueue() {
    if (flushing || !queue.length || !CFG.GAS_URL || !navigator.onLine) return;
    flushing = true;
    const rest = [];
    for (const p of queue) { try { await send(p); } catch (e) { rest.push(p); } }
    flushing = false;
    const sent = queue.length - rest.length;
    queue = rest; store.set('jjc_queue', queue);
    if (sent && profile) { renderHome(); toast('보관했던 출석 ' + sent + '건을 전송했어요'); }
    if (rest.length) setTimeout(flushQueue, 60000);                   // 아직 남았으면 1분 뒤 다시
  }
  window.addEventListener('online', flushQueue);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flushQueue(); });

  function showDone(d) {
    stopScanner(); $('scanModal').hidden = true; $('confirmModal').hidden = true;
    const allDup = d.results.every(r => r.status === 'duplicate');
    const queued = d.results[0] && d.results[0].status === 'queued';
    $('doneTitle').textContent = queued ? '출석 보관 완료' : allDup ? '이미 출석했어요' : '출석 완료!';
    $('doneSub').textContent = d.date + ' · ' + d.service + (d.demo ? ' (연습 모드: 시트에 저장되지 않음)' : '');
    $('doneList').innerHTML = d.results.map(r => '<li class="' + (r.status === 'duplicate' ? 'dup' : '') + '">' + esc(r.name) +
      (r.status === 'duplicate' ? ' — 이미 출석됨' : r.status === 'queued' ? ' — 전송 대기' : ' ✓') + '</li>').join('');
    $('doneModal').hidden = false;
    if (!allDup) toast(queued ? '출석을 보관했어요' : '출석이 기록되었습니다 🙏');
  }

  /* ---------- QR 스캔 ---------- */
  let scanner = null, scanning = false, tmp = [];
  function companionChecks(container, withTmp) {
    const list = family.concat(withTmp ? tmp : []);
    container.innerHTML = list.map((f, i) => '<label class="ck"><input type="checkbox" data-i="' + i + '"> ' + esc(f.name) + (f.phone4 ? ' <span class="muted small">(' + esc(f.phone4) + ')</span>' : '') + '</label>').join('');
    return list;
  }
  function chosen(container, list) {
    return Array.from(container.querySelectorAll('input:checked')).map(c => list[+c.dataset.i]);
  }
  let scanList = [];
  let qrLib = null;
  const loadQr = () => window.Html5Qrcode ? Promise.resolve() : (qrLib = qrLib || new Promise((ok, no) => {
    const el = document.createElement('script');
    el.src = 'vendor/html5-qrcode.min.js'; el.onload = ok; el.onerror = () => { el.remove(); qrLib = null; no(new Error('load')); };
    document.head.appendChild(el);
  }));
  let scanRun = 0;
  async function openScanner() {
    if (!$('scanModal').hidden) return;
    const my = ++scanRun;
    $('scanModal').hidden = false; tmp = [];
    scanList = companionChecks($('compList'), true);
    $('companions').hidden = !scanList.length;
    $('scanMsg').textContent = '카메라를 여는 중이에요…';
    try { await loadQr(); } catch (e) { if (my === scanRun) $('scanMsg').textContent = '인터넷 연결을 확인한 뒤 다시 열어 주세요.'; return; }
    if (my !== scanRun) return;                                  // 불러오는 사이에 닫았으면 카메라를 켜지 않음
    const sc = scanner = new Html5Qrcode('reader');
    const box = (w, h) => { const n = Math.max(120, Math.floor(Math.min(w, h) * .72)); return { width: n, height: n }; };
    sc.start({ facingMode: 'environment' }, { fps: 10, qrbox: box }, onScan, () => {})
      .then(() => {
        if (my !== scanRun) { sc.stop().then(() => sc.clear()).catch(() => {}); return; }   // 켜지는 사이에 닫았으면 바로 끔
        scanning = true; $('scanMsg').textContent = '예배실에 붙은 QR을 네모 안에 맞춰 주세요';
      })
      .catch(() => {
        if (my !== scanRun) return;
        $('scanMsg').innerHTML = '카메라를 열 수 없어요. 폰 설정에서 카메라 허용을 확인하거나,<br>폰 기본 카메라로 예배실 QR을 찍어 주세요.';
      });
  }
  function stopScanner() {
    scanRun++;
    if (scanner && scanning) { scanning = false; scanner.stop().then(() => scanner.clear()).catch(() => {}); }
    scanner = null;
  }
  let scanBusy = false;
  function parseQr(text) {
    let loc = null;
    try { const u = new URL(text); if (u.searchParams.get('action') === 'checkin') loc = u.searchParams.get('loc'); }
    catch (e) { const m = /action=checkin&loc=([\w-]+)/.exec(text); if (m) loc = m[1]; }
    return loc && CFG.LOCATIONS[loc] ? loc : null;
  }
  function onScan(text) {
    if (scanBusy) return;
    const loc = parseQr(text);
    if (!loc) { $('scanMsg').textContent = '교회 출석 QR이 아니에요. 예배실 QR을 다시 비춰 주세요.'; return; }
    scanBusy = true;
    if (navigator.vibrate) navigator.vibrate(80);
    const people = chosen($('compList'), scanList);
    doCheckin(people, loc).finally(() => { scanBusy = false; });
  }

  // 폰 기본 카메라로 QR을 찍어 주소로 들어온 경우
  function startUrlCheckin(loc) {
    if (!CFG.LOCATIONS[loc]) loc = 'main_hall';
    if (!family.length) { doCheckin([], loc); return; }       // 동반자 없으면 바로 출석
    $('confirmModal').hidden = false;
    const list = companionChecks($('cfList'), false);
    $('cfGo').onclick = () => { const p = chosen($('cfList'), list); $('confirmModal').hidden = true; doCheckin(p, loc); };
  }

  /* ---------- 홈 화면 설치 안내 ---------- */
  const UA = navigator.userAgent;
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(UA);
  const isKakao = /KAKAOTALK/i.test(UA);
  const isSamsung = /SamsungBrowser/i.test(UA);
  function installSteps() {
    const here = location.origin + location.pathname;
    if (isKakao && !isIOS) return '<p>카카오톡 안에서는 설치가 안 돼요. 아래 버튼으로 크롬에서 연 다음 설치해 주세요.</p>' +
      '<a class="btn primary big" href="intent://' + here.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end">크롬으로 열기</a>';
    if (isKakao) return '<ol><li>화면 아래(또는 위)의 <b>공유 · 더보기</b> 버튼을 누릅니다.</li><li><b>Safari로 열기</b>를 누릅니다.</li><li>사파리에서 아래 <b>공유(□↑)</b> → <b>홈 화면에 추가</b>를 누릅니다.</li></ol>';
    if (isIOS) return '<ol><li>사파리 아래쪽 <b>공유(□↑)</b> 버튼을 누릅니다. 안 보이면 <b>점 세 개(⋯)</b>를 누른 뒤 <b>공유</b>를 누릅니다.</li><li>목록을 내려 <b>홈 화면에 추가</b>를 누릅니다.</li><li>오른쪽 위 <b>추가</b>를 누르면 끝!</li></ol><p class="muted small">크롬 등 다른 앱으로 열었다면 사파리로 다시 열어 주세요.</p>';
    if (isSamsung) return '<ol><li>아래쪽 <b>메뉴(≡)</b>를 누릅니다.</li><li><b>현재 페이지 추가</b> → <b>홈 화면</b>을 누릅니다.</li><li><b>추가</b>를 누르면 끝!</li></ol>';
    return '<ol><li>오른쪽 위 <b>메뉴(⋮)</b>를 누릅니다.</li><li><b>홈 화면에 추가</b> 또는 <b>앱 설치</b>를 누릅니다.</li><li><b>설치</b>를 누르면 끝!</li></ol>';
  }
  async function doInstall() {
    if (deferredInstall) {
      deferredInstall.prompt();
      const c = await deferredInstall.userChoice; deferredInstall = null;
      if (c && c.outcome === 'accepted') { $('installBar').hidden = true; $('btnInstall').hidden = true; }
      return;
    }
    $('imBody').innerHTML = installSteps() + '<a class="btn link" href="help.html#install">그림으로 보기</a>'; $('installModal').hidden = false;
  }
  // 「앱 사용법」 안내 띠: 한 번 열어 보거나 닫을 때까지만. 그동안 설치 띠는 쉽니다(띠가 두 줄 쌓이지 않게)
  const helpFirst = () => !!profile && !isKakao && !store.get('jjc_help_seen', 0);
  function helpSeen() { store.set('jjc_help_seen', 1); $('helpBar').hidden = true; }
  function showInstallBar() {
    $('helpBar').hidden = !helpFirst();
    fitText('.ib-tx b,.ib-tx i');
    if (isStandalone() || helpFirst()) return;
    const closed = store.get('jjc_install_closed', 0);
    if (closed && Date.now() - closed < 3 * 24 * 3600 * 1000) return;   // ✕ 누르면 3일 쉬기
    if (isKakao) $('installBar').querySelector('.ib-tx').innerHTML = '<b>카톡 밖에서 열기</b><i>그래야 설치돼요</i>';
    if (isKakao) $('ibGo').textContent = '열기';
    $(profile ? 'installSlot' : 'obInstall').appendChild($('installBar'));
    $('installBar').hidden = false; fitText('.ib-tx b,.ib-tx i');
  }
  window.addEventListener('appinstalled', () => { $('installBar').hidden = true; });

  /* ---------- 이벤트 ---------- */
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });

  function bindEvents() {
    $('obForm').addEventListener('submit', obVerify);
    $('obStep2').addEventListener('submit', obFinish);
    $('obLater').addEventListener('click', () => { $('onboard').hidden = true; $('main').hidden = false; });
    $('obStaffLink').addEventListener('click', () => { $('obPin').value = ''; obMsg(''); obShow('pin'); });
    $('obBack').addEventListener('click', () => { obMsg(''); obShow(1); });
    $('obStaffPin').addEventListener('submit', obStaffPin);
    $('obStaffForm').addEventListener('submit', obStaffRegister);
    $('vbGo').addEventListener('click', () => openOnboard('reverify'));
    $('vbX').addEventListener('click', () => { $('verifyBand').hidden = true; });
    $('meForm').addEventListener('submit', saveMe);
    $('famForm').addEventListener('submit', e => {
      e.preventDefault();
      family.push({ name: $('famName').value.trim(), phone4: $('famPhone').value.trim() });
      store.set('jjc_family', family); $('famName').value = ''; $('famPhone').value = ''; renderMe();
    });
    $('famList').addEventListener('click', e => {
      const i = e.target.dataset && e.target.dataset.del;
      if (i != null) { family.splice(+i, 1); store.set('jjc_family', family); renderMe(); }
    });
    $('tmpForm').addEventListener('submit', e => {
      e.preventDefault();
      const prev = chosen($('compList'), scanList).map(p => p.name + '|' + (p.phone4 || ''));
      tmp.push({ name: $('tmpName').value.trim(), phone4: $('tmpPhone').value.trim() });
      $('tmpName').value = ''; $('tmpPhone').value = '';
      scanList = companionChecks($('compList'), true); $('companions').hidden = false;
      $('compList').querySelectorAll('input').forEach((c, i) => { const p = scanList[i]; if (prev.includes(p.name + '|' + (p.phone4 || '')) || i === scanList.length - 1) c.checked = true; });
    });
    $('btnReset').addEventListener('click', async () => {
      if (!confirm('이 폰에 저장된 내 정보와 가족 목록을 지울까요? (구글 시트의 출석 기록은 그대로입니다)')) return;
      ['jjc_profile', 'jjc_family', 'jjc_last', 'jjc_queue', 'jjc_theme', 'jjc_color', 'jjc_tone', 'jjc_size', 'jjc_wide', 'jjc_mokja_key', 'jjc_mokpin', 'jjc_photo', 'jjc_photo_prev', 'jjc_remote', 'jjc_vcheck', 'jjc_vband', 'jjc_dev', 'jjc_dtok', 'jjc_phonebook', 'jjc_help_seen'].forEach(store.del);
      try { await Promise.race([phonebook().then(p => p.reset()), new Promise(r => setTimeout(r, 4000))]); } catch (e) {}   // 전화번호부 로그아웃
      location.replace(location.pathname);
    });
    $('appForm').addEventListener('submit', e => { e.preventDefault(); saveAppForm(); });
    $('afPicFile').addEventListener('change', async () => {
      const f = $('afPicFile').files && $('afPicFile').files[0]; if (!f) return;
      try { afPic = await picToIcon(f); afErr(''); showPicPrev(''); } catch (e) { afErr(e.message); }
      $('afPicFile').value = '';
    });
    $('afPicDel').addEventListener('click', () => { afPic = ''; showPicPrev(''); });
    $('afIcon').addEventListener('input', () => { if (!afPic) showPicPrev(''); });
    $('afClose').addEventListener('click', () => { $('appModal').hidden = true; });
    $('afPeriod').addEventListener('change', () => { $('afDates').hidden = !$('afPeriod').checked; });
    $('afTest').addEventListener('click', () => {
      const u = $('afUrl').value.trim();
      if (/^https:\/\/\S{4,}$/.test(u)) window.open(u, '_blank', 'noopener'); else afErr('먼저 https:// 로 시작하는 주소를 적어 주세요');
    });
    $('svcForm').addEventListener('submit', e => { e.preventDefault(); saveSvc(); });
    $('svcForm').addEventListener('input', () => { svErr(''); svDays(); });
    $('evForm').addEventListener('submit', e => { e.preventDefault(); saveEv(); });
    $('evForm').addEventListener('input', () => { evErr(''); $('evDateTo').min = $('evDate').value; });
    $('evClose').addEventListener('click', () => { $('evModal').hidden = true; });
    $('evDel').addEventListener('click', delEv);
    $('svClose').addEventListener('click', () => { $('svcModal').hidden = true; });
    $('svStart').addEventListener('input', svFill);
    ['svFrom', 'svTo'].forEach(id => $(id).addEventListener('input', () => { svAuto = false; }));
    $('svRest').addEventListener('change', () => { $('svRestDates').hidden = !$('svRest').checked; });
    $('svDel').addEventListener('click', () => delSvc(svForm.id, $('svDel')));
    $('btnInstall').addEventListener('click', doInstall);
    $('hbGo').addEventListener('click', () => { helpSeen(); openUrl('help.html'); });
    $('hbX').addEventListener('click', helpSeen);
    ['helpRow', 'meHelp'].forEach(id => $(id).addEventListener('click', helpSeen));
    $('ibGo').addEventListener('click', doInstall);
    $('ibClose').addEventListener('click', () => { $('installBar').hidden = true; store.set('jjc_install_closed', Date.now()); });
    $('imClose').addEventListener('click', () => { $('installModal').hidden = true; });
    if (isStandalone()) $('grpInstall').hidden = true; else $('btnInstall').hidden = false;   // 이미 설치해서 연 경우엔 안내를 감춤
    $('btnScan').addEventListener('click', openScanner);
    $('btnCard').addEventListener('click', openCard);
    $('btnCardOpen').addEventListener('click', openCard);
    if (CFG.CARDS_LOOKUP && CFG.FIREBASE_CARDS) $('btnLookup').hidden = false;
    $('btnLookup').addEventListener('click', openLookup);
    $('lkClose').addEventListener('click', () => { $('lookupModal').hidden = true; });
    $('lkForm').addEventListener('submit', submitLookup);
    $('lkResult').addEventListener('click', e => {
      if (e.target.closest('#lkUse')) {
        const r = getRemote();
        if (r && r.photo) {
          if (!confirm('카드 사진이 교적부 사진으로 바뀌고, 이미 받은 "교회 확인"이 사라져요.\n(교적부 사진은 작아서 카드에서는 흐릿해 보일 수 있어요)\n\n계속할까요?')) return;
          const cur = getPhoto(); if (cur) store.set('jjc_photo_prev', cur);      // 되돌릴 수 있게 예전 사진 보관
          store.set('jjc_photo', r.photo); renderCard(); toast('교적부 사진을 카드에 썼어요'); $('lookupModal').hidden = true;
        }
      } else if (e.target.closest('#lkClear')) { store.del('jjc_remote'); renderLookup(''); toast('지웠어요'); }
    });
    $('cardClose').addEventListener('click', closeCard);
    $('cardAction').addEventListener('click', e => { if (e.target.closest('#btnCardReq')) requestCardCheck(); });
    $('btnPhotoPick').addEventListener('click', () => $('photoInput').click());
    $('photoInput').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { store.set('jjc_photo', await readPhoto(f)); store.del('jjc_photo_prev'); renderCard(); toast('사진을 저장했어요'); }
      catch (x) { toast('사진을 읽지 못했어요. 다른 사진으로 해 주세요'); }
      if (!getPhoto()) toast('사진을 저장하지 못했어요 (저장 공간 부족)');
    });
    $('btnPhotoUndo').addEventListener('click', () => {
      const prev = store.get('jjc_photo_prev', '');
      if (!prev || !confirm('바꾸기 전 사진으로 되돌릴까요?')) return;
      store.set('jjc_photo', prev); store.del('jjc_photo_prev'); renderCard(); toast('이전 사진으로 되돌렸어요');
    });
    $('btnPhotoDel').addEventListener('click', () => {
      if (!confirm('내 사진을 지울까요?')) return;
      store.del('jjc_photo'); renderCard(); toast('사진을 지웠어요');
    });
    // 글자 크기 · 밝기 · 색
    $('btnTheme').addEventListener('click', openTheme);
    $('btnTheme2').addEventListener('click', openTheme);
    $('thClose').addEventListener('click', () => { $('themeModal').hidden = true; });
    $('themeModal').addEventListener('click', e => {
      const z = e.target.closest('[data-size-set]'), m = e.target.closest('[data-mode]'), c = e.target.closest('[data-color-set]'), v = e.target.closest('[data-wide]');
      if (z) applySize(z.dataset.sizeSet); else if (m) applyTheme(m.dataset.mode); else if (c) applyColor(c.dataset.colorSet); else if (v) applyWide(v.dataset.wide); else return;
      markTheme();
    });
    $('optClose').addEventListener('click', () => { $('optModal').hidden = true; });
    $('btnProfile').addEventListener('click', () => showTab('me'));
    $('scanClose').addEventListener('click', () => { stopScanner(); $('scanModal').hidden = true; });
    $('cfClose').addEventListener('click', () => { $('confirmModal').hidden = true; });
    $('doneClose').addEventListener('click', () => { $('doneModal').hidden = true; });
    $('goJubo').addEventListener('click', () => { const a = findApp('jubo'); a && a.url ? openUrl(a.url) : toast('주보 주소가 아직 없어요'); });
    $('goWord').addEventListener('click', () => { const a = findApp('word'); a && a.url ? openUrl(a.url) : toast('말씀 자료실 주소가 아직 없어요'); });

    $('tabScan').addEventListener('click', openScanner);   // 어느 화면에서든 바로 QR 출석
    document.querySelectorAll('.tabbar button[data-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('pinForm').addEventListener('submit', async e => {
      e.preventDefault();
      const pin = $('pinInput').value.trim(), btn = e.submitter || $('pinForm').querySelector('button');
      const err = $('pinErr');
      if (btn) btn.disabled = true;
      err.hidden = false; err.className = 'muted'; err.textContent = '확인하는 중…';
      const res = await askPin(pin);
      if (btn) btn.disabled = false;
      const r = res.role || '';
      err.className = 'err'; err.hidden = !!r; err.textContent = res.err || '';
      if (r) {
        try { sessionStorage.setItem('jjc_staff', r); sessionStorage.setItem('jjc_pin', pin); } catch (x) {}
        $('pinInput').value = ''; renderStaff(); refreshSheetApps();
        if (res.weak && r === 'pastor') toast('PIN이 6자리보다 짧아요. 출석 시트 메뉴 「교인앱 관리」에서 6자리 이상으로 바꿔 주세요');
      }
      else { $('pinInput').value = ''; }
    });
    $('sections').addEventListener('click', e => { const o = e.target.closest('[data-opts]'); if (o) openOptions(o.dataset.opts); });
    $('staffBody').addEventListener('click', e => {
      const o = e.target.closest('[data-opts]'); if (o) { openOptions(o.dataset.opts); return; }
      if (e.target.closest('#sumRefresh') || e.target.closest('[data-special="summary"]')) showSummary();
      if (e.target.closest('[data-special="phonebook"]')) { openPhonebook(); return; }
      if (e.target.closest('[data-special="mokcheck"]')) { openMokcheck(); return; }
      if (e.target.closest('[data-special="mokstat"]')) { openMokstat(); return; }
      const bop = e.target.closest('[data-ban-op]'); if (bop) { banOp(bop); return; }
      const sop = e.target.closest('[data-svc-op]'); if (sop) { svcOp(sop); return; }
      const aop = e.target.closest('[data-app-op]'); if (aop) { appOp(aop); return; }
      const cop = e.target.closest('[data-card-op]'); if (cop) { cardAdminOp(cop); return; }
      if (e.target.closest('#btnCardAdminRefresh')) { loadCardAdmin(); return; }
      if (e.target.closest('#btnLock')) { try { sessionStorage.removeItem('jjc_staff'); sessionStorage.removeItem('jjc_pin'); } catch (x) {} renderStaff(); refreshSheetApps(true); return; }
      const mk = e.target.closest('[data-mokja]');
      if (mk) { if (mk.dataset.mokja === 'set') mokjaRegister(); else mokjaOpen(); }
    });
  }

  /* ---------- 탭 · 창 · 폰의 뒤로 가기 ----------
     창이 열려 있으면 뒤로 가기는 창을 닫고, 다른 탭이면 홈으로 옵니다. (예전에는 앱이 통째로 닫혔음) */
  let tab = 'home';
  // 고른 메뉴 하나에만 색 상자를 입힘. QR 출석 창이 열려 있는 동안은 QR 출석에, 닫으면 있던 메뉴로 돌아옴
  function markTabs() {
    const scan = ['scanModal', 'confirmModal', 'doneModal'].some(id => !$(id).hidden);
    document.querySelectorAll('.tabbar button').forEach(x => { const on = scan ? x.id === 'tabScan' : x.dataset.tab === tab; x.classList.toggle('on', on); on ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current'); });
  }
  function showTab(k) {
    tab = k;
    markTabs();
    document.querySelectorAll('.tab').forEach(t => { t.hidden = t.id !== 'tab-' + k; });
    if (k === 'staff') renderStaff(); else fitText();
    hideAllPw(document); window.scrollTo(0, 0); onScroll(); pin(); layer();
  }
  const openModals = () => Array.from(document.querySelectorAll('.modal:not([hidden])'));
  function closeModal(m) { const x = m.querySelector('.x, .x-alt'); if (x) x.click(); else m.hidden = true; }
  let guard = !!(history.state && history.state.jjc), skipPop = false, layerT = 0;
  function layer() {
    document.body.classList.toggle('locked', openModals().length > 0); markTabs();
    clearTimeout(layerT); layerT = setTimeout(() => {
      const deep = openModals().length > 0 || tab !== 'home';
      if (deep && !guard) { guard = true; history.pushState({ jjc: 1 }, ''); }
      else if (!deep && guard) { guard = false; skipPop = true; history.back(); }
    }, 60);
  }
  window.addEventListener('popstate', () => {
    if (skipPop) { skipPop = false; return; }
    if (!guard) return;
    guard = false;
    const m = openModals().pop();
    if (m) closeModal(m); else if (tab !== 'home') showTab('home');
    layer();                                                        // 닫히지 않았으면(저장 전 확인 등) 다시 막아 둠
  });
  new MutationObserver(l => { if (l.some(x => x.target.classList && x.target.classList.contains('modal'))) layer(); })
    .observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });
  document.addEventListener('click', e => { if (e.target.classList.contains('modal') && !e.target.hasAttribute('data-keep') && !/^(phonebook|mokcheck|mokstat)Modal$/.test(e.target.id)) closeModal(e.target); });
  // 홈 맨 위에서는 머리띠를 투명하게, 내리면 색을 채움
  /* 올렸을 때 색 상자를 상단바 밑에 붙여 두기
     - 세로로 긴 PC 창(.pin): 상자 전체. 창이 낮아 내용 자리가 모자라면 붙이지 않음
     - 폰(.slide): 윗부분만. 화면이 작거나 글자가 커서 내용 자리가 모자라면 인사 글까지 올려 보내고(--cut), 그래도 모자라면 붙이지 않음. 화면 설정에서 「화면 넓게」를 고른 폰도 붙이지 않음 */
  let pinW = 0, pinH = 0;
  function pin() {
    const q = s => document.querySelector(s), r = document.documentElement, a = q('.hero-a'), pic = q('.hero .art').offsetHeight, ha = a.offsetHeight, box = ha + q('.hero-b').offsetHeight;
    if (innerWidth !== pinW || mouse.matches || Math.abs(innerHeight - pinH) > pinH * .25) { pinW = innerWidth; pinH = innerHeight; }      // 폰은 주소창이 접히고 펴질 때마다 바뀌지 않게 처음 높이로 정함
    const top = 3.5 * parseFloat(getComputedStyle(r).fontSize), on = tab === 'home' && box > 0 && isPhone() && getWide() === 'off';
    let slide = false, cut = 0;
    if (on) {
      const left = pinH - $('top').offsetHeight - ha - q('.tabbar').offsetHeight, up = Math.max(0, q('.next').getBoundingClientRect().top - a.getBoundingClientRect().top - top / 7);
      if (left >= pinH * .46) slide = true; else if (left + up >= pinH * .38) { slide = true; cut = up; }
    }
    if (box > 0) Object.entries({ pic, box, ha, cut }).forEach(([k, v]) => r.style.setProperty('--' + k, Math.round(v) + 'px'));
    r.classList.toggle('slide', slide);
    r.classList.toggle('pin', box > 0 && mouse.matches && $('top').offsetHeight + box + 72 <= innerHeight * .66);
  }
  addEventListener('resize', pin);
  if (window.ResizeObserver) { const ro = new ResizeObserver(pin); document.querySelectorAll('.hero .art,.hero-a,.hero-b').forEach(e => ro.observe(e)); }
  function onScroll() { const up = tab === 'home' && window.scrollY <= 8; $('top').classList.toggle('solid', !up); $('top').classList.toggle('on-art', up); }
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- 비밀번호 칸의 눈 단추: 누르면 쓴 글자가 보이고, 다시 누르면 가려집니다 ---------- */
  const EYE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg>';
  function setEye(btn, show) {
    btn.previousElementSibling.type = show ? 'text' : 'password';
    btn.classList.toggle('on', show);
    btn.setAttribute('aria-pressed', show);
    btn.setAttribute('aria-label', show ? '비밀번호 가리기' : '비밀번호 보기');
  }
  const hideAllPw = root => root.querySelectorAll('.pw-eye.on').forEach(b => setEye(b, false));
  function addEyes() {
    document.querySelectorAll('input[type=password]:not([data-eye])').forEach(inp => {
      const wrap = document.createElement('span'), btn = document.createElement('button');
      wrap.className = 'pw-wrap'; btn.type = 'button'; btn.className = 'pw-eye'; btn.innerHTML = EYE;
      const focused = document.activeElement === inp;
      inp.dataset.eye = '1'; inp.setAttribute('autocapitalize', 'off'); inp.spellcheck = false;
      inp.before(wrap); wrap.append(inp, btn);
      setEye(btn, false);
      btn.addEventListener('click', e => { e.preventDefault(); setEye(btn, inp.type === 'password'); });
      if (focused) inp.focus();
    });
  }
  addEyes();
  new MutationObserver(addEyes).observe(document.body, { childList: true, subtree: true });   // 나중에 생기는 비밀번호 칸에도
  document.addEventListener('submit', e => hideAllPw(e.target), true);
  document.addEventListener('click', e => { if (e.target.closest('.tabbar, .x')) hideAllPw(document); }, true);

  layer();
  init();
})();
