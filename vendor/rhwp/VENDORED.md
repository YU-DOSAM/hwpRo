# vendor/rhwp

원본 rhwp 저장소(edwardkim/rhwp, MIT)의 일부를 같은 상대 경로로 가져왔다. 그래서 studio 빌드 설정(`rhwp-studio/vite.config.ts`의 `../pkg` 등)을 고치지 않고 그대로 쓴다.

| 경로 | 출처 | 비고 |
|---|---|---|
| `pkg/` | deepRFP 수정본 빌드 (`deepRFP\rhwp\`) | 원본 `f1f9c6ae5`에 사용자 커밋 131개를 더한 엔진. 정확한 빌드 커밋은 모른다 (`context-notes.md` 참고). 해시는 `server/test/vendor.test.ts`에 있다 |
| `rhwp-studio/` | 원본 `f1f9c6ae5` | `e2e/`, `tests/`, `public/samples/`, `cdp_screenshot.cjs`, `hwpctl-test.html`은 뺐다 |
| `rhwp-studio/public/fonts/` | 원본 `f1f9c6ae5`의 `assets/fonts/` | 원본에서는 `../../assets/fonts`로 가는 심볼릭 링크다. Windows git은 심볼릭 링크를 글자 파일로 받으므로 실제 폴더로 바꿨다 |
| `npm/editor/` | 원본 `f1f9c6ae5` | 호스트용 SDK (`@rhwp/editor`). `tests/`는 뺐다 |
| `LICENSE`, `THIRD_PARTY_LICENSES.md` | 원본 `f1f9c6ae5` | |

### hwpRo가 고친 원본 파일

| 파일 | 고친 내용 | 이유 |
|---|---|---|
| `rhwp-studio/src/command/commands/file.ts` | 인쇄 문서를 만든 뒤 `usePrintFontsLikeEditor()`를 부른다. 편집기의 @font-face 목록(`#rhwp-web-font-faces`)을 옮기고, SVG `<text>`의 글꼴 이름을 편집기와 같은 `fontFamilyChainForDisplay`로 바꾼다. 무거운 글꼴이라 엔진이 굵기 힌트만 붙인 글자(`data-weight-hint`, 엔진 패치 0013)는 굵기를 뺀다 | 인쇄 미리보기가 편집기와 다른 글꼴(PC 글꼴)로 그려 따옴표·하이픈이 겹치고 굵기가 달랐다 (사용자 보고 2026-10-27, hwp-img-001.hwp) |
| `rhwp-studio/src/document-agent/controller.ts`, `types.ts` | 문서 상태(`getDocumentState`)가 원래 형식이 HML이면 `format: 'hml'`을 알려 준다(지문은 HWP 직렬화). 문서 편집 명령(apply/revert)은 앞에서 `currentFormat()`으로 여전히 HWP/HWPX만 받는다 | 이름은 .hwp인데 내용이 HML인 문서가 "document agent는 HWP/HWPX만 지원합니다: hml"로 열리지 않았다 (사용자 보고 2026-10-28) |
| `npm/editor/document-agent-contract.js`, `index.d.ts` | 문서 상태 검사가 `hml`도 받는다 | 위와 같음 |
| `rhwp-studio/src/ui/hml-import-warning-message.ts` | HML로 저장할 수 없는 문서를 열 때 알림에서 "HWP 또는 HWPX로 저장하세요"를 뺀다 | hwpRo는 자동으로 HWP로 저장하고 위쪽 알림줄이 그렇게 알린다. 두 안내가 달라 헷갈렸다 (사용자 결정 2026-10-29) |
| `rhwp-studio/src/core/hwpro-op-log.ts`(새 파일), `main.ts`, `document-agent/controller.ts` | 함께 보기(P4a): WasmBridge 원형의 메서드를 감싸 문서를 고치는 바깥 호출을 기록하고(`rhwpStudio.setOpRecording`·`takeOps`), 받은 기록을 같은 순서로 다시 한 뒤 보이는 쪽만 다시 그린다(`applyOps`). 내보내기+기록 비우기를 한 번에(`snapshotForShare`), 저장 때 찍은 캐럿(`lastExportCaret`)과 그 캐럿으로 내보내기(`exportForCheck`, 어긋남 검사), 지문 계산 없는 변경 번호(`changeState`, 컨트롤러 `getChangeState`). 조회·화면 설정·되돌리기용 저장은 기록하지 않고, 스냅샷 복원·엔진 직접 대여·옮길 수 없는 인자가 끼면 그 묶음을 unsafe로 표시한다 | 문서 전체 대신 고친 내용만 주고받기 (사용자 결정 2026-11-03, P4a) |
| `rhwp-studio/src/engine/input-handler.ts`, `main.ts`, `style.css` | 보기 전용 스위치 `window.rhwpStudio.setViewOnly(on)`: 클릭으로 시작된 개체 끌기(그림·도형 이동·크기·회전, 선 끝점, 표 이동·테두리)를 바로 거두고, 캐럿·한글 조합 표시를 숨긴다(`body.hwpro-view-only`). 글자 선택·복사는 그대로 | 함께 보기에서 편집권이 없는 사람이 그림을 끌면 자기 화면에서만 움직였고, 캐럿이 보였다 (사용자와 정한 다듬기 2026-11-03) |
| `rhwp-studio/src/ui/goto-dialog.ts` | 찾아가기(Alt+G) 쪽 탭에 "문서에 표시된 쪽 번호로 찾기"(기본 켬, 브라우저에 기억)를 둔다. 켜면 문서에 찍힌 번호로 찾고, 같은 번호가 여러 번 나오면 가장 긴 번호 흐름(대개 본문)의 쪽으로 간다. 끄면 원래 rhwp처럼 앞에서부터 n번째 쪽 | 상태 표시줄은 표시 번호를 보이는데(rhwp #5749) 찾아가기는 순서를 써서, 1을 넣으면 표지로 갔다. deepRFP 방식을 따르되 원래 방식도 고를 수 있게 (사용자 요청 2026-11-03) |
| `rhwp-studio/src/main.ts`, `view/canvas-view.ts`, `engine/input-handler.ts` | `window.rhwpStudio.replaceDocumentInPlace(bytes, name)`: 같은 문서의 새 판을 화면을 비우지 않고 갈아 끼운다(빈 쪽·진행률·스크롤 맨 위·안내창·최근 문서·자동 저장 초안 없이, 보이는 쪽만 다시 그림). 캐럿은 문서 처음에 두되 화면은 옮기지 않는다. `goto-page-number.ts`는 찾아가기 쪽 고르기 규칙 | 함께 보기에서 보는 사람 화면이 사본을 받을 때마다 통째로 다시 열려 깜빡였다. 측정: 종전 갱신마다 쪽 그림이 없는 프레임 72개(약 1.2초) → 0개 (사용자 보고 2026-11-03) |
| `rhwp-studio/src/view/page-renderer.ts` | 글자 입력 때 다시 쓰는 본문 그림 층(DOM)의 재사용 열쇠에 그림 자리(bbox·자르기·회전 등)를 넣는다. 자리가 바뀌면 층을 새로 만든다 | 30쪽이 넘는 문서는 글자 입력 때 그 쪽만 다시 그리며 그림 층을 다시 쓴다. 글자처럼 취급한 그림 앞에 글자를 넣으면 그림 자리가 바뀌는데, 열쇠가 쪽·배율·층 요약만 봐서 편집 화면에 그림이 옛 자리에 남았다(보는 쪽은 쪽 전체를 다시 그려 맞았다). 사용자 보고 2026-11-03 |
| `rhwp-studio/src/style.css` | `#studio-root { overflow: clip; }`: 편집기 틀 밖으로 넘친 것을 잘라 낸다 | 상태 표시줄 단추가 표시줄 안쪽보다 1~1.5px 커서(넓은 창 24px/21px, 좁은 창 32px/31px) 편집기 문서 전체가 그만큼 스크롤됐다. Windows에서는 편집기 오른쪽에 바깥 스크롤바가 하나 더 생기고, 밀리면 위 줄자가 잘려 보였다 (사용자 보고 2026-11-03) |
| `rhwp-studio/src/engine/input-handler.ts` | 사후 기록(`executeOperation` kind 'record')에서 `document-mutated`를 알린다 | 그림·도형 끌어 옮기기·크기·회전처럼 끄는 동안 문서를 바로 고치고 끝에 기록만 남기는 편집이, '문서가 바뀌었다'를 알리지 않아 자동 저장도 함께 보기도 몰랐다. 그림을 옮긴 것이 저장되지 않고 보는 쪽에 가지 않았다 (사용자 보고 2026-11-04) |
| `rhwp-studio/src/engine/hwpro-paste-html.ts`(새 파일), `engine/input-handler-keyboard.ts` | 다른 프로그램에서 복사한 HTML을 붙이기 전에 꾸밈(`<style>`)·스크립트·`<head>`·오피스 XML·주석(조건부 주석, 한컴 `[data-hwpjson]` 포함, 조각 표시는 남김)을 걷어 낸다. 한컴 HTML은 file: 그림 자리에 표시 글자를 넣어 표·글자를 엔진에 넘긴 뒤, hwpjson(cs: 개체 배치, bidt: 그림 데이터)대로 표의 배치를 맞추고 칸 안 문단에 그림을 넣어 원래 배치로 맞춘다(엔진 insertPicture 는 칸 안 문단에 넣지 못해 임시 문단 그림을 엔진 안 클립보드로 옮긴다). 칸 안에 붙이면 엔진이 표를 글자로 풀므로, 자리 표시에서 칸 문단을 나눠 그림만 든 문단에 글자처럼 취급으로 넣고 알린다. 칸 테두리·배경과 그림 설명 글도 hwpjson 값으로 맞춘다. data: 그림만 있으면 그림으로 붙인다 | 엔진이 `<style>` 안의 꾸밈 정보를 글자로 넣어, 한컴에서 표·그림을 복사해 붙이면 `v\:* {behavior:url(#default#vml);}` 같은 줄만 들어갔다 (사용자 보고 2026-11-04). 한컴 HTML의 그림은 file: 주소이고 데이터는 수백 KB의 hwpjson 주석 안에 있어 엔진 한도(400KB)를 넘었다 (실제 클립보드 2026-11-05) |

## 규칙
- 이 폴더의 원본 파일은 고치지 않는다. 고쳐야 하면 이 표에 이유와 함께 기록한다.
- 사용자의 수정 커밋은 `rhwp-studio`를 건드리지 않았다 (`rhwp-shared/security/`만 바뀜).

## 갱신 방법
원본 저장소를 받은 뒤, 위 표의 경로를 새 커밋 기준으로 다시 복사한다. 그리고 표의 커밋 번호를 바꾼다.
| `rhwp-studio/src/core/wasm-bridge.ts`, `core/mutation-method-registry.ts` | `getTablePropertiesByPath`·`setTablePropertiesByPath`(엔진 패치 0023)를 잇고, 고치는 메서드 목록에 올린다 | 한컴 표째 붙여넣기에서 붙인 표의 속성을 칸 경로로 맞춘다 (2026-11-05) |
| `rhwp-studio/src/core/hwpro-op-log.ts`, `main.ts`, `engine/input-handler.ts`, `engine/caret-renderer.ts` | 동시 편집(P4b): 편집 기록에 편집마다 바뀐 본문 문단 수(`d`)와 공용 목록 번호를 돌려주는 호출의 반환값(`r`, 다시 할 때 다르면 실패)을 남긴다. `rhwpStudio.rebase`(확정 상태 저장본으로 되돌려 서버 순서 편집 → 새 저장본 → 내 대기 편집, 기록은 잠시 끔, 한 번만 다시 그림)·`saveSnapshot`·`discardSnapshot`, 캐럿 본문 문단(`caret`·`position`·`moveCaret`), 다른 편집자 이름표(`setPeers`, 문단 첫 줄 왼쪽, 줌에 맞춰 다시 그림), 되돌리기 기록 비우기(`clearHistory`), 다른 편집자가 있을 때 문서 전체 되돌리기(스냅샷) 되돌리기·다시 하기 막기(`setBlockSnapshotUndo`, 알림) | 여러 사람이 서로 다른 문단을 동시에 고치기 (사용자 결정 2026-11-11, `docs/plan-p4b.md`) |
| `rhwp-studio/src/core/hwpro-op-log.ts`, `engine/input-handler.ts` | 동시 편집 칸 단위 잠금(2026-11-25): 캐럿 자리에 표 칸(맨 바깥 표의 개체·칸)·본문 글자 표시(`hwproCaret`의 `cell`·`text`), 본문 글자 지우기가 개체를 안 지우면 기록에 `t`, 다른 편집자 이름표가 칸이면 칸 테두리를 두르고 칸 안 오른쪽 위에(`getTableCellBboxes`, 여러 쪽에 걸친 칸은 쪽마다) | 같은 표의 다른 칸·표 제목을 함께 고치기 (사용자 보고 2026-11-25) |
| `rhwp-studio/src/engine/input-handler.ts`, `main.ts` | 화면 현대화(2026-11-26): 함께 보는 사람의 편집 위치를 셸에 보이려고 `rhwpStudio.pageOf`(본문 문단·표 칸이 몇째 쪽)·`reveal`(그 자리로 스크롤, 내 캐럿은 그대로)을 더함. 편집기 화면은 그대로 | 왼쪽 패널 '8쪽 편집'·누르면 그 자리로 (사용자 결정 2026-11-26) |
| `rhwp-studio/src/main.ts` | `rhwpStudio.setTheme(mode)`: 편집기에 있는 테마(시스템·밝게·어둡게)를 바깥에서 바꾼다(보기 메뉴 표시·theme-changed 알림 포함) | hwpRo 화면 색 고르기에 편집기 둘레를 맞춤 (사용자 요청 2026-11-26) |
