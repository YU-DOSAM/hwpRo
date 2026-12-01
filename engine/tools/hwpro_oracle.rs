//! hwpRo 조사용: 한글 정답지 쪽 수 기준선(tests/fixtures/oracle_page_count_baseline.tsv)의 문서마다 지금 엔진 쪽 수를 찍는다.
//! 사용: cargo run --release --example hwpro_oracle -- [확장자 거르기 예: hwpx]
//! 출력: 경로 <TAB> 정답지 <TAB> 기준선 <TAB> 지금 <TAB> 맞음(정답지 중 하나와 같으면 1)
use std::env;
use std::fs;
use std::panic;

fn main() {
    let filter = env::args().nth(1).unwrap_or_default();
    let tsv = fs::read_to_string("tests/fixtures/oracle_page_count_baseline.tsv").expect("tsv");
    let mut total = 0;
    let mut ok = 0;
    for line in tsv.lines() {
        if line.starts_with('#') || line.trim().is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 3 {
            continue;
        }
        let path = cols[0];
        if !filter.is_empty() && !path.to_lowercase().ends_with(&filter) {
            continue;
        }
        let Ok(data) = fs::read(path) else {
            continue;
        };
        let answers: Vec<u32> = cols[1].split(',').filter_map(|v| v.trim().parse().ok()).collect();
        let now = panic::catch_unwind(|| {
            rhwp::wasm_api::HwpDocument::from_bytes(&data)
                .map(|d| d.page_count())
                .unwrap_or(0)
        })
        .unwrap_or(0);
        let hit = answers.contains(&now);
        total += 1;
        if hit {
            ok += 1;
        }
        println!("{}\t{}\t{}\t{}\t{}", path, cols[1], cols[2], now, hit as u8);
    }
    eprintln!("TOTAL {} OK {}", total, ok);
}
