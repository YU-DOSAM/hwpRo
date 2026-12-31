// 문단 끝에 붙은 옆 흐름 표 옆의 문단이 사라지지 않고 한/글과 같은 높이에 놓이는지, 고쳐도 표를 비켜 가는지 확인한다 (engine/patches/0070·0071 회귀 테스트)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Run = { text: string; x: number; y: number; w: number; h: number; paraIdx: number; cellIdx?: number };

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

  it('표 옆 문단에 글을 넣거나 표를 옮기면 한/글처럼 줄이 표를 비켜 가고, 되돌리면 원래대로다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(fixtureUrl('samples/beside-table-text.hwpx'))));
    try {
      const paras = Array.from({ length: doc.getParagraphCount(0) }, (_, p) => doc.getTextRange(0, p, 0, doc.getParagraphLength(0, p)).trim());
      const beside = paras.indexOf('카');
      const host = beside - 1;
      const page = JSON.parse(doc.getPageOfPosition(0, beside)).page;
      const runs = (p: number) => (JSON.parse(doc.getPageTextLayout(page)).runs as Run[]).filter((r) => r.paraIdx === p && r.cellIdx === undefined && r.text.trim());
      const top = runs(host)[0]!;
      // 줄이 시작하는 자리(가로, 세로). 표가 붙은 문단의 첫 줄을 0 으로 본다.
      const spots = (p: number) => runs(p).map((r) => [Math.round(r.x - top.x), Math.round(r.y - top.y)]);
      const before = [spots(host), spots(beside), spots(beside + 1)];
      // 아래 값은 한/글 2024 에서 같은 곳을 고쳐 PDF 로 잰 것이다
      const text = '가나다 라마바 사아자 '.repeat(20);
      doc.insertText(0, beside, 1, text);
      expect(spots(beside)).toEqual([[141, 64], [0, 85], [0, 107], [0, 128], [0, 149], [0, 171]]);
      expect(spots(beside + 1)).toEqual([[0, 192]]);
      // 표가 가운데로 가면 첫 줄이 표 양쪽으로 갈린다
      doc.moveTableOffset(0, host, 0, 8000, 0);
      expect(spots(beside)).toEqual([[0, 64], [247, 64], [0, 85], [0, 107], [0, 128], [0, 149], [0, 171]]);
      doc.moveTableOffset(0, host, 0, -8000, 0);
      doc.deleteText(0, beside, 1, text.length);
      expect([spots(host), spots(beside), spots(beside + 1)]).toEqual(before);
    } finally {
      doc.free();
    }
  });
});
