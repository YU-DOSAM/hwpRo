# hwpRo

HWP/HWPX 문서를 브라우저에서 열고, 고치고, 사무실의 여러 사람이 함께 고치는 앱이다. 엔진은 deepRFP에서 버그를 고친 rhwp 수정본(`app/vendor/rhwp/pkg/`)이고, 편집기는 원본 rhwp-studio(`app/vendor/rhwp/rhwp-studio/`)에 최소한의 연결만 더한 것이다(`app/vendor/rhwp/VENDORED.md`).

- **쓰는 법은 사용 설명서**(`manual/hwpRo-사용-설명서.md`)에 있다. 화면 왼쪽 아래 ⋯ 메뉴의 [사용 설명서], 로그인 화면, 설치한 PC의 시작 메뉴에서도 연다. 화면을 바꾸면 설명서도 함께 고친다.
- 계획은 `docs/plan*.md`, 할 일과 한 일은 `checklist.md`, 결정과 근거는 `context-notes.md`에 있다.
- 이 README는 저장소에서 바로 돌리는 사람(개발·시험)을 위한 것이다.

## 폴더

```
app/        코드 전부 — server, web, e2e, engine(패치), install(설치 파일), scripts, vendor(rhwp), fixtures,
            package.json·설정 파일, backup.bat·clean.bat·reset-master.bat
docs/       계획
manual/     사용 설명서(md)와 그림, 변경사항/(판별 변경사항 md·HTML)
run.bat     저장소에서 바로 돌리기
checklist.md · context-notes.md
```

- 아래 `npm` 명령은 모두 **`app` 폴더에서** 실행한다(`cd app`). 경로도 `app` 기준이다.

## 고객 PC에 깔기 (설치 파일)

```powershell
npm run setup    # 화면 빌드 → 꾸러미(<작업 폴더>\dist\hwpRo) → <작업 폴더>\dist\hwpRo-setup-<판>.exe
npm run package  # 꾸러미만 (설치 파일 없이)
```

- 결과는 저장소(OneDrive) 밖 작업 폴더의 `dist`에 둔다(기본 `D:\work_hwpRo\dist`, `HWPRO_RELEASE_DIR`로 바꿈). 새 판을 만들면 옛 판 설치 파일은 지운다.
- 실제 기관 문서로 하는 시험 자료는 공개 저장소에 넣지 않고 작업 폴더의 `ref\fixtures`에 둔다(`HWPRO_PRIVATE_FIXTURES`로 바꿈). 없으면 그 시험은 건너뛴다.
- 판 번호는 `package.json`의 `version`이다. Inno Setup 6(`%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe`, 다른 곳이면 환경 변수 `HWPRO_ISCC`)과 Node 26 이상(`--build-sea`)이 필요하다.
- 판별 변경사항은 `manual/변경사항/hwpRo.md`에 적는다. 고칠 때마다 맨 위 「## 다음 판」에 쓰고, 판을 올릴 때 그 제목을 「## 1.0.N (날짜)」로 바꾼다(안 바꾸면 `npm run setup`이 멈춘다). HTML은 `npm run changes`로 만든다.
- 꾸러미의 서버는 exe 하나(`hwpRo.exe`, Node 단일 실행 파일)라 고객 PC에 Node가 필요 없다. 들머리는 `server/src/entry.ts`다. `--open`(기본: 켜고 브라우저)·`--start`(창 없이 켜기)·`--stop`·`--serve`(서버 자체)·`--backup`·`--clean`·`--reset-master`. 설정은 곁의 `settings.json`(설치 파일이 쓴다).
- 아이콘은 `install/icon/hwpRo.svg`가 원본이다. 바꿨으면 `node install/make-icon.mjs`로 `hwpRo.ico`를 다시 만든다(exe·설치 파일·바로가기에 들어간다). 화면 탭 아이콘은 `web/public/favicon.svg`(같은 그림).
- 설치 파일이 하는 일은 `install/hwpRo.iss` 머리말과 사용 설명서 2장에 있다. 설치 파일은 서명하지 않아 받은 PC에서 "Windows의 PC 보호" 경고가 뜰 수 있다([추가 정보] › [실행]).

## 저장소에서 바로 돌리기 (run.bat)

탐색기에서 `run.bat`을 더블클릭한다.

1. `git pull`로 최신 코드를 받는다. run.bat 자신이 바뀌었으면 새 run.bat으로 다시 시작한다.
2. 의존성 파일(`package-lock.json`)이 바뀌었거나 처음이면 설치한다.
3. 켜져 있는 hwpRo 서버가 있으면 끄고, 소스가 바뀌었을 때만 빌드한다(무조건 다시 빌드하려면 환경 변수 `HWPRO_FORCE_BUILD=1`).
4. "hwpRo 서버" 창을 띄우고 브라우저로 `http://127.0.0.1:8787`을 연다. 끌 때는 그 창을 닫는다.

- 작업 폴더는 `D:\work_hwpRo\data`(문서는 그 안의 `hwpRo-docs`)다. `data` 폴더가 없으면 `D:\work_hwpRo` 바로 아래를 쓴다. 다른 곳을 쓰려면 환경 변수 `HWPRO_WORK_DIR`. 문서 폴더가 비어 있으면 시험용 샘플 3개를 `samples`에 넣어 준다.
- 개발 PC의 `D:\work_hwpRo`는 `data`(서버 자료)·`dist`(설치 파일)·`src\engine`(엔진 소스와 빌드)·`tools`(시험용 브라우저)·`ref`(시험 자료 `fixtures`와 받은 견본)·`deck`(소개서)·`backup`(옛 이력 묶음)으로 나눈다.
- 회원 출입구(포트 8788)가 함께 열린다. 끄려면 환경 변수 `HWPRO_LAN_PORT=off`. 처음 켤 때 Windows 방화벽 창이 뜨면 "개인 네트워크"에 체크하고 [액세스 허용]을 누른다.
- 켤 때마다 Node.js가 보안 결함이 고쳐진 판인지 확인한다. 낮으면 경고하고 키를 눌러야 이어 간다. 업데이트는 관리자 명령 창에서 `winget upgrade OpenJS.NodeJS.LTS`.
- 관리 명령은 `app` 폴더의 `backup.bat`(지금 백업)·`clean.bat`(작업 폴더 정리)·`reset-master.bat`(마스터 비밀번호 재설정)이다. 작업 폴더에서 바로 정리하려면 `app/scripts/clean-work.bat`을 작업 폴더(`D:\work_hwpRo`)에 복사해 두고 더블클릭한다(같은 정리 규칙, 저장소 위치가 다르면 환경 변수 `HWPRO_REPO`). 하는 일은 사용 설명서 8장과 같고, reset-master 뒤에는 run.bat으로 다시 켠다.
- 같은 PC에서 회원 화면을 시험하려면 크롬의 **다른 프로필**(또는 시크릿 창)로 `http://127.0.0.1:8788`을 연다. 같은 프로필이면 로그인 쿠키를 함께 써서 마스터 로그인이 풀린다.
- 설치판과 run.bat을 한 PC에서 함께 켜면 포트(8787·8788)가 겹친다. 하나만 켜거나, 설치할 때 포트를 바꾼다.

## 쓰기 (PowerShell)

Node.js 22.18 이상이 필요하다(권장 24, 설치 파일을 만들려면 26).

```powershell
npm install      # 처음 한 번, 또는 package.json이 바뀌었을 때 (편집기 의존성까지 함께 설치)
npm start        # 화면을 빌드하고 서버를 켠다 → 브라우저로 http://127.0.0.1:8787 (회원 출입구는 기본으로 꺼짐, $env:HWPRO_LAN_PORT="8788"로 켠다)
```

`npm`을 실행했을 때 "스크립트를 실행할 수 없으므로" 오류가 나면 `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`를 한 번 실행한다.

## 개발

```powershell
npm run server   # 터미널 1: 서버 (8787)
npm run dev      # 터미널 2: 웹 셸 개발 서버 (5173). 파일 API와 편집기는 8787에서 받는다
```

- 사용 설명서는 `npm run build:web`이 `dist/web/manual.html` 한 장과 곁의 그림(`manual-img/`)으로 만든다(`scripts/build-manual.mjs`, `scripts/md-to-html.mjs`). 그림은 `npm run manual:shots`가 시험 서버로 찍어 맨 위 `manual/images`에 둔다 — 화면을 바꾸면 다시 찍는다.
- 엔진 패치는 `engine/`과 `scripts/build-engine*.sh`, 편집기에 더한 것은 `vendor/rhwp/VENDORED.md`에 있다.

## 테스트

```powershell
npm run typecheck    # 타입 검사
npm test             # 단위 테스트 (엔진, 경로 검사, 저장 안전, API, 자동 저장, 동시 편집, 저장 왕복 충실도)
npx playwright install chromium   # E2E용 브라우저, 처음 한 번
npm run test:e2e     # 실제 서버와 편집기로 하는 E2E (설치된 크롬으로: $env:HWPRO_E2E_CHANNEL="chrome")
```
