// 공개·비공개 문서 전체의 저장 왕복(열기 → 같은 형식으로 내보내기 → 다시 열기) 충실도를 확인한다
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Doc = InstanceType<typeof rhwp.HwpDocument>;

// 알려진 엔진 문제. 엔진이 고쳐지면 해당 테스트가 실패하므로 그때 이 목록에서 지운다
const KNOWN: Record<string, { bodyText?: string; svgPages?: number[] }> = {
  // HWP3 원본. 본문 글의 U+FFFC 3개는 HWP3 개체 자리표라 HWP로 저장하면 실제 컨트롤로 바뀐다(개체 손실 아님, 컨트롤 232개 그대로).
  // 저장본은 HWP5라 엔진의 HWP3 전용 조판 규칙을 덜 받아 쪽 0의 본문 영역이 58px 길어지고 쪽 2 글이 2.7px 내려간다.
  // 한컴 HWPX 변환본은 원본과 같게 그려진다. 한컴이 저장본을 어떻게 보여 주는지는 수동 확인 대상이다
  'samples/SO-SUEOP.hwp': { bodyText: 'HWP3 개체 자리표 3개가 컨트롤로 바뀜', svgPages: [0, 2] },
  // 변경 기록이 든 HWPX. 엔진이 저장하면 변경 기록(넣기·지우기 표시)이 빠져 쪽 그림이 달라진다.
  // hwpRo 는 변경 추적 문서를 읽기 전용으로 열고 저장을 막으므로(files.ts) 실제로는 이 저장이 일어나지 않는다
  'samples/issue5169_changetracking.hwpx': { svgPages: [0, 1, 2] },
};

function bodyText(doc: Doc): string {
  let out = '';
  for (let s = 0; s < doc.getSectionCount(); s++) {
    for (let p = 0; p < doc.getParagraphCount(s); p++) out += doc.getTextRange(s, p, 0, doc.getParagraphLength(s, p)) + '\n';
  }
  return out;
}

// 종류별 컨트롤 수(표·그림·도형 등, 표 칸 안 포함). 칸 안은 *를 붙여 따로 센다
function controlCounts(doc: Doc): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of JSON.parse(doc.getControls()) as { userDesc: string; list: number }[]) {
    const k = c.userDesc + (c.list ? '*' : '');
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

const docs = ['samples', 'private'].flatMap((dir) => {
  const url = new URL('.', fixtureUrl(`${dir}/x`)); // 그 폴더 (private 는 작업 폴더의 fixtures-private)
  if (!existsSync(url)) return [];
  return readdirSync(url)
    .filter((f) => /\.hwpx?$/i.test(f) && !f.includes('-password-') && f !== 'broken.hwp')
    .map((f) => [`${dir}/${f}`, new URL(f, url)] as const);
});

describe('저장 왕복 충실도', () => {
  it('비공개 문서가 있으면 함께 검사한다', () => {
    expect(docs.length).toBeGreaterThanOrEqual(7);
  });

  it.each(docs)('%s', (name, url) => {
    const known = KNOWN[name] ?? {};
    const original = new rhwp.HwpDocument(new Uint8Array(readFileSync(url)));
    const report = name.toLowerCase().endsWith('.hwpx') ? original.exportHwpxWithReport() : original.exportHwpWithReport();
    expect(JSON.parse(report.contentLoss()).count).toBe(0);
    const again = new rhwp.HwpDocument(report.takeBytes());
    try {
      expect(again.pageCount()).toBe(original.pageCount());
      expect(controlCounts(again)).toEqual(controlCounts(original));
      if (known.bodyText) expect(bodyText(again)).not.toBe(bodyText(original));
      else expect(bodyText(again)).toBe(bodyText(original));

      const pages = Math.min(3, original.pageCount());
      const differing = [];
      for (let i = 0; i < pages; i++) if (again.renderPageSvg(i) !== original.renderPageSvg(i)) differing.push(i);
      expect(differing).toEqual(known.svgPages ?? []);
    } finally {
      original.free();
      again.free();
    }
  }, 120_000);
});
