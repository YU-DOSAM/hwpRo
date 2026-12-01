#!/usr/bin/env bash
# 원본 rhwp(BASE) + deepRFP 번들 + engine/patches를 적용해 wasm 엔진을 빌드하고 vendor/rhwp/pkg에 넣는다
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${RHWP_SRC:-$ROOT/.engine-src}"          # 원본 소스 작업 폴더 (저장소에는 넣지 않음)
BASE="$(cat "$ROOT/engine/BASE")"
BUNDLE="$ROOT/engine/deeprfp-rowbreak.bundle"
TOOLCHAIN="1.93.1"
OUT="$ROOT/vendor/rhwp/pkg"

[ -f "$BUNDLE" ] || { echo "번들이 없습니다: $BUNDLE" >&2; exit 1; }
command -v wasm-bindgen >/dev/null || { echo "wasm-bindgen 0.2.127이 PATH에 없습니다 (cargo install wasm-bindgen-cli --version 0.2.127 --locked)" >&2; exit 1; }

# SRC가 hwpRo 안에 있으면 git이 상위의 hwpRo 저장소를 찾을 수 있으므로, 최상위 폴더가 SRC 자신인지 확인한다
if [ "$(git -C "$SRC" rev-parse --show-toplevel 2>/dev/null)" != "$(cd "$SRC" 2>/dev/null && pwd -P)" ]; then
  echo "원본 rhwp를 받습니다 (처음 한 번, 몇 분 걸림)…"
  git clone --filter=blob:none --no-checkout https://github.com/edwardkim/rhwp.git "$SRC"
fi
git -C "$SRC" cat-file -e "$BASE^{commit}" 2>/dev/null || git -C "$SRC" fetch --filter=blob:none origin main devel

echo "deepRFP 수정본 번들을 가져옵니다…"
git -C "$SRC" bundle verify "$BUNDLE" >/dev/null
git -C "$SRC" fetch -q "$BUNDLE" "deeprfp-rowbreak:refs/heads/deeprfp-rowbreak" --force

echo "hwpRo 패치를 적용합니다…"
git -C "$SRC" -c advice.detachedHead=false checkout -q -B hwpro deeprfp-rowbreak
shopt -s nullglob
patches=("$ROOT"/engine/patches/*.patch)
if [ ${#patches[@]} -gt 0 ]; then
  git -C "$SRC" -c user.name=hwpRo -c user.email=hwpro@localhost am -q --3way "${patches[@]}"
fi
echo "  기준 $(git -C "$SRC" rev-parse --short "$BASE") + deepRFP $(git -C "$SRC" rev-list --count "$BASE..deeprfp-rowbreak")개 + hwpRo ${#patches[@]}개 → $(git -C "$SRC" rev-parse --short HEAD)"

echo "wasm을 빌드합니다…"
(cd "$SRC" && cargo +"$TOOLCHAIN" build --release --target wasm32-unknown-unknown --lib --locked)
wasm-bindgen --target web --out-dir "$OUT" --out-name rhwp "$SRC/target/wasm32-unknown-unknown/release/rhwp.wasm"
rm -f "$OUT/rhwp_bg.wasm.d.ts" "$OUT/package.json" "$OUT/.gitignore"

{
  echo "# 이 폴더의 엔진 빌드 정보 (scripts/build-engine.sh가 만든다)"
  echo "base=$BASE"
  echo "deeprfp=$(git -C "$SRC" rev-parse deeprfp-rowbreak)"
  echo "head=$(git -C "$SRC" rev-parse HEAD)"
  echo "patches=${#patches[@]}"
  echo "toolchain=$TOOLCHAIN"
  echo "wasm-bindgen=$(wasm-bindgen --version | awk '{print $2}')"
} > "$OUT/BUILD_INFO"
echo "완료 → $OUT"
sha256sum "$OUT/rhwp.js" "$OUT/rhwp_bg.wasm"
