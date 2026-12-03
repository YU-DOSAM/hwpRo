// 한 문단에 앵커된 자리차지 표 둘이 겹치지 않고, 제목 글이 표 위에 오는지 확인한다 (engine/patches/0036 회귀 테스트)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
// 주간 보고 양식: 16번 문단(제목 '1.2.')에 표 나누기로 둔 표 둘(앞 표 offset 2206, 뒤 표 offset 0, 겹침 허용 안 함)
const DOC = fixtureUrl('private/coanchored-two-tables.hwp');

describe.skipIf(!existsSync(DOC))('같은 문단의 표 둘 (표 나누기 형상)', () => {
  it('뒤 표는 앞 표 아래로 밀려 다음 쪽에 가고, 제목은 앞 표 위에 있다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(DOC)));
    try {
      // 한/글 목차와 같다: 위험이슈관리가 3쪽(문서 5번째 쪽), 모두 9쪽 (종전 8쪽, 두 표가 2쪽에 겹침)
      expect(doc.pageCount()).toBe(9);
      type Run = { text: string; paraIdx: number; y: number; cellIdx?: number; parentParaIdx?: number; controlIdx?: number };
      const runs = (p: number) => JSON.parse(doc.getPageTextLayout(p)).runs as Run[];
      const cellsOf = (p: number, ci: number) => runs(p).filter((r) => r.cellIdx !== undefined && r.parentParaIdx === 16 && r.controlIdx === ci);
      // 앞 표(1·2 단계)는 2쪽에, 뒤 표(3 단계)는 모두 3쪽에
      expect(cellsOf(2, 0).map((r) => r.text).join('')).toContain('2.5');
      expect(cellsOf(2, 1)).toHaveLength(0);
      expect(cellsOf(3, 1).map((r) => r.text).join('')).toContain('3.1');
      expect(doc.getPageText(4)).toContain('위험이슈관리');
      // 제목 줄은 문단 자리(표 위)에 한 번만
      const title = runs(2).filter((r) => r.paraIdx === 16 && r.cellIdx === undefined && r.text.trim());
      expect(title.length).toBeGreaterThan(0);
      expect(runs(3).filter((r) => r.paraIdx === 16 && r.cellIdx === undefined && r.text.trim())).toHaveLength(0);
      expect(Math.max(...title.map((r) => r.y))).toBeLessThan(Math.min(...cellsOf(2, 0).map((r) => r.y)));
    } finally {
      doc.free();
    }
  });
});
