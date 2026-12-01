// HWP(CFB) 파일 끝 잘림 판단이 온전한 파일은 통과시키고 잘린 파일은 잡는지 확인한다 (체크리스트 [75])
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cfbTruncated } from '../src/cfb.ts';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
const dir = (name: string) => new URL('.', fixtureUrl(`${name}/x`)); // private 는 작업 폴더의 fixtures-private
const list = (name: string, re: RegExp) =>
  existsSync(dir(name)) ? readdirSync(dir(name)).filter((f) => re.test(f)).map((f) => [f, new Uint8Array(readFileSync(new URL(f, dir(name))))] as const) : [];

// HWP5(CFB) 샘플. SO-SUEOP.hwp는 HWP3이라 CFB가 아니다
const hwp5 = list('samples', /\.hwp$/).filter(([f]) => f !== 'broken.hwp' && f !== 'SO-SUEOP.hwp');

describe('HWP 파일 끝 잘림 판단', () => {
  it.each(hwp5)('%s: 온전하면 잘리지 않았다고 본다', (_f, bytes) => {
    expect(cfbTruncated(bytes)).toBe(false);
  });

  it.each(hwp5)('%s: 절반을 자르면 잘렸다고 본다', (_f, bytes) => {
    expect(cfbTruncated(bytes.slice(0, Math.floor(bytes.length / 2)))).toBe(true);
  });

  // hwpRo가 저장한 HWP도 온전하다고 봐야 한다 (공개·비공개 문서를 HWP로 내보내 확인)
  it.each([...hwp5, ...list('samples', /\.hwpx$/).filter(([f]) => !f.includes('password')), ...list('private', /\.hwpx$/)])(
    '%s: 엔진이 HWP로 저장한 파일은 잘리지 않았다고 본다',
    (_f, bytes) => {
      const doc = new rhwp.HwpDocument(bytes);
      const out = doc.exportHwp();
      doc.free();
      expect(cfbTruncated(out)).toBe(false);
    },
    120_000,
  );

  it('CFB가 아닌 파일(HWPX·HWP3·빈 파일)은 판단하지 않는다', () => {
    for (const [, bytes] of list('samples', /^(SO-SUEOP\.hwp|SO-SUEOP\.hwpx|broken\.hwp)$/)) expect(cfbTruncated(bytes)).toBe(false);
    expect(cfbTruncated(new Uint8Array(0))).toBe(false);
  });
});
