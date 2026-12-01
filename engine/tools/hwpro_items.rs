//! 엔진 조사 도구: 쪽 하나의 조판 항목 목록(dump_page_items)을 찍는다. 사용: hwpro_items <file> <쪽>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).unwrap();
    let pg: u32 = a[2].parse().unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    println!("{}", doc.dump_page_items(Some(pg)));
}
