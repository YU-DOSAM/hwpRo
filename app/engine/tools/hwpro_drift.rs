//! 엔진 조사 도구: 쪽마다 본문 문단 첫 줄의 그린 y 와 한컴 저장 vpos 를 견줘, 같은 쪽 안에서 어긋남이 벌어진 정도를 찍는다.
//! 저장 vpos 는 그 쪽 첫 문단 기준 상대값이라 (y − vpos) 가 쪽 안에서 일정하면 한컴 저장 배치와 같다.
//! 사용: hwpro_drift <file>...  출력: 파일 <TAB> 쪽 수 <TAB> 어긋난 쪽 수(차이 폭 > 2px) <TAB> 차이 폭 합(px)
fn main() {
    for path in std::env::args().skip(1) {
        let Ok(data) = std::fs::read(&path) else { continue };
        let Ok(doc) = rhwp::wasm_api::HwpDocument::from_bytes(&data) else { continue };
        let d = doc.document();
        let mut bad = 0;
        let mut total = 0.0;
        for pg in 0..doc.page_count() {
            let Ok(js) = doc.get_page_text_layout_native(pg) else { continue };
            let v: serde_json::Value = serde_json::from_str(&js).unwrap();
            let mut first: std::collections::BTreeMap<(u64, u64), f64> = Default::default();
            for r in v["runs"].as_array().unwrap() {
                if r.get("parentParaIdx").is_some() {
                    continue;
                }
                let (Some(s), Some(p)) = (r["secIdx"].as_u64(), r["paraIdx"].as_u64()) else { continue };
                if p > 1_000_000 {
                    continue;
                }
                first.entry((s, p)).or_insert(r["y"].as_f64().unwrap_or(0.0));
            }
            let mut diffs = Vec::new();
            for ((s, p), y) in first {
                let Some(para) = d.sections.get(s as usize).and_then(|sec| sec.paragraphs.get(p as usize)) else { continue };
                let Some(seg) = para.line_segs.first() else { continue };
                if seg.tag & rhwp::model::paragraph::LineSeg::TAG_IMPLEMENTATION_PROPERTY != 0 {
                    continue;
                }
                diffs.push(y - seg.vertical_pos as f64 / 7200.0 * 96.0);
            }
            if diffs.len() < 2 {
                continue;
            }
            let lo = diffs.iter().cloned().fold(f64::MAX, f64::min);
            let hi = diffs.iter().cloned().fold(f64::MIN, f64::max);
            // 쪽 안 vpos 되감기(단·쪽 리셋)가 섞이면 폭이 쪽 높이만큼 커지므로 300px 넘는 쪽은 세지 않는다
            if std::env::var("DRIFT_VERBOSE").is_ok() && hi - lo > 2.0 && hi - lo < 300.0 {
                println!("  쪽 {} 폭 {:.1}", pg, hi - lo);
            }
            if hi - lo > 2.0 && hi - lo < 300.0 {
                bad += 1;
                total += hi - lo;
            }
        }
        println!("{}\t{}\t{}\t{:.1}", path, doc.page_count(), bad, total);
    }
}
