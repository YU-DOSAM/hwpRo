//! 엔진 조사 도구: 쪽 하나를 SVG 로 내보낸다. 사용: hwpro_svg <file> <쪽(0부터)> <out.svg>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).unwrap();
    let pg: u32 = a[2].parse().unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    eprintln!("pages {}", doc.page_count());
    std::fs::write(&a[3], doc.render_page_svg_native(pg).unwrap()).unwrap();
}
