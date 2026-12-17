// 한 문단에 겹치지 않기 위아래 어울림 그림이 여럿 있는 더미를 한/글처럼 줄지어 놓고, 글 줄을 더미 아래에 두는지 확인한다 (engine/patches/0040 회귀 테스트)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
// 공개 견본의 그림 하나로 만든 문서: 한 문단에 그림 120장(한 줄에 3장 × 40줄).
// 줄 첫 그림은 세로 위치 0, 나머지 둘은 -그림 높이(옆에 붙음). 한/글 2024 는 1쪽 25줄·2쪽 15줄로 놓는다.
const DOC = fixtureUrl('samples/topbottom-pile.hwpx');

// 쪽 SVG 의 더미 그림 위치(그림 높이 2540 HWPUNIT ≈ 33.9px 인 것만)
const pilePictures = (svg: string) =>
  [...svg.matchAll(/<image\b[^>]*>/g)]
    .map((m) => ({ x: Number(/\sx="([-\d.]+)"/.exec(m[0])?.[1]), y: Number(/\sy="([-\d.]+)"/.exec(m[0])?.[1]), h: Number(/\sheight="([-\d.]+)"/.exec(m[0])?.[1]) }))
    .filter((p) => Math.abs(p.h - 33.87) < 0.5);

describe('겹치지 않기 위아래 어울림 그림 더미', () => {
  it('한/글처럼 쪽마다 줄지어 놓고, 넘치면 다음 쪽 맨 위부터 잇는다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(DOC)));
    try {
      // 종전에는 그림이 쪽 위에 겹쳐 쌓였다
      expect(doc.pageCount()).toBe(2);
      for (const [page, rows] of [[0, 25], [1, 15]] as const) {
        const pics = pilePictures(String(doc.renderPageSvg(page)));
        expect(pics).toHaveLength(rows * 3);
        const ys = [...new Set(pics.map((p) => p.y.toFixed(1)))].map(Number).sort((a, b) => a - b);
        expect(ys).toHaveLength(rows);
        // 줄 간격은 그림 높이와 같고(겹치지 않음), 줄마다 3장이 나란히 있다
        for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeCloseTo(33.87, 0);
        for (const y of ys) expect(pics.filter((p) => p.y.toFixed(1) === y.toFixed(1))).toHaveLength(3);
      }
      // 두 쪽 모두 같은 높이(본문 맨 위)에서 시작한다
      const top = (p: number) => Math.min(...pilePictures(String(doc.renderPageSvg(p))).map((q) => q.y));
      expect(top(1)).toBeCloseTo(top(0), 1);
    } finally {
      doc.free();
    }
  });

  it('문단 글 줄은 한/글처럼 첫 쪽의 더미 바로 아래에 온다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(DOC)));
    try {
      doc.insertText(0, 0, 0, '가');
      // 한/글 2024 도 같은 사본에서 '가' 를 1쪽 더미 아래(2쪽 아님)에 그린다
      expect(doc.pageCount()).toBe(2);
      type Run = { text: string; paraIdx: number; y: number; cellIdx?: number };
      const runs = (p: number) => (JSON.parse(doc.getPageTextLayout(p)).runs as Run[]).filter((r) => r.cellIdx === undefined && r.text.includes('가'));
      expect(runs(1)).toHaveLength(0);
      const [line] = runs(0);
      const pics = pilePictures(String(doc.renderPageSvg(0)));
      const pileBottom = Math.max(...pics.map((q) => q.y + q.h));
      expect(line.y).toBeGreaterThanOrEqual(pileBottom - 0.5);
      expect(line.y).toBeLessThan(pileBottom + 5);
    } finally {
      doc.free();
    }
  });
});
