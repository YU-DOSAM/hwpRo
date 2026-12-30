# 엔진 조사 도구 (네이티브 예제)

엔진을 고칠 때 쪽 수·줄 위치가 한컴과 맞는지 재는 도구다. `D:\work_hwpRo\src\engine` 의 `examples/` 에 복사해 네이티브로 빌드한다(첫 빌드 약 12분, 그 뒤 예제만 2분 안팎).

```bash
source engine/tools/cargoenv.sh
cp engine/tools/hwpro_*.rs /d/work_hwpRo/src/engine/examples/
cd /d/work_hwpRo/src/engine
cargo +1.93.1 build --release --example hwpro_oracle --example hwpro_seg --example hwpro_pages --example hwpro_drift --locked
```

| 도구 | 하는 일 |
|---|---|
| `hwpro_oracle` | 엔진 저장소의 한글 정답지 쪽 수 표(`tests/fixtures/oracle_page_count_baseline.tsv`)의 문서마다 지금 쪽 수를 찍는다. 인자로 확장자(`hwpx`, `.hwp`)를 주면 거른다. 고치기 전후 결과를 `join` 으로 견준다(패치 0032: HWPX 212건 195→197) |
| `hwpro_seg` | 문단별 저장 줄 정보(파서 직후 `RAW`와 문서 만든 뒤), 문단 모양 간격, 출처 판별, 합성된 문단 번호 |
| `hwpro_pages` | 쪽마다 첫 본문 문단 번호 (저장 쪽 나눔과 대조) |
| `hwpro_ys` | 쪽 하나의 본문 문단 첫 줄 y 와 앞 문단과의 차이 |
| `hwpro_drift` | 쪽마다 (그린 y − 저장 vpos) 가 같은 쪽 안에서 벌어진 폭을 재 한컴 저장 배치와 얼마나 어긋나는지 센다(`DRIFT_VERBOSE=1` 이면 쪽별). 여러 파일을 한 번에 받는다 |
| `hwpro_cells` | 쪽 하나에서 본문 문단 하나의 글 줄 y 와 그 문단 표 칸 글자 y 범위 |
| `hwpro_items` | 쪽 하나의 조판 항목 목록(`dump_page_items`) |
| `hwpro_ctrls` | 문단 하나의 표 공통 속성(세로 offset·겹침 허용·글 배치)과 저장 줄 정보 |
| `hwpro_svg` | 쪽 하나를 SVG 로 내보낸다(wasm 빌드 없이 그림으로 확인) |
| `hwpro_find` | 글로 문단을 찾아(표 칸·글상자 안까지) 글자 수·글자 위치·컨트롤·고아 종료 마커·저장 줄 정보를 찍는다. `export`(고치지 않고 저장)·`edit`(본문 16번 문단, `HWPRO_EDIT_PARA` 로 바꿈, 앞에 글자 하나 넣고 저장) 결과와 견준다 |
| `hwpro_rt` | 문서 목록의 HWP·HWPX 마다 한 곳을 고쳐(`insert`·`delete`·`split`·`cell`) 원래 형식으로 저장한 뒤, 고치지 않은 문단의 글자 수·글자 위치·글자 모양 경계·컨트롤·필드·줄 정보가 바뀐 곳을 센다. HWP3 은 건너뛴다(알려진 한계). `HWPRO_RT_OUT=<폴더>` 면 저장본을 남긴다(한/글로 쪽 수 견주기) |
| `hwpro_save` | 문서를 열어 그대로 HWP(HWPX)로 저장한다. 문단 번호를 주면 그 문단 끝에 한 글자를 넣었다 지운 뒤 저장한다. HWP3 저장본을 한/글로 확인할 때 쓴다 |
| `hwpro_where` | 본문 문단마다 시작하는 쪽을 `문단<TAB>쪽` 으로 찍는다. 한/글 자동화(`SetPos` 뒤 `CurrentPage`)로 적은 같은 표와 견주면 처음 어긋나는 문단이 바로 나온다 |
| `hwpro_off` | 문서마다 종이 밖에 놓인 요소 수(엔진 시험 off_canvas 와 같은 잣대). 엔진 두 판을 견줄 때 쓴다. `-v` 는 요소마다 자리도 찍는다 |

`cargoenv.sh` 는 deepRFP 도구의 Rust 를 쓰는 환경 변수다. 빌드 스크립트(`scripts/build-engine-pc.sh`)가 엔진 소스를 되돌리면 `examples/` 의 이 파일들도 지워지니 다시 복사한다.
