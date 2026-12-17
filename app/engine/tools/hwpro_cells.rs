//! 엔진 조사 도구: 쪽 하나에서 본문 문단 하나의 글 줄 y 와 그 문단에 딸린 표 칸 글자 y 범위를 찍는다. 사용: hwpro_cells <file> <쪽> <문단>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).unwrap();
    let pg: u32 = a[2].parse().unwrap();
    let para: u64 = a[3].parse().unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    for p in [pg, pg + 1] {
        let Ok(js) = doc.get_page_text_layout_native(p) else { continue };
        let v: serde_json::Value = serde_json::from_str(&js).unwrap();
        let mut cells: Vec<f64> = Vec::new();
        let mut own: Vec<f64> = Vec::new();
        for r in v["runs"].as_array().unwrap() {
            let y = r["y"].as_f64().unwrap_or(0.0);
            if r["parentParaIdx"].as_u64() == Some(para) {
                cells.push(y);
            } else if r.get("parentParaIdx").is_none() && r["paraIdx"].as_u64() == Some(para) {
                own.push(y);
            }
        }
        let lo = cells.iter().cloned().fold(f64::MAX, f64::min);
        let hi = cells.iter().cloned().fold(f64::MIN, f64::max);
        println!("쪽 {} 칸 y {} 글 줄 y {:?}", p, if cells.is_empty() { "-".to_string() } else { format!("{:.1}~{:.1}", lo, hi) }, own);
    }
}
