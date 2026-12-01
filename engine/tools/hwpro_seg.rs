//! hwpRo 조사용: 문단의 저장 줄 정보(LineSeg)·문단 모양 간격·출처 판별을 찍는다.
//! 사용: cargo run --release --example hwpro_seg -- <file> <첫 문단> <끝 문단>
use std::env;
use std::fs;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let data = fs::read(&args[0]).expect("read");
    let from: usize = args.get(1).and_then(|v| v.parse().ok()).unwrap_or(0);
    let to: usize = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(from + 10);
    // 파서만 거친 줄 위치(문서 만들기 뒤처리 전)
    if let Ok(raw) = rhwp::parser::parse_document(&data) {
        let sec = &raw.sections[0];
        for i in from..to.min(sec.paragraphs.len()) {
            let segs: Vec<String> = sec.paragraphs[i].line_segs.iter().take(3).map(|s| format!("v{}", s.vertical_pos)).collect();
            println!("RAW p{} {}", i, segs.join(" "));
        }
    }
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).expect("parse");
    let d = doc.document();
    let p = d.layout_profile();
    println!(
        "pages {} hwp3_layout {} hwp3_native {} hwpx_container {} hwp5_origin_hwpx {}",
        doc.page_count(),
        p.hwp3_layout(),
        p.hwp3_native_layout(),
        p.hwpx_container(),
        p.hwp5_origin_hwpx()
    );
    let sec = &d.sections[0];
    let synth: Vec<usize> = sec.paragraphs.iter().enumerate()
        .filter(|(_, p)| p.line_segs.iter().any(|s| s.tag & rhwp::model::paragraph::LineSeg::TAG_IMPLEMENTATION_PROPERTY != 0))
        .map(|(i, _)| i).collect();
    println!("synthetic paras {:?}", &synth[..synth.len().min(20)]);
    for i in from..to.min(sec.paragraphs.len()) {
        let para = &sec.paragraphs[i];
        let ps = d.doc_info.para_shapes.get(para.para_shape_id as usize);
        let segs: Vec<String> = para
            .line_segs
            .iter()
            .take(3)
            .map(|s| format!("v{} h{} s{}", s.vertical_pos, s.line_height, s.line_spacing))
            .collect();
        println!(
            "p{} ps{} sb{:?} sa{:?} ls{:?} segs[{}] {}",
            i,
            para.para_shape_id,
            ps.map(|s| s.spacing_before),
            ps.map(|s| s.spacing_after),
            ps.map(|s| s.line_spacing),
            para.line_segs.len(),
            segs.join(" | ")
        );
    }
}
