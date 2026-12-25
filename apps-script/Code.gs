/**
 * 장유중앙교회 교인앱 — QR 출석 저장 (구글 시트에 묶인 Apps Script)
 *
 * 처음 한 번: setup() 실행 → 권한 허용. 그다음 배포(웹 앱) → 나온 /exec 주소를 config.js의 GAS_URL에 붙여 넣기.
 * 자세한 순서는 GUIDE.md 참고.
 */

// ===== 여기만 고치면 됩니다 =====
var SHEET_NAME = '출석';
var TZ = 'Asia/Seoul';
var DEDUP_MINUTES = 5;          // 같은 날·같은 예배·같은 사람이 이 시간(분) 안에 또 찍으면 무시. 0이면 '예배당 1회만'
// 사역자·목회자 PIN은 이 파일에 적지 않습니다(공개 저장소라서).
// 시트를 열면 위쪽 메뉴 「교인앱 관리 → 사역자 PIN 정하기 / 목회자 PIN 정하기」로 정하고,
// 스크립트 속성(PIN_STAFF, PIN_PASTOR)에 '소금:해시' 모양으로만 저장됩니다.
var LOCATIONS = { main_hall: '은혜홀', faith_hall: '믿음홀' };
// 처음 기본 예배 시간표. 시트에 「예배시간」 탭이 생긴 뒤에는 그 탭이 진짜 시간표이고, 교인앱(목회자 PIN → 예배 시간)에서 고칩니다.
// dow: 0=일 … 6=토, nth: 매월 몇째(1~5, 9=마지막, 없으면 매주), from 이상 ~ to 미만에 찍으면 그 예배 출석, rest: 방학 중
// quiet: 첫 화면 「다음 예배」에 안내하지 않음(출석은 그대로 받음)
var SERVICES = [
  { id: 'sun1',  name: '주일 1부',      dow: [0], start: '08:50', from: '08:00', to: '10:15', place: '은혜홀' },
  { id: 'sun2',  name: '주일 2부',      dow: [0], start: '10:40', from: '10:15', to: '13:00', place: '은혜홀' },
  { id: 'sun3',  name: '주일 오후찬양', dow: [0], start: '14:00', from: '13:00', to: '16:00', place: '은혜홀' },
  { id: 'wed',   name: '수요예배',      dow: [3], start: '19:30', from: '18:30', to: '21:30', place: '은혜홀' },
  { id: 'fri',   name: '금향로기도회',  dow: [5], start: '21:00', from: '20:00', to: '24:00', place: '은혜홀', rest: true },
  { id: 'dawn',  name: '새벽기도회',    dow: [1, 2, 3, 4, 5], start: '05:30', from: '04:30', to: '07:00', place: '믿음홀', quiet: true },
  { id: 'updream', name: '업드림기도회', dow: [6], nth: [1], start: '06:00', from: '05:00', to: '08:00', place: '' }
];
var HEADERS = ['타임스탬프', '날짜', '성명', '소속 목장', '연락처 뒷자리', '예배 구분', '스캔 위치/경로', '동반 여부'];
// ================================

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#DCE8F5');
    sh.setFrozenRows(1);
  }
  sh.getRange('B:B').setNumberFormat('@');   // 날짜 글자로
  sh.getRange('E:E').setNumberFormat('@');   // 0123 같은 앞자리 0 보존
  cardSheet_();
  appsSheet_();
  servicesSheet_();
  Logger.log('준비 완료. 이제 배포 → 새 배포 → 웹 앱 으로 주소를 만들어 주세요.');
}

// PIN 무작정 대입 방지 (10분 단위)
//  - 기기별: 한 기기에서 5번 틀리면 그 기기만 10분 잠금
//  - 전체: '처음 보는 기기'들에서 모두 합쳐 100번 틀리면 처음 보는 기기만 10분 잠금
//    (한 번이라도 PIN을 맞힌 기기는 '아는 기기' 표를 받아 전체 잠금에 걸리지 않음 → 남이 목사님을 잠글 수 없음)
var PIN_DEV_LIMIT = 5, PIN_ALL_LIMIT = 100, PIN_FAIL_WINDOW = 600;
var PIN_RE = /^\d{4,8}$/, PIN_NEW_RE = /^\d{6,8}$/;      // 확인은 4~8자리, 새로 정할 때는 6~8자리
function cnt_(key) { try { return Number(CacheService.getScriptCache().get(key) || 0); } catch (e) { return 0; } }
function bump_(key) { try { CacheService.getScriptCache().put(key, String(cnt_(key) + 1), PIN_FAIL_WINDOW); } catch (e) {} }
function devSecret_() {
  var p = PropertiesService.getScriptProperties(), s = p.getProperty('DEV_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('DEV_SECRET', s); }
  return s;
}
function devToken_(id) {
  return Utilities.computeHmacSha256Signature(id, devSecret_())
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('').slice(0, 32);
}
// 요청에서 기기 정보: { id, known(아는 기기인지) }
function devOf_(req) {
  var id = String((req && req.dev) || '');
  if (!/^[a-f0-9]{20,40}$/.test(id)) return { id: 'anon', known: false };
  return { id: id, known: String(req.dtok || '') === devToken_(id) };
}
// 지금 이 기기가 잠겼는지: '' / 'dev' / 'all'
function pinLock_(dev) {
  if (cnt_('pf:' + dev.id) >= PIN_DEV_LIMIT) return 'dev';
  if (!dev.known && cnt_('pinfail') >= PIN_ALL_LIMIT) return 'all';
  return '';
}
function hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function pinSaved_(key) { return PropertiesService.getScriptProperties().getProperty(key) || ''; }
function pinMatch_(saved, pin) {
  var i = saved.indexOf(':');
  return i > 0 && hex_(saved.slice(0, i) + ':' + pin) === saved.slice(i + 1);
}
function pinsReady_() { return !!(pinSaved_('PIN_STAFF') && pinSaved_('PIN_PASTOR')); }
// PIN의 권한: 'staff'(사역자) / 'pastor'(목회자) / ''(틀림·잠김)   req: 요청 전체(기기 정보 dev·dtok 포함)
function pinRole_(pin, req) {
  pin = String(pin || '');
  if (!PIN_RE.test(pin)) return '';
  var dev = devOf_(req);
  if (pinLock_(dev)) return '';
  if (pinMatch_(pinSaved_('PIN_PASTOR'), pin)) return 'pastor';
  if (pinMatch_(pinSaved_('PIN_STAFF'), pin)) return 'staff';
  bump_('pf:' + dev.id);
  if (!dev.known) bump_('pinfail');
  return '';
}
function pinOk_(pin, req) { return !!pinRole_(pin, req); }
// 앱의 PIN 칸 → 권한 확인 (PIN이 맞는지는 서버에서만 압니다). 맞으면 '아는 기기' 표(dtok)를 줌
function pinCheck_(b) {
  if (!pinsReady_()) return json_({ ok: false, error: 'PIN이 아직 정해지지 않았습니다. 목사님께 문의해 주세요.' });
  var dev = devOf_(b), lock = pinLock_(dev);
  if (lock === 'dev') return json_({ ok: false, error: '이 기기에서 틀린 PIN이 많아 10분 동안 잠겼습니다. 잠시 뒤에 다시 해 주세요.' });
  if (lock === 'all') return json_({ ok: false, error: '처음 쓰는 기기의 PIN 입력이 잠시 막혔습니다. 10분 뒤에 다시 해 주세요.' });
  var role = pinRole_(b.pin, b);
  if (!role) return json_({ ok: false, error: 'PIN이 맞지 않습니다' });
  return json_({ ok: true, role: role, dtok: dev.id === 'anon' ? '' : devToken_(dev.id), weak: String(b.pin).length < 6 });
}

// ===== 시트 메뉴: PIN 정하기 (시트 주인만 보임) =====
function onOpen() {
  SpreadsheetApp.getUi().createMenu('교인앱 관리')
    .addItem('사역자 PIN 정하기', 'setStaffPin')
    .addItem('목회자 PIN 정하기', 'setPastorPin')
    .addItem('PIN 상태 보기', 'showPinStatus')
    .addToUi();
}
function setStaffPin() { setPin_('PIN_STAFF', '사역자'); }
function setPastorPin() { setPin_('PIN_PASTOR', '목회자'); }
function setPin_(key, label) {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt(label + ' PIN 정하기', '새 ' + label + ' PIN을 숫자 6~8자리로 넣어 주세요.\n(이 PIN은 어디에도 그대로 적히지 않습니다)', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var pin = a.getResponseText().trim();
  if (!PIN_NEW_RE.test(pin)) { ui.alert('숫자 6~8자리로 넣어 주세요. 바뀌지 않았습니다.'); return; }
  var b = ui.prompt(label + ' PIN 확인', '같은 PIN을 한 번 더 넣어 주세요.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  if (b.getResponseText().trim() !== pin) { ui.alert('두 번 넣은 PIN이 다릅니다. 바뀌지 않았습니다.'); return; }
  var other = pinSaved_(key === 'PIN_STAFF' ? 'PIN_PASTOR' : 'PIN_STAFF');
  if (other && pinMatch_(other, pin)) { ui.alert('사역자 PIN과 목회자 PIN은 서로 달라야 합니다. 바뀌지 않았습니다.'); return; }
  var salt = Utilities.getUuid().replace(/-/g, '');
  var props = PropertiesService.getScriptProperties();
  props.setProperty(key, salt + ':' + hex_(salt + ':' + pin));
  props.deleteProperty('DEV_SECRET');                       // PIN을 바꾸면 '아는 기기' 표도 새로 (모두 한 번씩 다시 입력)
  try { CacheService.getScriptCache().remove('pinfail'); } catch (e) {}
  ui.alert(label + ' PIN을 바꿨습니다. 교역자들께 새 PIN을 알려 주세요.');
}
function showPinStatus() {
  SpreadsheetApp.getUi().alert('사역자 PIN: ' + (pinSaved_('PIN_STAFF') ? '정해져 있음' : '아직 없음') +
    '\n목회자 PIN: ' + (pinSaved_('PIN_PASTOR') ? '정해져 있음' : '아직 없음') +
    '\n\n둘 다 정해져야 교인앱의 사역자 탭이 열립니다.');
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function toMin_(hhmm) { var p = hhmm.split(':'); return Number(p[0]) * 60 + Number(p[1]); }

// 그 시각에 출석할 수 있는 예배 이름 (교인앱 app.js 의 serviceAt 과 같은 규칙)
function serviceOf_(d) {
  var list = services_(), min = toMin_(Utilities.formatDate(d, TZ, 'HH:mm'));
  var s = serviceIn_(list, d, min) || serviceIn_(list, new Date(d.getTime() - 86400000), min + 1440);   // 뒤: 어젯밤에 시작해 자정을 넘긴 예배(송구영신 등)
  return s ? s.name : '기타';
}
function serviceIn_(list, day, min) {
  var date = Utilities.formatDate(day, TZ, 'yyyy-MM-dd'), dow = Number(Utilities.formatDate(day, TZ, 'u')) % 7;      // u: 월=1…일=7 → 일=0
  var hit = list.filter(function (s) {
    if (!onDay_(s, date, dow)) return false;
    var a = toMin_(s.from), z = toMin_(s.to);
    return min >= a && min < (z <= a ? z + 1440 : z);
  }).sort(function (a, b) { return (b.date ? 1 : 0) - (a.date ? 1 : 0) || toMin_(a.start) - toMin_(b.start); });   // 특별 예배가 먼저
  return hit[0] || null;
}
// 그날 있는 예배인지. 특별 예배는 끝 날짜가 있으면 그날까지 날마다(요일이 있으면 그 요일만)
function onDay_(s, date, dow) {
  if (s.date) return date >= s.date && date <= (s.dateTo || s.date) && (!s.dow || !s.dow.length || s.dow.indexOf(dow) > -1);
  return s.dow.indexOf(dow) > -1 && nthOk_(s, date) && !resting_(s, date);
}
function nthOk_(s, date) {                                              // 매월 몇째 요일: 1~5, 9=마지막, 비면 매주
  if (!s.nth || !s.nth.length) return true;
  var d = Number(date.slice(8)), last = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
  return s.nth.indexOf(Math.ceil(d / 7)) > -1 || (s.nth.indexOf(9) > -1 && d + 7 > last);
}
function resting_(s, date) { return !!s.rest && (!s.restFrom || date >= s.restFrom) && (!s.restTo || date <= s.restTo); }

// 시트 수식 주입 방지 + 길이 제한
function clean_(v, max) {
  var s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 30);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function phone_(v) { var s = String(v == null ? '' : v).replace(/\D/g, ''); return s.slice(-4); }

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = JSON.parse(e.postData.contents);
    if (body.action === 'pin_check') return pinCheck_(body);
    if (body.action === 'card_request') return cardRequest_(body);
    if (body.action === 'card_approve') return cardApprove_(body);
    if (body.action === 'app_save') return appSave_(body);
    if (body.action === 'app_delete') return appDelete_(body);
    if (body.action === 'service_save') return serviceSave_(body);
    if (body.action === 'setting_save') return settingSave_(body);
    if (body.action === 'service_delete') return serviceDelete_(body);
    if (body.action !== 'checkin') return json_({ ok: false, error: '알 수 없는 요청' });

    var loc = String(body.loc || '');
    if (!LOCATIONS[loc]) return json_({ ok: false, error: '알 수 없는 QR 위치' });

    var name = clean_(body.name, 20);
    if (!name) return json_({ ok: false, error: '이름이 없습니다' });
    var mokjang = clean_(body.mokjang, 20);
    var people = [{ name: name, mokjang: mokjang, phone4: phone_(body.phone4), companion: 'N' }];
    (body.companions || []).slice(0, 10).forEach(function (c) {
      var n = clean_(c.name, 20);
      if (n) people.push({ name: n, mokjang: clean_(c.mokjang, 20) || mokjang, phone4: phone_(c.phone4), companion: 'Y (' + name + ' 동반)' });
    });

    // 인터넷이 끊겼다 나중에 전송된 경우만 기기 시각(24시간 이내, 미래 아님) 사용. 아니면 서버 시각.
    var now = new Date(), when = now;
    if (body.scanTs) {
      var t = new Date(body.scanTs);
      if (!isNaN(t) && t.getTime() <= now.getTime() + 60000 && now.getTime() - t.getTime() < 24 * 3600 * 1000) when = t;
    }
    var date = Utilities.formatDate(when, TZ, 'yyyy-MM-dd');
    var service = serviceOf_(when);

    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
    if (!sh) { setup(); sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME); }

    // 최근 500줄만 훑어 중복 확인
    var last = sh.getLastRow(), start = Math.max(2, last - 499), recent = [];
    if (last >= 2) recent = sh.getRange(start, 1, last - start + 1, HEADERS.length).getValues();

    var results = [], rows = [];
    people.forEach(function (p) {
      var key = p.name + '|' + p.phone4;
      var dup = recent.some(function (r) {
        if (String(r[1]) !== date || String(r[5]) !== service || (String(r[2]).replace(/^'/, '') + '|' + String(r[4])) !== key) return false;
        if (DEDUP_MINUTES <= 0) return true;
        var rt = r[0] instanceof Date ? r[0] : new Date(r[0]);
        return Math.abs(when.getTime() - rt.getTime()) < DEDUP_MINUTES * 60000;
      });
      if (dup) { results.push({ name: p.name, status: 'duplicate' }); return; }
      rows.push([Utilities.formatDate(when, TZ, 'yyyy-MM-dd HH:mm:ss'), date, p.name, p.mokjang, p.phone4, service, LOCATIONS[loc] + ' (' + loc + ')', p.companion]);
      recent.push([when, date, p.name, p.mokjang, p.phone4, service]);
      results.push({ name: p.name, status: 'saved' });
    });
    if (rows.length) {
      var r0 = sh.getLastRow() + 1;
      sh.getRange(r0, 1, rows.length, HEADERS.length).setNumberFormat('@').setValues(rows);
    }
    return json_({ ok: true, date: date, service: service, results: results });
  } catch (err) {
    return json_({ ok: false, error: '저장 중 오류' });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// 확인용(주소만 열었을 때) + 사역자용 오늘 목장별 현황(PIN 필요)
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'card_status') return cardStatus_(p);
  if (p.action === 'card_list') return cardList_(p);
  if (p.action === 'apps') return json_({ ok: true, items: appsList_(pinRole_(p.pin, p)), services: services_(), settings: settings_(), sv: 4 });
  if (p.action === 'apps_all') return appsAll_(p);
  if (p.action !== 'summary') return json_({ ok: true, app: '장유중앙교회 교인앱 출석', time: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') });

  if (!pinOk_(p.pin, p)) return json_({ ok: false, error: 'PIN이 맞지 않습니다' });

  var date = p.date || Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  var groups = {}, services = {}, seen = {};
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, HEADERS.length).getValues().forEach(function (r) {
      if (String(r[1]) !== date) return;
      var k = r[2] + '|' + r[4];
      services[r[5]] = true;
      if (seen[k]) return; seen[k] = true;                 // 하루에 한 번만 세기
      var m = r[3] || '미정';
      (groups[m] = groups[m] || []).push(String(r[2]).replace(/^'/, ''));
    });
  }
  var list = Object.keys(groups).sort().map(function (m) { return { mokjang: m, count: groups[m].length, names: groups[m] }; });
  return json_({ ok: true, date: date, total: Object.keys(seen).length, services: Object.keys(services), groups: list });
}

// ===== 교인 카드 확인 (사진은 보내지 않고 '사진 지문'만 기록) =====
var CARD_SHEET = '교인카드';
var CARD_HEADERS = ['이름', '소속', '연락처 뒷자리', '사진 지문', '요청일', '상태', '승인일', '승인 권한'];
var CARD_VALID_DAYS = 365;   // 승인 후 이 기간(일)이 지나면 '만료'. 다시 확인을 받아야 합니다.

function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

function cardSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CARD_SHEET);
  if (!sh) {
    sh = ss.insertSheet(CARD_SHEET);
    sh.getRange(1, 1, 1, CARD_HEADERS.length).setValues([CARD_HEADERS]).setFontWeight('bold').setBackground('#E6DDF8');
    sh.setFrozenRows(1);
    sh.getRange('A:H').setNumberFormat('@');
  }
  return sh;
}

function cardValues_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, CARD_HEADERS.length).getValues() : [];
}

function plain_(v) { return String(v == null ? '' : v).replace(/^'/, ''); }

function cardFind_(vals, name, phone4, hash) {
  for (var i = 0; i < vals.length; i++) {
    if (plain_(vals[i][0]) === plain_(name) && String(vals[i][2]) === phone4 && String(vals[i][3]) === hash) return i;
  }
  return -1;
}

function cardStatusOf_(row) {
  var st = String(row[5]);
  if (st === '확인됨') {
    var days = (new Date(today_()).getTime() - new Date(String(row[6])).getTime()) / 86400000;
    if (!(days <= CARD_VALID_DAYS)) return '만료';
  }
  return st;
}

function cardIdentity_(b) {
  var name = clean_(b.name, 20), phone4 = phone_(b.phone4), hash = String(b.hash || '');
  if (!name || phone4.length !== 4 || !/^[0-9a-f]{24}$/.test(hash)) return null;
  return { name: name, phone4: phone4, hash: hash, mokjang: clean_(b.mokjang, 20) };
}

// 성도 폰 → "확인해 주세요" 요청 (사진은 오지 않음)
function cardRequest_(b) {
  var id = cardIdentity_(b);
  if (!id) return json_({ ok: false, error: '정보가 올바르지 않습니다' });
  var sh = cardSheet_(), vals = cardValues_(sh), i = cardFind_(vals, id.name, id.phone4, id.hash), t = today_();
  if (i > -1) {
    var st = cardStatusOf_(vals[i]);
    if (st === '확인됨' || st === '대기') return json_({ ok: true, status: st, date: String(vals[i][6]) });
    sh.getRange(i + 2, 2).setValue(id.mokjang);
    sh.getRange(i + 2, 5, 1, 3).setValues([[t, '대기', '']]);       // 해제·만료 → 다시 대기
    return json_({ ok: true, status: '대기', date: '' });
  }
  for (var k = vals.length - 1; k >= 0; k--) {                         // 같은 사람의 예전 '대기'는 정리
    if (plain_(vals[k][0]) === plain_(id.name) && String(vals[k][2]) === id.phone4 && String(vals[k][5]) === '대기') sh.deleteRow(k + 2);
  }
  var r0 = sh.getLastRow() + 1;
  sh.getRange(r0, 1, 1, CARD_HEADERS.length).setNumberFormat('@').setValues([[id.name, id.mokjang, id.phone4, id.hash, t, '대기', '', '']]);
  return json_({ ok: true, status: '대기', date: '' });
}

// 성도 폰 → 내 카드 상태 조회 (이름+뒷자리+사진 지문이 모두 맞아야 결과가 나옴)
function cardStatus_(p) {
  var id = cardIdentity_(p);
  if (!id) return json_({ ok: false, error: '정보가 올바르지 않습니다' });
  var vals = cardValues_(cardSheet_()), i = cardFind_(vals, id.name, id.phone4, id.hash);
  if (i < 0) return json_({ ok: true, status: '없음', date: '' });
  return json_({ ok: true, status: cardStatusOf_(vals[i]), date: String(vals[i][6]) });
}

// 목회자 PIN: 확인 대기 / 확인된 목록 (사진 없이 이름·소속·날짜만)
function cardList_(p) {
  if (pinRole_(p.pin, p) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var vals = cardValues_(cardSheet_()), pending = [], confirmed = [];
  vals.forEach(function (v) {
    var st = cardStatusOf_(v);
    var item = { name: plain_(v[0]), mokjang: String(v[1]), phone4: String(v[2]), hash: String(v[3]), requested: String(v[4]), approved: String(v[6]), status: st };
    if (st === '대기') pending.push(item);
    else if (st === '확인됨' || st === '만료') confirmed.push(item);
  });
  return json_({ ok: true, pending: pending, confirmed: confirmed, validDays: CARD_VALID_DAYS });
}

// 목회자 PIN: 승인(approve) / 해제(revoke)
function cardApprove_(b) {
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var id = cardIdentity_(b), op = String(b.op || '');
  if (!id || (op !== 'approve' && op !== 'revoke')) return json_({ ok: false, error: '요청이 올바르지 않습니다' });
  var sh = cardSheet_(), vals = cardValues_(sh), i = cardFind_(vals, id.name, id.phone4, id.hash);
  if (i < 0) return json_({ ok: false, error: '대상을 찾지 못했습니다' });
  if (op === 'revoke') {
    sh.getRange(i + 2, 6).setValue('해제');
    return json_({ ok: true, status: '해제' });
  }
  for (var k = 0; k < vals.length; k++) {                              // 같은 사람의 예전 확인은 새 사진으로 교체
    if (k !== i && plain_(vals[k][0]) === plain_(id.name) && String(vals[k][2]) === id.phone4 && String(vals[k][5]) === '확인됨') sh.getRange(k + 2, 6).setValue('해제');
  }
  sh.getRange(i + 2, 6, 1, 3).setValues([['확인됨', today_(), '목회자']]);
  return json_({ ok: true, status: '확인됨', date: today_() });
}


// ===== 앱 목록 (교인 홈에 보이는 앱을 앱 안에서 추가·고침) =====
// 시트 「앱목록」 탭에 한 줄이 앱 하나입니다. 목회자 PIN으로만 쓰고 고칠 수 있고, 목록 보기는 누구나 됩니다.
// 같은 id가 apps.json에도 있으면 이 시트 줄이 apps.json 항목을 덮어씁니다(상태가 '숨김'이면 홈에서 감춤).
var APPS_SHEET = '앱목록';
var APPS_HEADERS = ['id', '묶음', '아이콘', '제목', '설명', '주소', '열림', '닫힘', '대상', '상태', '수정일'];
var APP_SECTIONS = { worship: 1, grow: 1, season: 1, office: 1, etc: 1 };   // 예배·말씀 / 교육·동아리 / 절기·전도 / 교회 사무·신청 / 기타 (대상이 all일 때)
var APP_TARGETS = { all: 1, staff: 1, pastor: 1 };       // all=교인 모두, staff=사역자부터, pastor=목회자만

function appsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(APPS_SHEET);
  if (!sh) {
    try { sh = ss.insertSheet(APPS_SHEET); } catch (e) { sh = ss.getSheetByName(APPS_SHEET); }
    if (sh && sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, APPS_HEADERS.length).setValues([APPS_HEADERS]).setFontWeight('bold').setBackground('#DDF3E6');
      sh.setFrozenRows(1);
      sh.getRange('A:K').setNumberFormat('@');
    }
  }
  return sh;
}

function dateStr_(v) {
  var s = v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : plain_(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function appRow_(v) {
  return { id: plain_(v[0]), section: plain_(v[1]), icon: plain_(v[2]), title: plain_(v[3]), desc: plain_(v[4]), url: plain_(v[5]),
           open: dateStr_(v[6]), close: dateStr_(v[7]), target: plain_(v[8]) || 'all', status: plain_(v[9]) || '공개' };
}

function appsValues_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, APPS_HEADERS.length).getValues() : [];
}

// 누구나(role '') / 사역자 / 목회자에게 보낼 줄. 볼 수 없거나 숨긴 줄은 내용 없이 id만 보냅니다(내용·주소는 안 나감).
function appsList_(role) {
  var out = [];
  appsValues_(appsSheet_()).forEach(function (v) {
    var a = appRow_(v);
    if (!a.id) return;
    var ok = a.target === 'all' || (a.target === 'staff' && (role === 'staff' || role === 'pastor')) || (a.target === 'pastor' && role === 'pastor');
    if (!ok || a.status === '숨김') { out.push({ id: a.id, status: '숨김' }); return; }   // 볼 수 없는 줄도 id만 보내 같은 id의 기본 앱을 그 사람에게선 감춤
    out.push(a);
  });
  return out;
}

function appsAll_(p) {
  if (pinLock_(devOf_(p))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(p.pin, p) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var items = appsValues_(appsSheet_()).map(appRow_).filter(function (a) { return a.id; });
  return json_({ ok: true, items: items });
}

function appSave_(b) {
  if (pinLock_(devOf_(b))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var a = b.app || {};
  var title = clean_(a.title, 40), desc = clean_(a.desc, 60);
  var picIcon = String(a.icon || '');                                   // 그림 아이콘: data:image/...;base64 (칸 하나에 4만 자까지)
  var icon = (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(picIcon) && picIcon.length <= 45000) ? picIcon : (clean_(a.icon, 16) || '📱');
  var url = String(a.url == null ? '' : a.url).trim();
  var target = String(a.target || 'all'), section = String(a.section || ''), status = a.status === '숨김' ? '숨김' : '공개';
  var open = String(a.open || ''), close = String(a.close || '');
  if (!title) return json_({ ok: false, error: '앱 이름을 적어 주세요' });
  if (url && !/^https:\/\/[^\s"'<>]{4,490}$/.test(url)) return json_({ ok: false, error: '주소는 https:// 로 시작해야 해요' });
  if (!APP_TARGETS[target]) return json_({ ok: false, error: '보일 대상이 올바르지 않아요' });
  if (target === 'all' && !APP_SECTIONS[section]) return json_({ ok: false, error: '들어갈 묶음을 골라 주세요' });
  if (target !== 'all') section = '';
  if ((open && !/^\d{4}-\d{2}-\d{2}$/.test(open)) || (close && !/^\d{4}-\d{2}-\d{2}$/.test(close))) return json_({ ok: false, error: '날짜 형식이 올바르지 않아요' });
  if (open && close && close < open) return json_({ ok: false, error: '닫는 날이 여는 날보다 빨라요' });
  var id = String(a.id || '');
  if (id && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) return json_({ ok: false, error: '앱 번호(id)가 올바르지 않아요' });

  var sh = appsSheet_(), vals = appsValues_(sh), at = -1;
  if (!id) {                                                           // 새 앱: 겹치지 않는 번호를 새로 만듦
    var used = {}; vals.forEach(function (v) { used[plain_(v[0])] = 1; });
    do { id = 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); } while (used[id]);
  }
  for (var i = 0; i < vals.length; i++) { if (plain_(vals[i][0]) === id) { at = i; break; } }
  var row = [id, section, icon, title, desc, url, open, close, target, status, today_()];
  var r = at > -1 ? at + 2 : sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, APPS_HEADERS.length).setNumberFormat('@').setValues([row]);
  return json_({ ok: true, id: id });
}

function appDelete_(b) {
  if (pinLock_(devOf_(b))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var id = String(b.id || ''), sh = appsSheet_(), vals = appsValues_(sh);
  for (var i = vals.length - 1; i >= 0; i--) { if (plain_(vals[i][0]) === id) sh.deleteRow(i + 2); }
  return json_({ ok: true });
}


// ===== 예배 시간 (교인앱 목회자 화면에서 넣고 빼기) =====
// 시트 「예배시간」 탭에 한 줄이 예배 하나입니다. 날짜가 비어 있으면 정기 예배(요일마다), 날짜가 있으면 특별 예배입니다.
// 정기 예배: '매월 몇째'에 1, 2, 마지막처럼 적으면 그 주만, 비우면 매주입니다.
// 특별 예배: '끝 날짜'까지 적으면 그날까지 날마다 있습니다(요일도 적으면 그 요일만).
// '첫 화면 안내'에 '안 함'이라고 적으면 「다음 예배」에 나오지 않습니다(출석은 그대로 받음).
// 상태가 '방학'이면 쉽니다. 쉬는 첫날·마지막 날을 적으면 그 기간만 쉬고, 비우면 '진행'으로 바꿀 때까지 쉽니다.
var SERVICE_SHEET = '예배시간';
var SERVICE_HEADERS = ['id', '예배 이름', '요일', '날짜(특별 예배)', '시작', '출석 받기 시작', '출석 받기 끝', '장소', '상태', '쉬는 첫날', '쉬는 마지막 날', '수정일', '매월 몇째(비우면 매주)', '끝 날짜(특별 예배)', '첫 화면 안내'];
var DOW_KO = '일월화수목금토';

function servicesSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SERVICE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SERVICE_SHEET);
    sh.getRange('A:O').setNumberFormat('@');
    sh.getRange(1, 1, 1, SERVICE_HEADERS.length).setValues([SERVICE_HEADERS]).setFontWeight('bold').setBackground('#FFF1CC');
    sh.setFrozenRows(1);
    sh.getRange(2, 1, SERVICES.length, SERVICE_HEADERS.length).setValues(SERVICES.map(serviceToRow_));
  } else if (oldTab_(sh)) {                                             // 먼저 배포한 판이 만든 탭이면 새 칸을 더하고 바뀐 예배를 맞춤
    var before = rowsOf_(sh), after = upgradeRows_(before, noNth_(sh));
    after.forEach(function (row, i) {
      if (!before[i]) sh.getRange(i + 2, 1, 1, SERVICE_HEADERS.length).setNumberFormat('@').setValues([row]);
      else [2, 4, 14].forEach(function (c) { if (row[c] !== before[i][c]) sh.getRange(i + 2, c + 1, 1, 1).setNumberFormat('@').setValues([[row[c]]]); });
    });
    sh.getRange(1, 1, 1, SERVICE_HEADERS.length).setValues([SERVICE_HEADERS]).setFontWeight('bold').setBackground('#FFF1CC');
  }
  return sh;
}
function blank_(sh, col) { return String(sh.getRange(1, col, 1, 1).getDisplayValues()[0][0]).trim() === ''; }
function oldTab_(sh) { return blank_(sh, 15); }                          // '첫 화면 안내' 칸이 없는 옛 탭
function noNth_(sh) { return blank_(sh, 13); }                           // '매월 몇째' 칸도 없는 더 옛 탭
// 처음 기본값 그대로인 줄만 고칩니다: 주일 2부 10:40, 새벽기도회 월~금, 업드림기도회(매월 첫째 토요일) 추가. 새벽기도회는 첫 화면 안내에서 뺌
function upgradeRows_(rows, noNth) {
  var out = rows.map(function (r) {
    r = r.slice();
    if (r[0] === 'dawn' && !r[14]) r[14] = '안 함';
    if (!noNth) return r;
    if (r[0] === 'sun2' && time_(r[4]) === '10:50') r[4] = '10:40';
    if (r[0] === 'dawn' && r[2] === '월,화,수,목,금,토') r[2] = '월,화,수,목,금';
    return r;
  });
  var has = !noNth || out.some(function (r) { return r[0] === 'updream' || String(r[1]).replace(/\s/g, '').indexOf('업드림') > -1; });
  if (!has) out.push(serviceToRow_(SERVICES.filter(function (s) { return s.id === 'updream'; })[0]));
  return out;
}
function serviceToRow_(s) {
  return [s.id, s.name, (s.dow || []).map(function (d) { return DOW_KO.charAt(d); }).join(','), s.date || '', s.start, s.from, s.to, s.place || '',
          s.rest ? '방학' : '진행', s.restFrom || '', s.restTo || '', today_(),
          (s.nth || []).map(function (n) { return n === 9 ? '마지막' : n; }).join(','), s.dateTo || '', s.quiet ? '안 함' : ''];
}
function time_(v) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(plain_(v).trim());
  if (!m || Number(m[2]) > 59 || Number(m[1]) * 60 + Number(m[2]) > 1440) return '';
  return ('0' + m[1]).slice(-2) + ':' + m[2];
}
function realDate_(v) {                                                 // 달력에 있는 날짜만 (2026-02-31 같은 것은 빈칸)
  var s = dateStr_(v), d = s ? new Date(s + 'T00:00:00Z') : null;
  return d && !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : '';
}
function serviceFromRow_(v) {
  var s = { id: plain_(v[0]), name: plain_(v[1]).trim(), start: time_(v[4]), from: time_(v[5]), to: time_(v[6]), place: plain_(v[7]).trim() };
  var date = realDate_(v[3]), dow = [], days = String(v[2]).indexOf('매일') > -1 ? DOW_KO : String(v[2]).replace(/요일/g, '');   // '월요일'의 '일'을 주일로 읽지 않게
  for (var i = 0; i < 7; i++) if (days.indexOf(DOW_KO.charAt(i)) > -1) dow.push(i);
  if (date) {
    s.date = date;
    var end = realDate_(v[13]);
    if (end > date) { s.dateTo = end; if (dow.length) s.dow = dow; }
  } else {
    s.dow = dow;
    var nth = nthList_(v[12]);
    if (nth.length) s.nth = nth;
    if (/안\s*함/.test(String(v[14]))) s.quiet = true;
  }
  if (!s.id || !s.name || !s.start || !s.from || !s.to || (!date && !dow.length)) return null;     // 잘못 적힌 줄은 건너뜀
  if (!date && plain_(v[8]).trim() === '방학') { s.rest = true; s.restFrom = realDate_(v[9]); s.restTo = realDate_(v[10]); }
  return s;
}
function nthList_(v) {                                                  // '1', '1,3', '첫째', '마지막' 모두 읽음
  var t = Array.isArray(v) ? v.join(',') : String(v === undefined ? '' : v);
  return [[1, /1|첫/], [2, /2|둘/], [3, /3|셋/], [4, /4|넷/], [5, /5|다섯/], [9, /9|마지막/]].filter(function (x) { return x[1].test(t); }).map(function (x) { return x[0]; });
}
function serviceRows_(sh) { var rows = rowsOf_(sh); return rows.length && oldTab_(sh) ? upgradeRows_(rows, noNth_(sh)) : rows; }
function rowsOf_(sh) {
  var n = sh ? sh.getLastRow() - 1 : 0;
  return n > 0 ? sh.getRange(2, 1, n, SERVICE_HEADERS.length).getDisplayValues() : [];
}
// 지금 시간표. 출석이 몰릴 때 빠르도록 1분 동안 기억합니다(시트를 직접 고치면 1분 안에 반영).
function services_() {
  var hit = null;
  try { hit = CacheService.getScriptCache().get('services2'); } catch (e) {}
  if (hit) return JSON.parse(hit);
  var list = serviceRows_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SERVICE_SHEET)).map(serviceFromRow_).filter(function (s) { return s; });
  if (!list.length) list = SERVICES;
  var old = Utilities.formatDate(new Date(Date.now() - 2 * 86400000), TZ, 'yyyy-MM-dd');
  list = list.filter(function (s) { return !s.date || (s.dateTo || s.date) > old; });                            // 지난 특별 예배는 빼고(시트에는 남아 있음)
  try { CacheService.getScriptCache().put('services2', JSON.stringify(list), 60); } catch (e) {}
  return list;
}
function servicesChanged_() { try { CacheService.getScriptCache().remove('services2'); } catch (e) {} return services_(); }

function dowList_(l) { return [0, 1, 2, 3, 4, 5, 6].filter(function (d) { return (l || []).indexOf(d) > -1; }); }
function serviceSave_(b) {
  if (pinLock_(devOf_(b))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var a = b.service || {}, s = { id: String(a.id || ''), name: clean_(a.name, 20), start: time_(a.start), from: time_(a.from), to: time_(a.to), place: clean_(a.place, 12) };
  var bad = function (m) { return json_({ ok: false, error: m }); };
  if (s.id && !/^[a-z0-9]{2,30}$/.test(s.id)) return bad('예배 번호(id)가 올바르지 않아요');
  if (!s.name) return bad('예배 이름을 적어 주세요');
  if (a.date) {
    s.date = realDate_(a.date);
    if (!s.date) return bad('날짜가 올바르지 않아요');
    var end = a.dateTo ? realDate_(a.dateTo) : '';
    if (a.dateTo && !end) return bad('마지막 날이 올바르지 않아요');
    if (end && end < s.date) return bad('마지막 날이 첫날보다 빨라요');
    if (end > s.date) {
      var days = Math.round((new Date(end + 'T00:00:00Z') - new Date(s.date + 'T00:00:00Z')) / 86400000) + 1, any = false;
      if (days > 100) return bad('특별 예배 기간은 100일까지예요');
      s.dateTo = end;
      s.dow = dowList_(a.dow);
      for (var k = 0; k < days && s.dow.length; k++) if (s.dow.indexOf(new Date(Date.parse(s.date + 'T00:00:00Z') + k * 86400000).getUTCDay()) > -1) any = true;
      if (s.dow.length && !any) return bad('그 기간에 고른 요일이 없어요');
    }
  } else {
    s.dow = dowList_(a.dow);
    if (!s.dow.length) return bad('요일을 골라 주세요');
    s.nth = nthList_(a.nth);
    s.quiet = !!a.quiet;
    if (a.rest) {
      s.rest = true; s.restFrom = realDate_(a.restFrom); s.restTo = realDate_(a.restTo);
      if ((a.restFrom && !s.restFrom) || (a.restTo && !s.restTo)) return bad('쉬는 날짜가 올바르지 않아요');
      if (s.restFrom && s.restTo && s.restTo < s.restFrom) return bad('쉬는 마지막 날이 첫날보다 빨라요');
    }
  }
  if (!s.start || !s.from || !s.to) return bad('시각을 모두 골라 주세요');
  var A = toMin_(s.from), T = toMin_(s.start), Z = toMin_(s.to);
  if (T < A) T += 1440;
  if (Z <= A) Z += 1440;
  if (T >= Z || Z - A > 720) return bad('출석 받는 시간 안에 시작 시각이 들어가야 해요(최대 12시간)');

  var sh = servicesSheet_(), rows = serviceRows_(sh), at = -1;
  for (var i = 0; i < rows.length; i++) {
    if (s.id && plain_(rows[i][0]) === s.id) { at = i; continue; }
    var o = serviceFromRow_(rows[i]);
    if (!o || o.name !== plain_(s.name) || (o.date || '') !== (s.date || '')) continue;
    if (s.date || o.dow.some(function (d) { return s.dow.indexOf(d) > -1; })) return bad(s.date ? '같은 이름의 예배가 이미 있어요' : '같은 이름의 예배가 그 요일에 이미 있어요');
  }
  if (!s.id) s.id = 's' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  var r = at > -1 ? at + 2 : sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, SERVICE_HEADERS.length).setNumberFormat('@').setValues([serviceToRow_(s)]);
  return json_({ ok: true, id: s.id, services: servicesChanged_() });
}

function serviceDelete_(b) {
  if (pinLock_(devOf_(b))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var id = String(b.id || ''), sh = servicesSheet_(), rows = serviceRows_(sh);
  if (rows.length < 2) return json_({ ok: false, error: '예배가 하나는 있어야 해요' });
  for (var i = rows.length - 1; i >= 0; i--) if (plain_(rows[i][0]) === id) sh.deleteRow(i + 2);
  return json_({ ok: true, services: servicesChanged_() });
}

// ===== 앱 설정 (첫 화면 배너 등) =====
// 시트 「앱설정」 탭에 한 줄이 설정 하나입니다(항목 이름, 값, 수정일). 값은 교인앱이 읽고 쓰는 글이라 시트에서 직접 고치지 않는 편이 좋습니다.
// 이 값은 누구나 앱에서 볼 수 있으니 비밀번호나 개인정보를 넣지 마세요.
var SETTING_SHEET = '앱설정';
function settings_() {
  var hit = null, out = {};
  try { hit = CacheService.getScriptCache().get('settings1'); } catch (e) {}
  if (hit) return JSON.parse(hit);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SETTING_SHEET), n = sh ? sh.getLastRow() - 1 : 0;
  (n > 0 ? sh.getRange(2, 1, n, 2).getDisplayValues() : []).forEach(function (r) {
    if (!/^[a-z][a-z0-9_]{1,19}$/.test(r[0])) return;
    try { out[r[0]] = JSON.parse(r[1]); } catch (e) {}                                             // 잘못 적힌 줄은 건너뜀
  });
  try { CacheService.getScriptCache().put('settings1', JSON.stringify(out), 60); } catch (e) {}
  return out;
}
function settingSave_(b) {
  if (pinLock_(devOf_(b))) return json_({ ok: false, error: '잠시 뒤 다시 시도해 주세요' });
  if (pinRole_(b.pin, b) !== 'pastor') return json_({ ok: false, error: '목회자 PIN이 필요합니다' });
  var key = String(b.key || ''), v = b.value;
  if (!/^[a-z][a-z0-9_]{1,19}$/.test(key)) return json_({ ok: false, error: '설정 이름이 올바르지 않아요' });
  if (!v || typeof v !== 'object') return json_({ ok: false, error: '설정 값이 올바르지 않아요' });
  var text = JSON.stringify(v);
  if (text.length > 8000) return json_({ ok: false, error: '내용이 너무 길어요' });
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SETTING_SHEET), at = 0;
  if (!sh) {
    sh = ss.insertSheet(SETTING_SHEET);
    sh.getRange('A:C').setNumberFormat('@');
    sh.getRange(1, 1, 1, 3).setValues([['항목', '값', '수정일']]).setFontWeight('bold').setBackground('#FFF1CC');
    sh.setFrozenRows(1);
  }
  var n = sh.getLastRow() - 1, keys = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues() : [];
  for (var i = 0; i < keys.length; i++) if (keys[i][0] === key) at = i + 2;
  if (!at && keys.length >= 50) return json_({ ok: false, error: '설정이 너무 많아요' });
  sh.getRange(at || sh.getLastRow() + 1, 1, 1, 3).setNumberFormat('@').setValues([[key, text, today_()]]);
  try { CacheService.getScriptCache().remove('settings1'); } catch (e) {}
  return json_({ ok: true, settings: settings_() });
}
