//! hwpRo 조사용: 쪽 하나의 본문 문단 첫 줄 y 와 앞 문단과의 차이를 찍는다. 사용: hwpro_ys <file> <쪽>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).unwrap();
    let pg: u32 = a[2].parse().unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    let v: serde_json::Value = serde_json::from_str(&doc.get_page_text_layout_native(pg).unwrap()).unwrap();
    let mut seen = std::collections::BTreeMap::new();
    for r in v["runs"].as_array().unwrap() {
        if r.get("parentParaIdx").is_some() { continue; }
        let p = r["paraIdx"].as_u64().unwrap_or(u64::MAX);
        if p > 1_000_000 { continue; }
        seen.entry(p).or_insert(r["y"].as_f64().unwrap());
    }
    let mut prev: Option<f64> = None;
    let mut out = Vec::new();
    for (p, y) in seen { out.push(format!("p{}:{:.1}(+{:.1})", p, y, prev.map(|q| y - q).unwrap_or(0.0))); prev = Some(y); }
    println!("pages {} | {}", doc.page_count(), out.join(" "));
}
