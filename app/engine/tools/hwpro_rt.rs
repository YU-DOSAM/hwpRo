//! hwpRo 조사용: HWP·HWPX 문서를 열어 한 곳만 고치고 저장한 뒤, 고치지 않은 문단(표 칸·글상자 안 포함)이 원본과 달라진 곳을 센다.
//! 견주는 것: 글자 수·글자 위치(char_offsets)·글자 모양 경계·컨트롤 종류·필드 범위·짝 없는 필드 끝·줄 정보(LineSeg, 세로 위치 제외).
//! 세로 위치(vertical_pos)는 앞 문단 높이가 바뀌면 따라 바뀔 수 있어 따로(VPOS) 센다.
//! 구역이 다시 직렬화될 때 문단 축이 줄거나 늘면 원본 lineseg 줄 시작이 어긋나 한글에서 줄이 깨진다.
//! 사용: cargo run --release --example hwpro_rt -- <파일 목록 txt> [insert|delete|split|cell]   (한 줄에 파일 하나)
//!   insert: 첫 구역 글 있는 첫 본문 문단 앞에 '가'   delete: 그 문단 첫 글자 지움   split: 그 문단을 첫 글자 뒤에서 나눔
//!   cell: 첫 구역 본문의 첫 표에서 글 있는 첫 칸 문단 앞에 '가'
//! HWPRO_RT_OUT=<폴더> 를 주면 저장본을 <모드>-<원본 이름> 으로 남긴다
use rhwp::model::control::Control;
use rhwp::model::paragraph::Paragraph;
use std::env;
use std::fs;

struct Para {
    path: String,
    sig: String,
    segs: String,
    vpos: Vec<i32>,
    text: String,
}

fn ctrl_kind(c: &Control) -> String {
    let s = format!("{:?}", c);
    s.split(|ch: char| ch == '(' || ch == ' ' || ch == '{').next().unwrap_or("").to_string()
}

fn sig(p: &Paragraph) -> String {
    format!(
        "chars={} offs={:?} shapes={:?} ctrls={:?} fields={:?} orphans={:?}",
        p.char_count,
        p.char_offsets,
        p.char_shapes.iter().map(|c| (c.start_pos, c.char_shape_id)).collect::<Vec<_>>(),
        p.controls.iter().map(ctrl_kind).collect::<Vec<_>>(),
        p.field_ranges.iter().map(|f| (f.start_char_idx, f.end_char_idx, f.control_idx)).collect::<Vec<_>>(),
        p.orphan_field_ends.iter().map(|o| (o.char_idx, o.begin_ctrl_id)).collect::<Vec<_>>(),
    )
}

fn segs(p: &Paragraph) -> String {
    format!(
        "{:?}",
        p.line_segs
            .iter()
            .map(|s| (s.text_start, s.line_height, s.text_height, s.baseline_distance, s.line_spacing, s.column_start, s.segment_width, s.tag))
            .collect::<Vec<_>>()
    )
}

fn collect(path: &str, paras: &[Paragraph], out: &mut Vec<Para>) {
    for (i, p) in paras.iter().enumerate() {
        let here = format!("{}/p{}", path, i);
        out.push(Para { path: here.clone(), sig: sig(p), segs: segs(p), vpos: p.line_segs.iter().map(|s| s.vertical_pos).collect(), text: p.text.chars().take(20).collect() });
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

fn paras(data: &[u8]) -> Option<Vec<Para>> {
    let raw = rhwp::parser::parse_document(data).ok()?;
    let mut out = Vec::new();
    for (si, sec) in raw.sections.iter().enumerate() {
        collect(&format!("s{}", si), &sec.paragraphs, &mut out);
    }
    Some(out)
}

/// split 뒤 원본 경로를 저장본 경로로 옮긴다: 첫 구역의 target 뒤 문단 번호가 하나씩 밀린다
fn shift(path: &str, target: usize) -> String {
    let Some(rest) = path.strip_prefix("s0/p") else { return path.to_string() };
    let (num, tail) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    match num.parse::<usize>() {
        Ok(n) if n > target => format!("s0/p{}{}", n + 1, tail),
        _ => path.to_string(),
    }
}

fn main() {
    let list = fs::read_to_string(env::args().nth(1).expect("list")).expect("read list");
    let mode = env::args().nth(2).unwrap_or_else(|| "insert".into());
    let (mut files, mut bad_files, mut bad_paras, mut vpos_files, mut skipped, mut hwp3, mut segfill_files) = (0, 0, 0, 0, 0, 0, 0);
    for f in list.lines().filter(|l| !l.trim().is_empty()) {
        let Ok(data) = fs::read(f) else { continue };
        // HWP3 는 열 때 HWP5 모양으로 바뀌어(개체 자리표시자·컨트롤 폭) 원본과 1:1 로 견줄 수 없다 — 알려진 한계 [71]
        let hwpx = data.starts_with(b"PK");
        if !hwpx && !data.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            hwp3 += 1;
            continue;
        }
        let Some(before) = paras(&data) else { continue };
        let Ok(mut doc) = rhwp::wasm_api::HwpDocument::from_bytes(&data) else { continue };
        let sec0 = match doc.document().sections.first() {
            Some(s) => s,
            None => continue,
        };
        let target = sec0.paragraphs.iter().position(|p| p.text.trim().chars().count() >= 2);
        // 고친 문단 경로(견주지 않음)와 편집
        let (edited, ok): (Vec<String>, bool) = match (mode.as_str(), target) {
            ("insert", Some(t)) => (vec![format!("s0/p{}", t)], doc.insert_text_native(0, t, 0, "가").is_ok()),
            ("delete", Some(t)) => (vec![format!("s0/p{}", t)], doc.delete_text_native(0, t, 0, 1).is_ok()),
            ("split", Some(t)) => (vec![format!("s0/p{}", t), format!("s0/p{}", t + 1)], doc.split_paragraph_native(0, t, 1, None).is_ok()),
            ("cell", _) => {
                let hit = sec0.paragraphs.iter().enumerate().find_map(|(pi, p)| {
                    p.controls.iter().enumerate().find_map(|(ci, c)| match c {
                        Control::Table(t) => t.cells.iter().enumerate().find_map(|(k, cell)| {
                            cell.paragraphs.iter().position(|cp| !cp.text.trim().is_empty()).map(|cp| (pi, ci, k, cp))
                        }),
                        _ => None,
                    })
                });
                match hit {
                    Some((pi, ci, k, cp)) => (vec![format!("s0/p{}/c{}/cell{}/p{}", pi, ci, k, cp)], doc.insert_text_in_cell_native(0, pi, ci, k, cp, 0, "가").is_ok()),
                    None => (vec![], false),
                }
            }
            _ => (vec![], false),
        };
        if !ok {
            skipped += 1;
            println!("SKIP {} {}", f, if target.is_none() && mode != "cell" { "고칠 문단 없음" } else { "편집 실패" });
            continue;
        }
        // HWPX 는 HWPX 로 저장한다(hwpRo 가 원래 형식대로 저장하듯)
        let exported = if hwpx { doc.export_hwpx_native() } else { doc.export_hwp_with_adapter_snapshot() };
        let Ok(out) = exported else {
            println!("EXPORT-FAIL {}", f);
            continue;
        };
        // HWPRO_RT_OUT 에 폴더를 주면 저장본을 남긴다(한/글로 쪽 수를 견줄 때)
        if let Ok(dir) = env::var("HWPRO_RT_OUT") {
            let name = std::path::Path::new(f).file_name().unwrap().to_string_lossy().to_string();
            let _ = fs::write(std::path::Path::new(&dir).join(format!("{}-{}", mode, name)), &out);
        }
        let Some(after) = paras(&out) else {
            println!("REPARSE-FAIL {}", f);
            continue;
        };
        files += 1;
        let after_map: std::collections::HashMap<&str, &Para> = after.iter().map(|p| (p.path.as_str(), p)).collect();
        let mut diffs = Vec::new();
        let mut vpos_diff = 0;
        let mut segfill = 0;
        let mut missing = 0;
        for a in &before {
            // 고친 문단과 그 안(나눈 뒤 뒤쪽 문단으로 옮겨 간 표·글상자 포함)은 견주지 않는다
            if edited.iter().any(|e| a.path == *e || a.path.starts_with(&format!("{}/", e))) {
                continue;
            }
            let key = if mode == "split" { shift(&a.path, target.unwrap()) } else { a.path.clone() };
            let Some(b) = after_map.get(key.as_str()) else {
                missing += 1;
                continue;
            };
            if a.sig != b.sig || (a.segs != b.segs && a.segs != "[]") {
                diffs.push((a, *b));
            } else if a.segs != b.segs {
                // 줄 정보가 없던 문단에 저장 때 줄 정보를 채운 것 — 한글은 줄 정보를 늘 쓰므로 해롭지 않다
                segfill += 1;
            } else if a.vpos != b.vpos {
                vpos_diff += 1;
            }
        }
        let expect_len = before.len() + if mode == "split" { 1 } else { 0 };
        if after.len() != expect_len || missing > 0 {
            println!("SHAPE {} paras {}→{} (기대 {}) missing {}", f, before.len(), after.len(), expect_len, missing);
        }
        if segfill > 0 {
            segfill_files += 1;
        }
        if vpos_diff > 0 {
            vpos_files += 1;
        }
        if !diffs.is_empty() {
            bad_files += 1;
            bad_paras += diffs.len();
            for (a, b) in diffs.iter().take(3) {
                println!("DIFF {} {} {:?}\n   was {} segs={}\n   now {} segs={}", f, a.path, a.text, a.sig, a.segs, b.sig, b.segs);
            }
        }
    }
    println!(
        "mode {} files {} hwp3 {} skipped {} bad_files {} bad_paras {} segfill_files {} vpos_only_files {}",
        mode, files, hwp3, skipped, bad_files, bad_paras, segfill_files, vpos_files
    );
}
