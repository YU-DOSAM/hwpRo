//! 엔진 조사 도구: 문단 하나의 표·개체 공통 속성과 저장 줄 정보를 찍는다. 사용: hwpro_ctrls <file> <문단>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).unwrap();
    let pi: usize = a[2].parse().unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    let p = &doc.document().sections[0].paragraphs[pi];
    println!("text={:?} chars={} segs={:?}", p.text, p.text.chars().count(), p.line_segs.iter().map(|s| (s.text_start, s.vertical_pos, s.line_height)).collect::<Vec<_>>());
    for (i, c) in p.controls.iter().enumerate() {
        if let rhwp::model::control::Control::Table(t) = c {
            let c = &t.common;
            println!("ci={} rows={} cols={} attr={:#x} {:?}", i, t.row_count, t.col_count, c.attr, c);
            println!("   table attr={:#x} repeat_header={:?} page_break={:?}", t.attr, t.repeat_header, t.page_break);
        } else { println!("ci={} other", i); }
    }
}
