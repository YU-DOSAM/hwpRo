# 엔진 조사 도구용: deepRFP 도구의 Rust 로 엔진을 네이티브 빌드할 때 쓰는 환경
T=/d/work_deepRFP/tools
TW='D:\work_deepRFP\tools'
export RUSTUP_HOME="$TW\rust\rustup" CARGO_HOME="$TW\rust\cargo"
export TMP="$TW\rust\tmp" TEMP="$TW\rust\tmp"
export PATH="$T/rust/cargo/bin:$T/w64devkit/bin:$PATH"
export LIBRARY_PATH="D:/work_deepRFP/tools/w64devkit/lib-extra"
unset RUSTFLAGS
