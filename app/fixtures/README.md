# 테스트 문서

`samples/`의 HWP/HWPX 파일은 원본 rhwp 저장소(edwardkim/rhwp, MIT)의 `samples/`에서 가져왔다. 기준 커밋은 `1a76570`(v0.8.7)이다. `broken.hwp`만 직접 만든 잘못된 파일이다.

| 파일 | 쪽 수 | 용도 |
|---|---|---|
| `253E164F57A1BC6934-empty.hwp` | 2 | 내용이 거의 없는 문서 |
| `HWP5-nopassword-123456.hwp` | 24 | 일반 HWP 5.0 |
| `HWP5-nopassword-123456.hwpx` | 24 | 위 문서의 HWPX판. 엔진 패치 0032 전에는 23쪽이었다(문단 아래 간격이 빠짐) |
| `HWP5-password-123456.hwpx` | 24 | 암호 문서 (비밀번호 `123456`). 엔진 패치 0032 전에는 23쪽 |
| `SO-SUEOP.hwp` / `.hwpx` | 46 | 긴 문서 |
| `hwp3-ellipse-empty-textbox.hwp` | 1 | HWP3. 글상자가 딸린 타원. 엔진 패치 0048 전에는 HWP 로 저장하면 한/글이 열지 못했다 |
| `footnote-01.hwp` | 6 | 각주. E2E 테스트에 쓴다 |
| `biz_plan.hwp` | 6 | 표지 2쪽(1·2) 뒤 본문을 1쪽부터 다시 매긴 문서. 찾아가기(Alt+G) 표시 쪽 번호 시험. 원본 rhwp 저장소 `samples/biz_plan.hwp` |
| `test-image.hwp` | 5 | 첫 쪽에 위아래 어울림으로 떠 있는 그림. 보기 전용에서 그림을 끌어도 움직이지 않는지 시험. 원본 rhwp 저장소 `samples/test-image.hwp` |
| `hwp-img-001.hwp` | 1 | 그림 |
| `tac-under-table.hwp` | 41 | 첫 쪽에 제목·2×2 표·그 아래 글자처럼 취급한 그림과 글, 뒤로 빈 쪽 40개. 30쪽이 넘어야 편집기가 글자 입력 때 그 쪽만 다시 그린다. 엔진 API로 만들었다(빈 문서 → 표 → 그림 넣기·글자처럼 취급 → 쪽 나눔 40번). 큰 문서에서 그림 앞에 글자를 넣었을 때 편집 화면이 그림을 옮기는지 시험 |
| `group-textbox.hwp` | 7 | `footnote-01.hwp` 문단 3에 한컴 제목 모양 묶음(테두리 상자 + '시스템 현황' 글상자, 글자처럼 취급)을 붙여 저장한 것. 한컴 클립보드 모양을 흉내 낸 HTML을 hwpRo 붙여넣기로 넣었다(실제 기관 문서 아님). 묶음 안 글상자를 눌러 고치는 E2E(manual-checks 69)에 쓴다 |
| `broken.hwp` | — | HWP가 아닌 파일 (오류 처리 확인) |
| `issue7333-footer-picture.hwp` | 50 | 꼬리말 문단에 떠 있는 그림과 쪽 번호가 함께 있다. 원본 커밋 `c84a8f8e1`의 `samples/issue7333/aaaaaa.hwp` |
| `hml-aligns.hml` | 1 | 한컴 XML(HML/HWPML) 문서. 원본 커밋 `40cecb82f`의 `samples/hml/aligns.hml`. E2E에서 이름을 `.hwp`로 바꿔 "이름은 .hwp인데 내용은 HML"인 문서를 흉내 낸다 (사용자 보고 2026-10-28). 바이트가 바뀌지 않게 `.gitattributes`에서 binary로 둔다 |
| `hml-law-center-like.hml` | 2 | 법제처 배포 HML 고시 문서와 같은 구조(목차 → 구역 정의+글 뒤 QR 그림 → 머리말 표·꼬리말 표(로고 그림, "- 쪽 / 전체 -") → 본문, 그림 데이터는 TAIL에 Base64)를 `formatting_table.hml` 위에 만든 것. 실제 기관 문서는 넣지 않는다. 엔진 테스트 `hwpro_hml_header_footer_picture.rs`와 같은 구조다 |
| `exam_science.hwp` | 4 | 시험지. 구역 끝에 바탕쪽 4개(마지막 쪽·임의 쪽). 고쳐 저장해도 바탕쪽이 빠지지 않는지 시험(엔진 패치 0039, `save-keep.test.ts`). 원본 rhwp 저장소 `samples/exam_science.hwp` |
| `issue5169_viewtext_changetracking.hwp` | 18 | 한/글 변경 추적이 켜진 문서(파일 머리 비트 14). 읽기 전용으로 열고 저장을 막는지 시험(`cfb.test.ts`·`files.test.ts`·E2E). 원본 rhwp 저장소 `samples/issue5169_viewtext_changetracking.hwp` |
| `issue5169_changetracking.hwpx` | 18 | 위 문서의 사본을 한/글 2024 로 HWPX 저장한 것(변경 기록 229개, 넣기·지우기 표시). HWPX 변경 기록 판별·읽기 전용 시험(`hwpx.test.ts`·`files.test.ts`·E2E). 한/글은 6쪽으로 보인다(지운 글 숨김) |
| `eq-002.hwp` | 1 | 구역 첫 문단이 구역·단 정의 뒤 자동번호로 시작한다. 고쳐 저장해도 번호 뒤 공백이 늘지 않는지 시험(엔진 패치 0038). 원본 rhwp 저장소 `samples/eq-002.hwp` |

| `trackchange-on-norecord.hwp` | 1 | `eq-002.hwp`의 DocInfo 변경 추적 설정을 56→57(켜짐)로 바꾼 것. 변경 기록은 없다. 다시 압축해 뒤를 0으로 채워 스트림 길이를 맞췄다. 켜짐 판별·알림 시험(`cfb.test.ts`·`files.test.ts`) |
| `trackchange-on-norecord.hwpx` | 24 | `HWP5-nopassword-123456.hwpx` 머리의 `trackchageConfig flags`를 56→57로 바꾼 것. 켜짐 판별·알림 시험(`hwpx.test.ts`·`files.test.ts`·E2E) |
| `topbottom-pile.hwpx` | 2 | `HWP5-nopassword-123456.hwpx`의 그림 하나로 만든 문서. 한 문단에 겹치지 않기 위아래 어울림 그림 120장(한 줄 3장 × 40줄, 줄 첫 그림 세로 위치 0, 나머지 -그림 높이). 한/글 2024 는 1쪽 25줄·2쪽 15줄로 놓는다. 엔진 패치 0040 회귀(`topbottom-pile.test.ts`) |
| `beside-table-text.hwpx` | 4 | 시험용으로 만든 글과 표만 든 문서를 한/글 2024 로 저장한 것. 옆으로 글이 흐르는 표가 문단 앞, 끝, 빈 문단에 붙어 있다. 엔진 패치 0070 회귀(`beside-table.test.ts`) |

실제 기관 문서는 여기에 넣지 않는다.
