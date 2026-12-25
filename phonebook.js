/* 장유중앙교회 교인앱 — 교인 전화번호 찾기 (사역자·목자 탭에서만 엽니다)
 * - 교적앱이 만들어 둔 phonebook 보관함(이름·목장·직분·본인 휴대폰)만 읽습니다. 쓰기는 하지 않습니다.
 * - PIN 과 별도로 교적앱 계정이나 담임목사님이 등록해 준 '전화번호부만' 계정으로 로그인해야 하고, 볼 수 있는지는 서버 보안 규칙이 정합니다.
 * - 명단은 이 폰에 두고 다음부터는 바뀐 것만 받습니다. 열 때마다 서버에 권한을 다시 물어보고, 권한이 없어졌으면 폰의 명단도 지웁니다.
 */
(function () {
  'use strict';
  const CFG = window.JJC_CONFIG, V = '10.12.2', KEY = 'jjc_phonebook', FULL_EVERY = 7 * 864e5, MAX = 50;
  const EMU = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && (() => { try { return localStorage.getItem('__emu') === '1'; } catch (e) { return false; } })();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const digits = s => String(s || '').replace(/\D/g, '');
  let F = null, auth = null, db = null, box = null, people = [], run = 0;

  /* ---------- 이 폰에 둔 명단 ---------- */
  const readCache = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  const writeCache = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { /* 자리가 없으면 다음에 전체를 다시 받음 */ } };
  const wipe = () => { people = []; try { localStorage.removeItem(KEY); } catch (e) {} };

  /* ---------- 파이어베이스 (교인카드 찾기와 따로 씀) ---------- */
  async function load() {
    if (F) return;
    const base = 'https://www.gstatic.com/firebasejs/' + V + '/';
    const [a, u, f] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]);
    const app = a.getApps().find(x => x.name === 'phonebook') || a.initializeApp(CFG.FIREBASE_CARDS, 'phonebook');
    if (CFG.APP_CHECK_KEY && /\.github\.io$/.test(location.hostname)) {       // 표시만 붙이고, 실패해도 그대로 동작
      try {
        const ac = await import(base + 'firebase-app-check.js');
        ac.initializeAppCheck(app, { provider: new ac.ReCaptchaEnterpriseProvider(CFG.APP_CHECK_KEY), isTokenAutoRefreshEnabled: false });
      } catch (e) { console.warn('앱 확인(App Check)을 붙이지 못했습니다:', e); }
    }
    auth = u.getAuth(app); db = f.getFirestore(app);
    if (EMU) { u.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); f.connectFirestoreEmulator(db, '127.0.0.1', 8080); }
    F = Object.assign({}, a, u, f);
  }
  // 교적앱과 같은 방식: 아이디를 내부 주소로 바꿔 로그인
  const idEmail = (id, ver) => 'u' + Array.from(new TextEncoder().encode(String(id || '').normalize('NFC').replace(/\s+/g, '').toLowerCase() + (ver > 1 ? '~' + ver : '')))
    .map(b => b.toString(16).padStart(2, '0')).join('') + '@id.jangyujungang.github.io';
  const codeOf = e => String((e && e.code) || '');
  function message(e) {
    const c = codeOf(e);
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return '아이디 또는 비밀번호가 맞지 않습니다.';
    if (/too-many-requests/.test(c)) return '여러 번 틀려서 잠시 막혔습니다. 몇 분 뒤에 다시 해 주세요.';
    if (/unauthorized-domain/.test(c)) return '교인앱에서 구글 로그인을 쓰려면 설정이 하나 더 필요합니다. 담임목사님께 알려 주세요.';
    if (/popup-closed|cancelled-popup/.test(c)) return '로그인 창이 닫혔습니다. 다시 눌러 주세요.';
    if (/popup-blocked|operation-not-supported/.test(c)) return '브라우저가 로그인 창을 막았습니다. 팝업을 허용하거나 아이디로 로그인해 주세요.';
    if (/permission-denied/.test(c)) return '전화번호부를 볼 수 없는 계정입니다. 비밀번호를 새로 받으셨으면 새 비밀번호를 넣어 주시고, 그래도 안 되면 담임목사님께 말씀해 주세요.';
    if (/unavailable|network/.test(c) || !navigator.onLine || e instanceof TypeError) return '인터넷 연결을 확인한 뒤 다시 해 주세요.';
    return '불러오지 못했어요. 잠시 뒤 다시 해 주세요.';
  }

  /* ---------- 명단 받기: 처음과 일주일에 한 번은 전체, 그 밖에는 바뀐 것만 ---------- */
  async function sync() {
    const uid = auth.currentUser.uid, col = F.collection(db, 'phonebook');
    let c = readCache();
    if (!c || c.uid !== uid || !c.last || !c.people || Date.now() - c.fullAt > FULL_EVERY) c = null;
    const q = c ? F.query(col, F.where('updatedAt', '>', new F.Timestamp(c.last[0], c.last[1]))) : col;
    const snap = await F.getDocsFromServer(q);                                 // 서버 확인이 꼭 되어야 보여 줌
    const map = c ? c.people : {};
    let last = c ? c.last : [0, 0];
    snap.forEach(d => {
      const x = d.data(), t = x.updatedAt;
      if (x.active === false) delete map[d.id];
      else map[d.id] = [String(x.name || ''), String(x.mokjang || ''), String(x.office || ''), String(x.phone || '')];
      if (t && (t.seconds > last[0] || (t.seconds === last[0] && t.nanoseconds > last[1]))) last = [t.seconds, t.nanoseconds];
    });
    writeCache({ uid, last, fullAt: c ? c.fullAt : Date.now(), people: map });
    people = Object.values(map).map(p => ({ name: p[0], mokjang: p[1], office: p[2], phone: p[3], cho: chosung(p[0].replace(/\s/g, '')) }))
      .filter(p => p.name).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  /* ---------- 찾기 (교적앱과 같은 방식) ---------- */
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function chosung(s) { return Array.from(String(s)).map(ch => { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch; }).join(''); }
  function find(text) {
    const q = String(text || '').normalize('NFC').replace(/\s/g, ''), d = digits(q);
    if (!q) return null;
    if (Array.from(q).every(ch => CHO.includes(ch))) return people.filter(p => p.cho.includes(q));
    if (/^[\d-]+$/.test(q)) return d.length >= 3 ? people.filter(p => digits(p.phone).includes(d)) : null;
    return people.filter(p => p.name.replace(/\s/g, '').includes(q));
  }
  const fmt = s => { const d = digits(s); return d.length === 11 ? d.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3') : d.length === 10 ? d.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') : String(s || ''); };

  /* ---------- 화면 ---------- */
  const $ = s => box.querySelector(s);
  function build() {
    box = document.createElement('div');
    box.id = 'phonebookModal'; box.className = 'modal'; box.hidden = true;
    box.innerHTML = '<div class="sheet pb-sheet" role="dialog" aria-label="교인 전화번호 찾기"><div class="sheet-head"><strong>교인 전화번호 찾기</strong><button class="x" type="button" data-pb="close" aria-label="닫기">✕</button></div><div class="pb-body"></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      if (e.target === box) return close();
      const b = e.target.closest('[data-pb]'); if (!b) return;
      ({ close, google: loginGoogle, retry: start, out: lock })[b.dataset.pb]();
    });
    box.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'pbLogin') loginId(); else if (document.activeElement) document.activeElement.blur(); });
    box.addEventListener('input', e => { if (e.target.id === 'pbQ') results(); });
  }
  const body = h => { $('.pb-body').innerHTML = h; };
  const say = t => { const m = $('#pbMsg'); if (m) { m.textContent = t || ''; m.hidden = !t; } };
  function showLogin(err) {
    body('<p class="muted small pb-lead">담임목사님께 받은 아이디로 한 번만 로그인하면, 다음부터는 바로 열립니다. 교적앱을 쓰시는 분은 그 계정으로 들어오세요.</p>' +
      '<form id="pbLogin"><label>아이디<input id="pbId" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="30" required></label>' +
      '<label>비밀번호<input id="pbPw" type="password" autocomplete="current-password" required></label>' +
      '<p id="pbMsg" class="err" role="alert" hidden></p>' +
      '<button class="btn primary big" type="submit">로그인</button><button class="btn big" type="button" data-pb="google">구글 계정으로 로그인</button></form>');
    say(err);
  }
  function showSearch() {
    body('<form><input id="pbQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="이름 · 초성(ㄱㅇㅎ) · 번호" aria-label="교인 찾기"></form><div id="pbList" class="pb-list" aria-live="polite"></div>' +
      '<div class="pb-foot"><span class="muted small">교인 연락 외에는 쓰지 말아 주세요</span><button class="btn" type="button" data-pb="out">잠그기</button></div>');
    results(); $('#pbQ').focus();
  }
  function results() {
    const r = find($('#pbQ').value), l = $('#pbList');
    if (!r) { l.innerHTML = '<p class="muted center pb-empty">이름, 초성, 번호 3자리 이상으로 찾아 주세요</p>'; return; }
    if (!r.length) { l.innerHTML = '<p class="muted center pb-empty">찾는 분이 없습니다</p>'; return; }
    l.innerHTML = r.slice(0, MAX).map(p => {
      const d = digits(p.phone);
      return '<div class="pb-row"><div class="pb-tx"><b>' + esc(p.name) + '</b> <span class="muted small">' + esc([p.office || '성도', p.mokjang].filter(Boolean).join(' · ')) + '</span>' +
        '<div class="pb-no">' + (d ? esc(fmt(p.phone)) : '<span class="muted">번호 없음</span>') + '</div></div>' +
        (d ? '<a class="pb-act call" href="tel:' + d + '" aria-label="' + esc(p.name) + ' 전화">전화</a><a class="pb-act" href="sms:' + d + '" aria-label="' + esc(p.name) + ' 문자">문자</a>' : '') + '</div>';
    }).join('') + (r.length > MAX ? '<p class="muted small center">' + r.length + '명 가운데 ' + MAX + '명만 보입니다. 이름을 더 넣어 주세요.</p>' : '');
  }

  async function start() {
    const my = ++run;
    body('<p class="muted center pb-empty">불러오는 중…</p>');
    try {
      await load(); await auth.authStateReady();
      if (my !== run) return;
      if (!auth.currentUser) { wipe(); showLogin(); return; }
      await sync();
      if (my === run) showSearch();
    } catch (e) {
      const denied = /permission-denied|unauthenticated|user-disabled|user-token-expired/.test(codeOf(e));
      if (denied) { wipe(); try { await F.signOut(auth); } catch (x) {} }        // 권한이 없어졌으면 폰의 명단도 지움
      if (my !== run) return;
      if (denied) showLogin(message(e));
      else body('<p class="err center pb-empty" role="alert">' + esc(message(e)) + '</p><button class="btn primary big" type="button" data-pb="retry">다시 불러오기</button>');
    }
  }
  async function login(go) {
    const bs = box.querySelectorAll('#pbLogin button'); bs.forEach(b => { b.disabled = true; }); say('');
    try { await go(); await start(); }
    catch (e) { say(message(e)); bs.forEach(b => { b.disabled = false; }); }
  }
  // 비밀번호를 새로 정하면 교적앱이 속으로 새 계정(아이디~2, ~3 …)을 만듦 → 차례로 맞춰 보고, 전화번호부가 열리는 것을 씀 (VERS 는 교적앱 fb.js 의 PB_VERS 와 같게)
  const VERS = 8;
  const loginId = () => login(async () => {
    const id = $('#pbId').value, pw = $('#pbPw').value; let last = null;
    for (let v = 1; v <= VERS; v++) {
      try { await F.signInWithEmailAndPassword(auth, idEmail(id, v), pw); }
      catch (e) { if (!/invalid-credential|wrong-password|user-not-found/.test(codeOf(e))) throw e; last = last || e; continue; }
      try { await F.getDocsFromServer(F.query(F.collection(db, 'phonebook'), F.limit(1))); return; }
      catch (e) { if (!/permission-denied/.test(codeOf(e))) throw e; last = e; await F.signOut(auth); }        // 옛 비밀번호로 만든 계정이면 다음 것
    }
    throw last;
  });
  const loginGoogle = () => login(() => { const p = new F.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return F.signInWithPopup(auth, p); });
  async function lock() { await reset(); close(); }
  // 로그아웃 + 폰에 둔 명단 지우기
  async function reset() { run++; wipe(); try { await load(); await auth.authStateReady(); await F.signOut(auth); } catch (e) {} }
  function close() { run++; people = []; if (box) { box.hidden = true; body(''); } }
  function open() { if (!box) build(); box.hidden = false; start(); }

  window.JJC_PHONEBOOK = { open, close, reset };
})();
