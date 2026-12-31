// 문단 끝에 붙은 옆 흐름 표 옆의 문단이 사라지지 않고 한/글과 같은 높이에 놓이는지 확인한다 (engine/patches/0070 회귀 테스트)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Run = { text: string; y: number; cellIdx?: number };

describe('옆 흐름 표 옆의 글', () => {
  it('표 옆 문단이 모두 보이고, 한/글과 같은 높이에 놓인다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(fixtureUrl('samples/beside-table-text.hwpx'))));
    try {
      expect(doc.pageCount()).toBe(4);
      const runs = (p: number) => (JSON.parse(doc.getPageTextLayout(p)).runs as Run[]).filter((r) => r.cellIdx === undefined);
      const y = (p: number, text: string) => runs(p).find((r) => r.text.trim() === text)?.y ?? NaN;
      // 표가 문단 끝에 붙은 세 묶음. 표 옆에 놓이는 문단까지 순서대로 있어야 한다.
      const order = ['카', '타', '파', '하', '거', '너', '더', '러'];
      for (const text of order) expect(y(2, text), text).toBeGreaterThan(0);
      expect(order.map((text) => y(2, text))).toEqual([...order.map((text) => y(2, text))].sort((a, b) => a - b));
      // 한/글 2024 PDF 에서 잰 높이(px, '카' 기준): 표 옆 문단과 표 뒤 문단이 같은 자리에 온다
      const hangul = { 타: 21.2, 파: 106.6, 하: 127.8, 거: 213.0, 너: 234.4 };
      for (const [text, dy] of Object.entries(hangul)) expect(Math.abs(y(2, text) - y(2, '카') - dy), text).toBeLessThan(1);
    } finally {
      doc.free();
    }
  });
});
