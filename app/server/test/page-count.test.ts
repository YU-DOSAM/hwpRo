// 표·그림·수식이 많은 문서의 쪽 수가 한/글 2024 에서 직접 잰 값과 같은지 확인한다 (엔진 패치 0051)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

// [파일, 한/글 쪽 수, 무엇을 지키나]
const DOCS: [string, number, string][] = [
  ['table-bands.hwpx', 46, '자리차지 표 다음 문단은 표 바로 아래에서 시작한다'],
  ['picture-bands.hwp', 39, '자리차지 그림도 같다'],
  ['pushed-line.hwp', 2, '표에 밀려 내려간 글 줄은 표 아래에 한 번만 센다'],
  ['pushed-line-snapped.hwp', 1, '이미 내려간 자리에 그림 높이를 또 더하지 않는다'],
  ['tall-picture.hwp', 40, '남은 자리에 안 들어가는 그림은 다음 쪽으로 간다'],
  ['bottom-frame.hwpx', 5, '쪽 아래에 고정된 틀을 단 줄은 틀 위에 들어가야 그 쪽에 남는다'],
  ['low-equation.hwp', 242, '낮은 수식만 든 줄을 글자 크기로 키우지 않는다'],
];

describe('한/글과 쪽 수 견줌', () => {
  for (const [name, pages, why] of DOCS) {
    const url = fixtureUrl(`private/extra/pages/${name}`);
    it.skipIf(!existsSync(url))(`${why} (${name})`, { timeout: 60_000 }, () => {
      const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(url)));
      try {
        expect(doc.pageCount()).toBe(pages);
      } finally {
        doc.free();
      }
    });
  }
});
