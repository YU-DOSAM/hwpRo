// 한 곳을 고쳐 HWP 로 저장한 뒤 다시 열어도, 고친 화면과 쪽마다 같은 글(바탕쪽 포함)이 나오는지 확인한다 (엔진 패치 0038·0039 회귀 테스트)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Doc = InstanceType<typeof rhwp.HwpDocument>;

/** 쪽마다 그린 글(본문·머리말·바탕쪽)을 이어 붙인다 */
function pageText(doc: Doc): string[] {
  return Array.from({ length: doc.pageCount() }, (_, p) =>
    (JSON.parse(doc.getPageTextLayout(p)).runs as { text: string }[]).map((r) => r.text).join(''));
}

function editSaveReopen(file: string, para: number) {
  const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(fixtureUrl(file))));
  let saved: Doc | undefined;
  try {
    doc.insertText(0, para, 0, '가');
    const edited = pageText(doc);
    saved = new rhwp.HwpDocument(doc.exportHwp());
    return { edited, saved: pageText(saved) };
  } finally {
    saved?.free();
    doc.free();
  }
}

describe('고쳐 저장한 뒤 다시 연 글', () => {
  it('구역 끝 바탕쪽(임의 쪽)이 빠지지 않는다', () => {
    // 시험지: 구역 끝에 바탕쪽 4개. 종전에는 확장 비트 없는 앞의 2개가 빠져 쪽 머리의 '232' 같은 글이 사라졌고, 한글은 그 저장본을 열지 못했다
    const { edited, saved } = editSaveReopen('samples/exam_science.hwp', 1);
    expect(saved).toEqual(edited);
  });

  it('구역 첫 문단이 자동번호로 시작해도 번호 뒤에 공백이 늘지 않는다', () => {
    // 종전: '  ②가의' 가 '  ② 가의' 로 — 자리표시자 공백이 글자로 써지고 번호는 글 뒤로 밀렸다
    const { edited, saved } = editSaveReopen('samples/eq-002.hwp', 1);
    expect(saved).toEqual(edited);
  });
});
