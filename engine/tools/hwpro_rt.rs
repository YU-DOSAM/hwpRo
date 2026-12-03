//! hwpRo 조사용: HWP 문서를 열어 본문 한 곳에 글자를 넣고 저장한 뒤, 고치지 않은 문단(표 칸·글상자 안 포함)의 글자 수가
//! 원본과 달라진 곳을 센다. 구역이 다시 직렬화될 때 문단 축이 줄거나 늘면 원본 lineseg 줄 시작이 어긋나 한글에서 줄이 깨진다.
//! 사용: cargo run --release --example hwpro_rt -- <파일 목록 txt>   (한 줄에 파일 하나)
use rhwp::model::control::Control;
use rhwp::model::paragraph::Paragraph;
use std::env;
use std::fs;

fn collect(path: &str, paras: &[Paragraph], out: &mut Vec<(String, u32, String)>) {
    for (i, p) in paras.iter().enumerate() {
        let here = format!("{}/p{}", path, i);
        out.push((here.clone(), p.char_count, p.text.chars().take(20).collect()));
        for (ci, c) in p.controls.iter().enumerate() {
            match c {
                Control::Table(t) => {
                    for (k, cell) in t.cells.iter().enumerate() {
                        collect(&format!("{}/c{}/cell{}", here, ci, k), &cell.paragraphs, out);
                    }
                }
                Control::Shape(s) => {
                    if let Some(tb) = s.drawing().and_then(|d| d.text_box.as_ref()) {
                        collect(&format!("{}/c{}/box", here, ci), &tb.paragraphs, out);
                    }
                }
                _ => {}
            }
        }
    }
}

fn counts(data: &[u8]) -> Option<Vec<(String, u32, String)>> {
    let raw = rhwp::parser::parse_document(data).ok()?;
    let mut out = Vec::new();
    for (si, sec) in raw.sections.iter().enumerate() {
        collect(&format!("s{}", si), &sec.paragraphs, &mut out);
    }
    Some(out)
}

fn main() {
    let list = fs::read_to_string(env::args().nth(1).expect("list")).expect("read list");
    let (mut files, mut bad_files, mut bad_paras) = (0, 0, 0);
    for f in list.lines().filter(|l| !l.trim().is_empty()) {
        let Ok(data) = fs::read(f) else { continue };
        let Some(before) = counts(&data) else { continue };
        let Ok(mut doc) = rhwp::wasm_api::HwpDocument::from_bytes(&data) else { continue };
        // 첫 구역에서 글이 있는 첫 본문 문단 앞에 글자 하나
        let Some(target) = doc.document().sections.first().and_then(|s| s.paragraphs.iter().position(|p| !p.text.trim().is_empty())) else { continue };
        if doc.insert_text_native(0, target, 0, "가").is_err() {
            continue;
        }
        let Ok(out) = doc.export_hwp_with_adapter_snapshot() else { continue };
        let Some(after) = counts(&out) else {
            println!("REPARSE-FAIL {}", f);
            continue;
        };
        files += 1;
        let edited = format!("s0/p{}", target);
        let diffs: Vec<_> = before
            .iter()
            .zip(after.iter())
            .filter(|(a, b)| a.0 == b.0 && a.0 != edited && a.1 != b.1)
            .collect();
        if before.len() != after.len() {
            println!("SHAPE {} paras {}→{}", f, before.len(), after.len());
        }
        if !diffs.is_empty() {
            bad_files += 1;
            bad_paras += diffs.len();
            for (a, b) in diffs.iter().take(3) {
                println!("DIFF {} {} {}→{} {:?}", f, a.0, a.1, b.1, a.2);
            }
        }
    }
    println!("files {} bad_files {} bad_paras {}", files, bad_files, bad_paras);
}
