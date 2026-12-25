/* 장유중앙교회 교인앱 — 우리 목장 출석 체크 (목자용)
 * - 모두 꺼진 채로 시작하고 오신 분만 누릅니다. [저장]을 눌러야 기록됩니다.
 * - 기록은 목장 관리 시트 한 곳에만 쌓입니다(목자 앱·목장 관리 앱에 그대로 보임). 서버: mokja/apps-script/교인앱출석.gs
 * - 목장은 이 폰에 등록해 둔 목장 링크(jjc_mokja_key)로 구별합니다. 이름은 폰에 저장하지 않습니다.
 */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pD = s => { const p = s.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); };
  const add = (s, n) => { const d = pD(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = s => pD(s).getUTCDay();
  const md = s => { const p = s.split('-'); return +p[1] + '월 ' + +p[2] + '일'; };
  const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
  const lastSun = () => add(today(), -dow(today()));
  const endSun = () => add(today(), (7 - dow(today())) % 7);
  let box = null, key = '', tab = 'att', att = '', meet = '', d = null, on = {}, mode = '모임', dirty = false, busy = false, run = 0;

  async function post(payload) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch(window.JJC_CONFIG.MOKJA_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload.action === 'quickStatus' ? payload : Object.assign({ k: key }, payload)), signal: ctl.signal });
      return JSON.parse(await r.text());
    } catch (e) {
      return { ok: false, msg: !navigator.onLine ? '인터넷 연결을 확인한 뒤 다시 해 주세요.' : e instanceof SyntaxError ? '출석 체크 준비가 아직 끝나지 않았습니다. 담임목사님께 알려 주세요.' : '연결하지 못했습니다. 잠시 뒤 다시 해 주세요.' };
    } finally { clearTimeout(t); }
  }
  const $ = s => box.querySelector(s);
  const body = h => { $('.pb-body').innerHTML = h; };
  function build() {
    box = document.createElement('div');
    box.id = 'mokcheckModal'; box.className = 'modal'; box.hidden = true;
    box.innerHTML = '<div class="sheet pb-sheet" role="dialog" aria-label="우리 목장 출석 체크"><div class="sheet-head"><strong id="mcTitle">우리 목장 출석 체크</strong><button class="x" type="button" data-mc="close" aria-label="닫기">✕</button></div><div class="pb-body"></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      if (e.target === box) return close();
      const b = e.target.closest('[data-mc]'); if (!b || busy) return;
      const a = b.dataset.mc;
      if (a === 'close') close();
      else if (a === 'retry') load();
      else if (a === 'tab') { if (b.dataset.k !== tab && leave()) { tab = b.dataset.k; pick(); draw(); } }
      else if (a === 'wk') { if (leave()) { const n = +b.dataset.n; if (tab === 'att') att = add(att, n); else meet = add(meet, n); load(); } }
      else if (a === 'p') { on[b.dataset.id] = !on[b.dataset.id]; dirty = true; $('#mcMsg').hidden = true; mark(b); count(); }
      else if (a === 'rest') { mode = mode === '쉼' ? '모임' : '쉼'; dirty = true; draw(); }
      else if (a === 'save') save();
    });
  }
  const leave = () => !dirty || confirm('저장하지 않은 체크가 있습니다. 저장하지 않고 넘어갈까요?');
  const recorded = () => tab === 'att' ? Object.values(d.here).some(Boolean) : !!d.report;
  // 기록이 있으면 그대로, 없으면 모두 끈 채로 시작
  function pick() {
    const rec = recorded(), rep = d.report;
    on = {}; dirty = false; mode = tab === 'meet' && rep ? rep.mode : '모임';
    d.members.forEach(m => { on[m.id] = !rec ? false : tab === 'att' ? !!d.here[m.id] : rep.ids.includes(m.id); });
  }
  async function load() {
    const my = ++run;
    dirty = false;
    body('<p class="muted center pb-empty">불러오는 중…</p>');
    const r = await post({ action: 'quickLoad', att, meet });
    if (my !== run) return;
    if (!r.ok) { body('<p class="err center pb-empty" role="alert">' + esc(r.msg) + '</p><button class="btn primary big" type="button" data-mc="retry">다시 불러오기</button>'); return; }
    d = r; $('#mcTitle').textContent = d.mk.replace(/목장$/, '') + '목장 출석 체크';
    pick(); draw();
  }
  const mark = b => { const v = !!on[b.dataset.id]; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); b.lastElementChild.textContent = v ? (tab === 'att' ? '출석 ✓' : '참석 ✓') : (tab === 'att' ? '출석' : '참석'); };
  function count() {
    const n = d.members.filter(m => on[m.id]).length, b = $('[data-mc=save]');
    $('#mcCount').innerHTML = mode === '쉼' ? '이번 주는 모이지 않음' : '<b>' + n + '</b>명 ' + (tab === 'att' ? '출석' : '참석') + ' / 모두 ' + d.members.length + '명';
    b.textContent = recorded() && !dirty ? '✓ 저장되어 있습니다' : '저장';
    b.disabled = recorded() && !dirty;
  }
  function draw() {
    const w = tab === 'att' ? att : meet, max = tab === 'att' ? lastSun() : endSun(), rec = recorded();
    const label = tab === 'att' ? md(w) + ' 주일' : md(add(w, -6)) + ' ~ ' + md(w);
    body('<div class="seg"><button type="button" data-mc="tab" data-k="att" class="' + (tab === 'att' ? 'on' : '') + '">주일 출석</button><button type="button" data-mc="tab" data-k="meet" class="' + (tab === 'meet' ? 'on' : '') + '">목장 모임</button></div>' +
      '<div class="mc-week"><button type="button" class="btn" data-mc="wk" data-n="-7" aria-label="지난주">◀</button><span><b>' + label + '</b><small class="' + (rec ? 'ok' : '') + '">' + (rec ? '✓ 체크했습니다' : '아직 체크 전') + '</small></span><button type="button" class="btn" data-mc="wk" data-n="7" aria-label="다음 주"' + (w >= max ? ' disabled' : '') + '>▶</button></div>' +
      (!d.members.length ? '<p class="muted center pb-empty">우리 목장 명단이 비어 있습니다.</p>' : mode === '쉼' ? '<p class="muted center pb-empty">이번 주는 목장 모임을 쉽니다.</p>' :
        '<p class="mc-lead"><b>오신 분</b>을 눌러 주세요</p><div class="pb-list mc-list">' + d.members.map(m => '<button type="button" class="mc-p" data-mc="p" data-id="' + esc(m.id) + '"><span>' + esc(m.name) + (m.kind === '목자' || m.kind === 'VIP' ? ' <small>' + esc(m.kind) + '</small>' : '') + '</span><em></em></button>').join('') + '</div>') +
      '<div class="mc-foot"><p id="mcCount"></p><p id="mcMsg" class="err" role="alert" hidden></p>' +
      (tab === 'meet' ? '<button type="button" class="btn" data-mc="rest">' + (mode === '쉼' ? '모였습니다' : '이번 주는 쉼') + '</button>' : '') + '<button type="button" class="btn primary" data-mc="save"></button></div>');
    box.querySelectorAll('.mc-p').forEach(mark); count();
    if (!d.members.length) $('[data-mc=save]').disabled = true;
  }
  async function save() {
    const b = $('[data-mc=save]'), m = $('#mcMsg'), my = run, rec = recorded();
    if (tab === 'att' && !d.members.some(x => on[x.id])) { m.textContent = '오신 분을 한 분 이상 눌러 주세요.'; m.hidden = false; return; }
    busy = true; b.disabled = true; b.textContent = '저장 중…'; m.hidden = true;
    let r;
    if (tab === 'att') {
      // 이미 체크한 주는 바뀐 분만, 처음이면 모두 보냄 (목자 앱에서 함께 고친 것을 덮지 않게)
      const set = {};
      d.members.forEach(x => { if (!rec || !!d.here[x.id] !== !!on[x.id]) set[x.id] = !!on[x.id]; });
      r = await post({ action: 'quickAtt', week: att, set });
      if (r.ok) Object.assign(d.here, set);
    } else {
      const ids = mode === '쉼' ? [] : d.members.filter(x => on[x.id]).map(x => x.id);
      r = await post({ action: 'quickMeet', week: meet, mode, ids });
      if (r.ok) d.report = { mode, ids };
    }
    busy = false;
    if (my !== run) return;
    if (!r.ok) { m.textContent = r.msg; m.hidden = false; count(); return; }
    dirty = false; draw();
  }
  function close() { if (busy || !leave()) return; run++; d = null; dirty = false; if (box) { box.hidden = true; body(''); } }
  function open(k) {
    if (!box) build();
    key = k; tab = 'att'; att = lastSun(); meet = dow(today()) === 1 ? lastSun() : endSun();       // 월요일엔 지난주 모임을 적는 때
    box.hidden = false; load();
  }

  /* ---------- 목장별 출석 현황 (목회자용, 읽기만): 목장관리앱 비밀번호를 이 폰에 한 번만 넣음 ---------- */
  const PIN = 'jjc_mokpin';
  const pinGet = () => { try { return localStorage.getItem(PIN) || ''; } catch (e) { return ''; } };
  const pinSet = v => { try { v ? localStorage.setItem(PIN, v) : localStorage.removeItem(PIN); } catch (e) {} };
  let sb = null, sw = '', sr = 0, pin = '', onQr = null;
  const gn = g => g.name.replace(/목장$/, '') + '목장';
  function sBuild() {
    sb = document.createElement('div');
    sb.id = 'mokstatModal'; sb.className = 'modal'; sb.hidden = true;
    sb.innerHTML = '<div class="sheet pb-sheet" role="dialog" aria-label="목장별 출석 현황"><div class="sheet-head"><strong>목장별 출석 현황</strong><button class="x" type="button" data-ms="close" aria-label="닫기">✕</button></div><div class="pb-body"></div></div>';
    document.body.appendChild(sb);
    sb.addEventListener('click', e => {
      const b = e.target === sb ? { dataset: { ms: 'close' } } : e.target.closest('[data-ms]'); if (!b) return;
      const a = b.dataset.ms;
      if (a === 'close' || a === 'qr') { sr++; sb.hidden = true; sBody(''); if (a === 'qr' && onQr) onQr(); }
      else if (a === 'retry') sLoad();
      else if (a === 'wk') { sw = add(sw, +b.dataset.n); sLoad(); }
    });
    sb.addEventListener('submit', e => { e.preventDefault(); pin = sb.querySelector('#msPin').value.trim(); if (pin) sLoad(); });
  }
  const sBody = h => { sb.querySelector('.pb-body').innerHTML = h; };
  function sAsk(err) {
    sBody('<p class="muted small pb-lead">목장관리앱에 들어갈 때 쓰시는 비밀번호를 한 번만 넣어 주세요. 이 폰에 기억해 둡니다.</p><form><label>목장관리앱 비밀번호<input id="msPin" type="password" autocomplete="off" required></label>' +
      (err ? '<p class="err" role="alert">' + esc(err) + '</p>' : '') + '<button class="btn primary big" type="submit">현황 보기</button></form>');
    sb.querySelector('#msPin').focus();
  }
  async function sLoad() {
    if (!pin) return sAsk();
    const my = ++sr;
    sBody('<p class="muted center pb-empty">불러오는 중…</p>');
    const r = await post({ action: 'quickStatus', pin, week: sw });
    if (my !== sr) return;
    if (r.auth === false) { pin = ''; pinSet(''); return sAsk(r.msg); }
    if (!r.ok) { sBody('<p class="err center pb-empty" role="alert">' + esc(r.msg) + '</p><button class="btn primary big" type="button" data-ms="retry">다시 불러오기</button>'); return; }
    pinSet(pin); sDraw(r.groups.filter(g => g.total));
  }
  function sDraw(gs) {
    const soon = sw > today(), need = gs.filter(g => g.name !== 'VIP'), done = gs.filter(g => g.here), sum = k => done.reduce((n, g) => n + g[k], 0);
    const noAtt = soon ? [] : need.filter(g => !g.here), noMeet = need.filter(g => !g.meet);
    const wait = (t, l) => l.length ? '<p><b>' + t + ' 아직 ' + l.length + '곳</b><br>' + esc(l.map(gn).join(', ')) + '</p>' : '<p class="ok"><b>' + t + ' 모두 체크했습니다</b></p>';
    sBody('<div class="mc-week"><button type="button" class="btn" data-ms="wk" data-n="-7" aria-label="지난주">◀</button><span><b>' + md(sw) + ' 주일</b><small>' + (soon ? '아직 오지 않은 주일' : '출석 ' + sum('here') + '명 · 체크한 목장 ' + done.length + '곳') + '</small></span><button type="button" class="btn" data-ms="wk" data-n="7" aria-label="다음 주"' + (sw >= endSun() ? ' disabled' : '') + '>▶</button></div>' +
      '<div class="pb-list"><div class="ms-wait">' + (soon ? '' : wait('주일 출석', noAtt)) + wait('목장 모임', noMeet) + '</div>' +
      '<div class="ms-row ms-h"><span>목장</span><span>주일 출석</span><span>목장 모임</span></div>' +
      gs.map(g => { const top = '<span><b>' + esc(gn(g)) + '</b>' + (g.leader ? '<small>' + esc(g.leader) + '</small>' : '') + '</span><span>' + (g.here ? '<b>' + g.here + '</b>/' + g.total : '<em>' + (soon ? '–' : '아직') + '</em>') + '</span><span>' + (!g.meet ? '<em>아직</em>' : g.meet.rest ? '쉼' : '<b>' + g.meet.n + '</b>명') + '</span>';
        return g.absent.length ? '<details><summary class="ms-row">' + top + '</summary><p class="ms-abs">안 오신 분: ' + esc(g.absent.join(', ')) + '</p></details>' : '<div class="ms-row">' + top + '</div>'; }).join('') +
      '<p class="muted small center">숫자가 있는 목장을 누르면 안 오신 분이 보입니다</p></div>' +
      (onQr ? '<div class="mc-foot"><button type="button" class="btn" data-ms="qr">오늘 QR 출석 보기</button></div>' : ''));
  }
  function status(qr) { if (!sb) sBuild(); onQr = qr; pin = pinGet(); sw = lastSun(); sb.hidden = false; sLoad(); }

  window.JJC_MOKCHECK = { open, status };
})();
