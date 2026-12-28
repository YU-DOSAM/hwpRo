// 한/글이 두는 빈 쪽을 엔진이 버리지 않는지 확인한다 (엔진 패치 0044)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixture, fixtureUrl } from './helpers.ts';

const open = (url: URL) => new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(url)));

// 장 표지 뒤에 '쪽 감추기만 든 빈 쪽'이 있고, 구역 끝이 단 나누기로 끝나는 383쪽 HWPX (rhwp 원본 저장소의 공개 견본)
const BOOK = fixtureUrl('private/extra/chapter-blank-pages.hwpx');

describe('한/글이 두는 빈 쪽', () => {
  // 한/글 2024 에서 연 쪽 수: 단 나누기·쪽 나누기 모두 한 쪽 늘어남(footnote-01 6→7, HWP5-nopassword 24→25)
  it.each(['footnote-01.hwp', 'HWP5-nopassword-123456.hwpx'])('1단 문서 %s 끝에 단 나누기를 넣으면 쪽 나누기처럼 새 쪽이 생긴다', (name) => {
    for (const add of ['insertPageBreak', 'insertColumnBreak'] as const) {
      const d = open(fixture(name));
      const before = d.pageCount();
      const last = d.getParagraphCount(0) - 1;
      d[add](0, last, d.getParagraphLength(0, last));
      expect(d.pageCount(), add).toBe(before + 1);
      d.free();
    }
  });

  it.skipIf(!existsSync(BOOK))('장 표지 뒤와 구역 끝의 빈 쪽이 남아 한/글과 쪽 수가 같다', () => {
    const d = open(BOOK);
    expect(d.pageCount()).toBe(383);
    // 5장 표지(277쪽) 다음 쪽과 13구역 앞쪽
    expect(JSON.parse(d.getPageOfPosition(10, 2)).page + 1).toBe(278);
    expect(JSON.parse(d.getPageOfPosition(11, 4)).page + 1).toBe(367);
    d.free();
  });
});
