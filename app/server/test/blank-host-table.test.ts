// 빈칸만 든 문단에 붙은 위아래 어울림 표를 한/글처럼 문단의 빈 줄보다 먼저 놓는지 확인한다 (엔진 패치 0045)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

// 1쪽 맨 아래(문단 18)에 그런 표가 있는 HWPX (rhwp 원본 저장소의 hwpx-h-02.hwpx)
const DOC = fixtureUrl('private/extra/blank-host-table.hwpx');

describe.skipIf(!existsSync(DOC))('빈칸 문단에 붙은 표', () => {
  it('표가 앞 문단 바로 아래에 오고, 빈 줄은 표 아래로 간다', () => {
    const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(DOC)));
    try {
      type Run = { paraIdx?: number; parentParaIdx?: number; cellIdx?: number; y: number; h: number };
      const runs = JSON.parse(doc.getPageTextLayout(0)).runs as Run[];
      const cells = runs.filter((r) => r.parentParaIdx === 18 && r.cellIdx !== undefined);
      const blank = runs.find((r) => r.paraIdx === 18 && r.cellIdx === undefined);
      expect(cells.length).toBeGreaterThan(0);
      expect(blank!.y).toBeGreaterThan(Math.max(...cells.map((r) => r.y)));
    } finally {
      doc.free();
    }
  });
});
