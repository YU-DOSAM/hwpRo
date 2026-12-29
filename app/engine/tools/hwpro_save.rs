//! hwpRo 조사용: 문서를 열어 HWP(또는 HWPX)로 저장한다. 문단 번호를 주면 그 문단 끝에 '가'를 넣었다 지운 뒤 저장한다.
//! 사용: hwpro_save <파일> <나올 파일(.hwp|.hwpx)> [구역 0 문단 번호]
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut doc = rhwp::wasm_api::HwpDocument::from_bytes(&std::fs::read(&a[1]).unwrap()).unwrap();
    if let Some(p) = a.get(3).and_then(|s| s.parse::<usize>().ok()) {
        let len = doc.document().sections[0].paragraphs[p].text.chars().count();
        doc.insert_text_native(0, p, len, "가").unwrap();
        doc.delete_text_native(0, p, len, 1).unwrap();
    }
    let out = if a[2].ends_with('x') { doc.export_hwpx_native() } else { doc.export_hwp_with_adapter_snapshot() };
    std::fs::write(&a[2], out.unwrap()).unwrap();
}
