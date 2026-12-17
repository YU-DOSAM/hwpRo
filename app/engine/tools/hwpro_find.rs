//! hwpRo 조사용: 글이 든 문단(본문·표 칸·글상자 안까지)을 찾아 글자 수·저장 줄 정보(LineSeg)·글자 모양 위치를 찍는다.
//! 사용: cargo run --release --example hwpro_find -- <file> <찾을 글> [export|edit] [내보낸 파일 저장 경로]
//!   export 를 주면 파일을 연 뒤 고치지 않고 그대로 HWP 로 내보낸 결과도 다시 읽어 함께 찍는다(저장만으로 바뀌는지)
//!   edit 를 주면 첫 구역 본문 16번 문단(HWPRO_EDIT_PARA 로 바꿈) 앞에 글자 하나를 넣은 뒤 내보낸 결과를 찍는다(구역이 다시 직렬화될 때)
use rhwp::model::control::Control;
use rhwp::model::paragraph::Paragraph;
use rhwp::model::shape::ShapeObject;
use std::env;
use std::fs;

fn dump(tag: &str, path: &str, p: &Paragraph) {
    println!("[{}] {} chars={} text_len={} shape={} text={:?}", tag, path, p.char_count, p.text.chars().count(), p.para_shape_id, p.text);
    println!("    char_offsets={:?}", p.char_offsets);
    println!("    controls={:?}", p.controls.iter().map(|c| format!("{:.120}", format!("{:?}", c))).collect::<Vec<_>>());
    println!("    ctrl_data_records={} field_ranges={:?}", p.ctrl_data_records.len(), p.field_ranges.iter().map(|f| (f.start_char_idx, f.end_char_idx, f.control_idx)).collect::<Vec<_>>());
    println!("    orphan_ends={:?} title_marks={}", p.orphan_field_ends.iter().map(|o| (o.char_idx, o.begin_id_ref, o.begin_ctrl_id)).collect::<Vec<_>>(), p.title_marks.len());
    println!("    char_shapes={:?}", p.char_shapes.iter().map(|c| (c.start_pos, c.char_shape_id)).collect::<Vec<_>>());
    for (i, s) in p.line_segs.iter().enumerate() {
        println!(
            "    seg{} start={} v={} lh={} th={} bl={} ls={} cs={} w={} tag={:#x}",
            i, s.text_start, s.vertical_pos, s.line_height, s.text_height, s.baseline_distance, s.line_spacing, s.column_start, s.segment_width, s.tag
        );
    }
}

fn walk(tag: &str, path: &str, paras: &[Paragraph], needle: &str) {
    for (i, p) in paras.iter().enumerate() {
        let here = format!("{}/p{}", path, i);
        if p.text.contains(needle) {
            dump(tag, &here, p);
        }
        for (ci, c) in p.controls.iter().enumerate() {
            match c {
                Control::Table(t) => {
                    for (k, cell) in t.cells.iter().enumerate() {
                        walk(tag, &format!("{}/c{}/cell{}", here, ci, k), &cell.paragraphs, needle);
                    }
                }
                Control::Shape(s) => {
                    if let Some(tb) = shape_text(s) {
                        walk(tag, &format!("{}/c{}/box", here, ci), tb, needle);
                    }
                }
                _ => {}
            }
        }
    }
}

fn shape_text(s: &ShapeObject) -> Option<&Vec<Paragraph>> {
    s.drawing().and_then(|d| d.text_box.as_ref()).map(|tb| &tb.paragraphs)
}

fn show(tag: &str, data: &[u8], needle: &str) {
    let raw = rhwp::parser::parse_document(data).expect("parse");
    for (si, sec) in raw.sections.iter().enumerate() {
        walk(tag, &format!("s{}", si), &sec.paragraphs, needle);
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let data = fs::read(&args[0]).expect("read");
    let needle = &args[1];
    show("file", &data, needle);
    let mode = args.get(2).map(|s| s.as_str()).unwrap_or("");
    if mode == "export" || mode == "edit" {
        let mut doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).expect("open");
        if mode == "edit" {
            let para = env::var("HWPRO_EDIT_PARA").ok().and_then(|v| v.parse().ok()).unwrap_or(16);
            doc.insert_text_native(0, para, 0, "가").expect("edit");
        }
        let out = doc.export_hwp_with_adapter_snapshot().expect("export");
        show(mode, &out, needle);
        if let Some(path) = args.get(3) {
            fs::write(path, &out).expect("write");
        }
    }
}
