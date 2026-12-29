//! 엔진 조사 도구: 문서마다 종이 밖에 놓인 요소 수(엔진 시험 off_canvas 와 같은 잣대)를 찍는다. 엔진 두 판을 견줄 때 쓴다.
//! 사용: hwpro_off [-v] <file>...  출력: 파일 <TAB> 개수 (-v 는 요소마다 쪽·경로·벗어난 자리도 찍는다)
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let verbose = args.first().is_some_and(|a| a == "-v");
    for path in args.iter().skip(usize::from(verbose)) {
        let Ok(data) = std::fs::read(path) else { continue };
        let Ok(doc) = rhwp::document_core::DocumentCore::from_bytes(&data) else { continue };
        let opts = rhwp::diagnostics::layout_anomaly::AnomalyOptions::default();
        let n = doc.page_count();
        let mut total = 0;
        for page in 0..n {
            let Ok(tree) = doc.build_page_render_tree(page) else { continue };
            let found = rhwp::diagnostics::layout_anomaly::scan_page(page, &tree.root, n, &opts).off_canvas;
            total += found.len();
            if verbose {
                for f in &found {
                    println!("  {f:?}");
                }
            }
        }
        println!("{path}\t{total}");
    }
}
