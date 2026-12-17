//! hwpRo 조사용: 쪽마다 첫 본문 문단 번호를 찍는다. 사용: hwpro_pages <file>
fn main() {
    let path = std::env::args().nth(1).unwrap();
    let data = std::fs::read(&path).unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    let mut out = Vec::new();
    for pg in 0..doc.page_count() {
        let v: serde_json::Value = serde_json::from_str(&doc.get_page_text_layout_native(pg).unwrap()).unwrap();
        let first = v["runs"].as_array().unwrap().iter()
            .filter(|r| r.get("parentParaIdx").is_none() && r["paraIdx"].as_u64().unwrap_or(u64::MAX) < 1_000_000)
            .map(|r| r["paraIdx"].as_u64().unwrap()).min();
        out.push(format!("{}:{}", pg, first.map(|f| f.to_string()).unwrap_or("-".into())));
    }
    println!("{}", out.join(" "));
}
