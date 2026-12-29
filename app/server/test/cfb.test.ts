// HWP(CFB) 파일 끝 잘림 판단이 온전한 파일은 통과시키고 잘린 파일은 잡는지 확인한다 (체크리스트 [75])
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cfbTruncated, hwpFileFlags, hwpTrackingOn, hwpTracksChanges } from '../src/cfb.ts';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
const dir = (name: string) => new URL('.', fixtureUrl(`${name}/x`)); // private 는 작업 폴더의 fixtures-private
const list = (name: string, re: RegExp) =>
  existsSync(dir(name)) ? readdirSync(dir(name)).filter((f) => re.test(f)).map((f) => [f, new Uint8Array(readFileSync(new URL(f, dir(name))))] as const) : [];

// HWP5(CFB) 샘플. SO-SUEOP.hwp와 hwp3-*.hwp는 HWP3이라 CFB가 아니다
const hwp5 = list('samples', /\.hwp$/).filter(([f]) => f !== 'broken.hwp' && f !== 'SO-SUEOP.hwp' && !f.startsWith('hwp3-'));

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

// 한/글 변경 추적이 켜진 문서는 보기만 한다 (사용자 결정 2026-12-03). 파일 머리 비트는 HWP 537건에서 olefile 판독과 같았다
describe('HWP 파일 머리 속성 비트', () => {
  it('변경 추적 문서(비트 14)를 알아본다', () => {
    const [[, bytes]] = list('samples', /^issue5169_viewtext_changetracking\.hwp$/);
    expect(hwpFileFlags(bytes)).toBe(0x4001);
    expect(hwpTracksChanges(bytes)).toBe(true);
  });
  it.each(hwp5.filter(([f]) => !f.startsWith('issue5169')))('%s: 압축 비트만 서 있고 변경 추적이 아니다', (_f, bytes) => {
    expect(hwpFileFlags(bytes)).toBe(1);
    expect(hwpTracksChanges(bytes)).toBe(false);
  });
  it('HWP5 가 아니면(HWP3·HWPX·잘못된 파일·잘린 파일) null', () => {
    for (const [, bytes] of list('samples', /^(SO-SUEOP\.hwp|SO-SUEOP\.hwpx|broken\.hwp)$/)) expect(hwpFileFlags(bytes)).toBeNull();
    expect(hwpFileFlags(new Uint8Array(0))).toBeNull();
    const [[, bytes]] = list('samples', /^footnote-01\.hwp$/);
    expect(hwpFileFlags(bytes.slice(0, 1024))).toBeNull();
  });
});

// 변경 추적 「켜짐」은 DocInfo 변경 추적 설정 레코드 비트 0 (꺼짐 56 · 켜짐 57, 2026-12-11). DocInfo 를 통째로 읽어야 한다
describe('HWP 변경 추적 켜짐 판별', () => {
  it('켜짐만 있고 기록(파일 머리 비트 14)은 없는 문서', () => {
    const [[, bytes]] = list('samples', /^trackchange-on-norecord\.hwp$/);
    expect(hwpTrackingOn(bytes)).toBe(true);
    expect(hwpTracksChanges(bytes)).toBe(false);
  });
  it.each(hwp5.filter(([f]) => f !== 'trackchange-on-norecord.hwp'))('%s: 꺼짐', (_f, bytes) => {
    expect(hwpTrackingOn(bytes)).toBe(false);
  });
  it('hwpRo 가 고쳐 저장해도 켜짐이 남는다(엔진이 설정 레코드를 그대로 둔다)', () => {
    const [[, bytes]] = list('samples', /^trackchange-on-norecord\.hwp$/);
    const doc = new rhwp.HwpDocument(bytes);
    doc.insertText(0, 0, 0, '가');
    const saved = doc.exportHwp();
    expect(hwpTrackingOn(saved)).toBe(true);
    expect(hwpTracksChanges(saved)).toBe(false);
  });
  it('HWP5 가 아니거나 잘린 파일은 꺼짐', () => {
    for (const [, bytes] of list('samples', /^(SO-SUEOP\.hwp|SO-SUEOP\.hwpx|broken\.hwp)$/)) expect(hwpTrackingOn(bytes)).toBe(false);
    const [[, bytes]] = list('samples', /^trackchange-on-norecord\.hwp$/);
    expect(hwpTrackingOn(bytes.slice(0, 4096))).toBe(false);
  });
});
