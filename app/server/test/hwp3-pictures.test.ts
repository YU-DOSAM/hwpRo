// HWP3 문서를 HWP 로 저장해도 연결 그림의 이름이 서로 뒤바뀌지 않는지 확인한다 (엔진 패치 0043)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixture, fixtureUrl } from './helpers.ts';

// 연결 그림 셋이 첫 쪽에 있는 HWP3 견본 (rhwp 원본 저장소의 hwp3-sample10.hwp)
const DOC = fixtureUrl('private/extra/hwp3-linked-pictures.hwp');

const pictures = (bytes: Uint8Array) => {
  const d = new (loadEngine().HwpDocument)(bytes);
  const out = [...d.renderPageSvg(0).matchAll(/\[외부: ([^\]]+)\]/g)].map((m) => m[1]);
  const saved = d.exportHwp();
  d.free();
  return { out, saved };
};

describe.skipIf(!existsSync(DOC))('HWP3 연결 그림', () => {
  it('저장본의 그림 이름이 원본과 같고, 다른 문서를 먼저 열어도 저장본이 같다', () => {
    const original = new Uint8Array(readFileSync(DOC));
    const first = pictures(original);
    expect(new Set(first.out).size).toBeGreaterThan(1);
    expect(pictures(first.saved).out).toEqual(first.out);
    for (const name of ['footnote-01.hwp', 'SO-SUEOP.hwp']) {
      new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(fixture(name)))).free();
      const again = pictures(original).saved;
      expect(again.length === first.saved.length && again.every((v, i) => v === first.saved[i]), name).toBe(true);
    }
  }, 120_000); // 763쪽 문서를 여섯 번 연다. 혼자 돌면 20초쯤
});
