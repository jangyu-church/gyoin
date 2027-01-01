/*
 * 장유중앙교회 교인앱 설정 (여기만 고치면 됩니다)
 * - GAS_URL     : 구글 Apps Script 웹앱 배포 주소 (…/exec). 배포 후 여기에 붙여 넣으세요.
 *                 비어 있으면 '연습 모드'로 동작합니다(구글 시트에 저장되지 않음).
 * - 사역자·목회자 PIN은 이 파일에 적지 않습니다. 구글 시트 메뉴 「교인앱 관리」에서 정하고 서버(Apps Script)만 확인합니다. GUIDE.md.
 * - MOKJANGS    : 처음 등록할 때 고르는 소속 목록 (목장 + 교역자)
 * - LOCATIONS   : QR의 loc 값 → 화면에 보일 이름
 * - SERVICES    : 기본 예배 시간표. 인터넷이 안 되거나 시트를 못 읽을 때만 씁니다.
 *                 실제 시간표는 출석 시트의 「예배시간」 탭이고, 앱의 사역자·목자 탭(목회자 PIN) → "예배 시간"에서 고칩니다.
 */
window.JJC_CONFIG = {
  CHURCH_NAME: "장유중앙교회",
  GREETING_SUNDAY: "오늘도 은혜로운 예배 되세요!",      // 주일에 보이는 인사 멘트 (여기만 고치면 바뀝니다)
  GREETING_WEEKDAY: "오늘도 주님 안에서 평안하세요.",   // 평일·토요일에 보이는 인사 멘트
  CARD_VERIFY: true,    // 교인 카드 "교회 확인" 기능. 준비되면 true 로 바꾸고 올리면 켜집니다.
  CARDS_LOOKUP: true,   // 교적부(memberCards)에서 내 이름·사진 불러오기 (읽기 전용)
  FIREBASE_CARDS: {     // 웹에 공개되는 값 (교적부와 같은 프로젝트). 보안 규칙은 파이어베이스 콘솔에서 관리합니다.
    apiKey: "AIzaSyBYm3i5AjPnpjUMOLByKuUCK_yHHCja0-8",
    authDomain: "pastoral-compass-plan.firebaseapp.com",
    projectId: "pastoral-compass-plan",
    storageBucket: "pastoral-compass-plan.firebasestorage.app",
    messagingSenderId: "842426448257",
    appId: "1:842426448257:web:f8ed6c0d926ef7770c5080"
  },
  // 앱 확인(App Check) reCAPTCHA Enterprise 사이트 키(공개용). 교적부 카드를 찾을 때만 씁니다. 비우면 붙이지 않습니다.
  APP_CHECK_KEY: "6LcfSEAuAAAAAFmP_VH-IMcJgpjLBDhgWrkX817-",
  /* 목회일정 앱(plan)의 웹 앱 주소. 그 앱의 「교인앱에 보이기」에서 고른 일정만 첫 화면에 나옵니다. 비워 두면 아무것도 나오지 않습니다 */
  PLAN_URL: "https://script.google.com/macros/s/AKfycbxRhhMUDG-3drksqCBlFc7meBKkWgLUs-hNYtP5t_zgB01VjYF-sRLOUZOr1COfqL7W/exec",
  GAS_URL: "https://script.google.com/macros/s/AKfycbzm9LqE1AGsBaopu6V5p6WCoZ71lAmhI1rv198XVHU11eBP-QzJxHPxM1C9L2hceGYsUA/exec",
  // 목장 관리 앱(목자 앱) 웹앱 주소: 우리 목장 출석 체크가 여기에 저장합니다. mokja/index.html 의 EXEC 와 같은 주소
  MOKJA_URL: "https://script.google.com/macros/s/AKfycbyFewlUoSqurkr1unjibwqYW4K096tpwUc8uaX1-Hf8g3phRCXhPDRHcjFMeDQW-WA2/exec",
  // 내 정보에서 고르는 직분 목록 (안 골라도 됩니다. 고른 직분은 그 폰에만 저장되고 이름 옆 괄호에 보입니다)
  DUTIES: ["목사", "강도사", "전도사", "장로", "안수집사", "권사", "집사"],
  MOKJANGS: [
    "충성목장", "사랑목장", "소망목장", "감사목장", "은혜목장",
    "향기목장", "평안목장", "청년목장", "VIP목장",
    "교역자"
  ],
  LOCATIONS: {
    main_hall: "은혜홀",
    faith_hall: "믿음홀"
  },
  // 첫 화면 배너의 예비 값. 진짜 값은 앱의 사역자·목자 탭(목회자 PIN) → "첫 화면 배너"에서 고르고 출석 시트의 「앱설정」 탭에 저장됩니다.
  // null 이면 「다음 예배」. 예: { pick: "ev1", events: [{ id: "ev1", name: "행사 이름", date: "2027-01-31", start: "10:40", place: "은혜홀" }] }
  BANNER: null,
  /* 매달 첫 주일은 1부·2부를 합쳐 연합예배로 드립니다. 시간표의 1부·2부가 「매주」로 되어 있어도 첫 주일에는 이 예배 하나로 안내합니다.
   * from~to 는 출석 받는 시간(다음 세대가 아침 일찍 찍는 것까지), 시작 시각과 장소는 2부를 따릅니다. 쓰지 않으려면 null
   * dates: 첫 주일이 아니어도 온 세대가 함께 드리는 절기(날짜: 이름). 해마다 여기에 더해 주세요. 설 주일(2027-02-07)은 첫 주일이라 적지 않아도 됩니다 */
  JOINT: {
    name: "온세대연합예배", split: ["sun1", "sun2"], like: "sun2", from: "08:00", to: "13:00",
    dates: { "2027-03-28": "부활주일", "2027-05-16": "성령강림주일", "2027-11-21": "추수감사주일" }
  },
  SERVICES: [      // dow: 0=주일 1=월 … 6=토, start=시작, from~to=출석 받는 시간, rest: true=방학 중, quiet: true=첫 화면 「다음 예배」에 안내 안 함(출석은 받음), nth: [1]=매월 첫째(9=마지막)
    { id: "sun1", name: "주일 1부",      dow: [0],                start: "08:50", from: "08:00", to: "10:15", place: "은혜홀" },
    { id: "sun2", name: "주일 2부",      dow: [0],                start: "10:45", from: "10:15", to: "13:00", place: "은혜홀" },
    { id: "sun3", name: "주일 오후찬양", dow: [0],                start: "14:00", from: "13:00", to: "16:00", place: "은혜홀" },
    { id: "wed",  name: "수요예배",      dow: [3],                start: "19:30", from: "18:30", to: "21:30", place: "은혜홀" },
    { id: "fri",  name: "금향로기도회",  dow: [5],                start: "21:00", from: "20:00", to: "24:00", place: "은혜홀", rest: true },
    { id: "dawn", name: "새벽기도회",    dow: [1, 2, 3, 4, 5],    start: "05:30", from: "04:30", to: "07:00", place: "믿음홀", quiet: true },
    { id: "updream", name: "업드림기도회", dow: [6], nth: [1],      start: "06:00", from: "05:00", to: "08:00", place: "" }
  ]
};
