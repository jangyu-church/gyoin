# 장유중앙교회 교인앱

폰 홈 화면의 아이콘 하나로 QR 출석, 모바일 주보, 말씀 자료실, 교회 앱을 여는 성도용 웹앱입니다. 빌드 과정 없이 파일을 그대로 GitHub Pages에 올립니다.

| 파일 | 하는 일 |
|---|---|
| `config.js` | 예배 시간표, 인사말, 목장 목록, 서버 주소 |
| `apps.json` | 홈과 사역자 탭에 보이는 앱 목록 |
| `index.html` · `app.css` · `app.js` | 화면과 동작 |
| `phonebook.js` · `mokcheck.js` | 교인 전화번호 찾기 · 우리 목장 출석 체크 |
| `sw.js` | 인터넷이 느리거나 끊겨도 열리게 하는 저장본 |
| `apps-script/Code.gs` | 출석 시트 서버 코드 (예전 교인앱과 함께 쓰는 같은 코드) |
| `tools/qr-poster.html` | 예배실 QR 포스터 만들기 |

운영 방법은 [GUIDE.md](GUIDE.md)에 있습니다.
