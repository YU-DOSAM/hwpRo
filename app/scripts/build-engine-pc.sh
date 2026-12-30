#!/usr/bin/env bash
# 사용자 PC에서 엔진을 빌드한다: deepRFP가 D:\work_deepRFP\tools 에 깔아 둔 Rust(GNU 1.93.1)·wasm-bindgen 0.2.127·w64devkit 을 쓴다.
# 원본 소스는 D:\work_deepRFP\rhwp 의 객체를 빌려(alternates) D:\work_hwpRo\src\engine 에 꺼낸다. build-engine.sh 와 같은 결과를 만든다.
# Git Bash에서: bash scripts/build-engine-pc.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T=/d/work_deepRFP/tools
TW='D:\work_deepRFP\tools'
SRC=/d/work_hwpRo/src/engine
OUT="$ROOT/vendor/rhwp/pkg"
[ -x "$T/rust/cargo/bin/cargo.exe" ] || { echo "Rust가 없습니다: $TW\\rust" >&2; exit 1; }

export RUSTUP_HOME="$TW\rust\rustup" CARGO_HOME="$TW\rust\cargo"
export TMP="$TW\rust\tmp" TEMP="$TW\rust\tmp"
export PATH="$T/rust/cargo/bin:$T/w64devkit/bin:$T/wasm-bindgen-0.2.127-x86_64-pc-windows-msvc:$PATH"
# 빌드 스크립트(serde_json 등)는 호스트용으로 링크된다. 한글 경로면 MinGW ld가 라이브러리를 못 찾으므로 모두 D:\ 아래에 둔다
export LIBRARY_PATH="D:/work_deepRFP/tools/w64devkit/lib-extra"
unset RUSTFLAGS

if [ ! -d "$SRC/.git" ]; then
  echo "원본 소스를 준비합니다 (D:\\work_deepRFP\\rhwp → D:\\work_hwpRo\\src\\engine, 처음 한 번)…"
  # deepRFP 소스는 GitHub 부분 복제라 git clone 이 객체를 꾸리다 실패한다. 빈 저장소에 객체 폴더만 빌려 붙인다(복사 없음, deepRFP 는 그대로)
  git init -q "$SRC"
  echo "D:/work_deepRFP/rhwp/.git/objects" > "$SRC/.git/objects/info/alternates"
  # 시험 문서·PDF 같은 큰 폴더는 빼고 꺼낸다 (deepRFP 소스와 같은 규칙. 빠진 파일 내용은 deepRFP 에도 없다)
  git -C "$SRC" config core.sparseCheckout true
  cp /d/work_deepRFP/rhwp/.git/info/sparse-checkout "$SRC/.git/info/sparse-checkout"
fi

# deepRFP 수정본: 번들이 가리키는 커밋이 빌려 온 객체 안에 있어야 한다
DEEPRFP="$(git bundle list-heads "$ROOT/engine/deeprfp-rowbreak.bundle" | grep deeprfp-rowbreak | cut -d' ' -f1)"
git -C "$SRC" cat-file -e "$DEEPRFP^{commit}" || { echo "D:\\work_deepRFP\\rhwp 에 deepRFP 커밋 $DEEPRFP 가 없습니다" >&2; exit 1; }

echo "hwpRo 패치를 적용합니다…"
# 패치는 커밋하지 않고 작업 트리에만 얹는다. 커밋(git am)은 sparse 로 뺀 파일 내용까지 요구하는데 부분 복제라 없다
git -C "$SRC" am --abort >/dev/null 2>&1 || true
git -C "$SRC" -c advice.detachedHead=false checkout -q -f --detach "$DEEPRFP"
git -C "$SRC" reset -q --hard
git -C "$SRC" clean -fdq   # 지난번 패치가 새로 만든 파일. 무시 목록의 target(빌드 결과)은 남는다
shopt -s nullglob
patches=("$ROOT"/engine/patches/*.patch)
for p in "${patches[@]}"; do git -C "$SRC" apply --whitespace=nowarn "$p"; done
PATCHES_SHA="$(cat "${patches[@]}" | sha256sum | cut -c1-16)"
echo "  deepRFP $(git -C "$SRC" rev-parse --short HEAD) + hwpRo ${#patches[@]}개 (패치 묶음 $PATCHES_SHA)"

echo "wasm을 빌드합니다… (처음에는 몇 분)"
(cd "$SRC" && cargo +1.93.1 build --release --target wasm32-unknown-unknown --lib --locked)
wasm-bindgen --target web --out-dir "$OUT" --out-name rhwp "$SRC/target/wasm32-unknown-unknown/release/rhwp.wasm"
rm -f "$OUT/rhwp_bg.wasm.d.ts" "$OUT/package.json" "$OUT/.gitignore"

{
  echo "# 이 폴더의 엔진 빌드 정보 (scripts/build-engine-pc.sh가 만든다)"
  echo "base=$(cat "$ROOT/engine/BASE")"
  echo "deeprfp=$DEEPRFP"
  echo "head=(PC 빌드: 패치를 커밋하지 않고 얹음) patches-sha256=$PATCHES_SHA"
  echo "patches=${#patches[@]}"
  echo "toolchain=1.93.1"
  echo "wasm-bindgen=$(wasm-bindgen --version | cut -d' ' -f2)"
} > "$OUT/BUILD_INFO"
echo "완료 → $OUT"
sha256sum "$OUT/rhwp.js" "$OUT/rhwp_bg.wasm"
