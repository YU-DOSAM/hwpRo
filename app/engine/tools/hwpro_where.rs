//! hwpRo 조사용: 본문 문단이 처음 놓인 쪽을 "전체 문단 번호<TAB>쪽" 으로 찍는다(한/글의 문단별 쪽과 견주려고). 사용: hwpro_where <file>
fn main() {
    let data = std::fs::read(std::env::args().nth(1).unwrap()).unwrap();
    let doc = rhwp::wasm_api::HwpDocument::from_bytes(&data).unwrap();
    let mut base = vec![0usize];
    for s in 0..doc.get_section_count() {
        base.push(base[s as usize] + doc.get_paragraph_count(s).unwrap() as usize);
    }
    let mut first = std::collections::BTreeMap::new();
    let (mut page, mut section) = (0usize, 0usize);
    let num = |line: &str, key: &str| -> Option<usize> {
        let rest = &line[line.find(key)? + key.len()..];
        rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())].parse().ok()
    };
    for line in doc.dump_page_items(None).lines() {
        if let Some(g) = num(line, "global_idx=") {
            page = g + 1;
            section = num(line, "section=").unwrap_or(section);
        } else if let Some(p) = num(line, " pi=") {
            let g = base[section] + p;
            if g < base[section + 1] {
                first.entry(g).or_insert(page);
            }
        }
    }
    for (g, p) in first {
        println!("{g}\t{p}");
    }
}
