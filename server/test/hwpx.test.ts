// HWPX 안 한/글 변경 기록을 알아보는지 확인한다 (변경 추적 문서는 보기만, 2026-12-04)
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hwpxTracksChanges } from '../src/hwpx.ts';
import { fixture } from './helpers.ts';

const bytes = (name: string) => new Uint8Array(readFileSync(fixture(name)));

describe('HWPX 변경 기록 판별', () => {
  it('한/글이 변경 기록째 HWPX 로 저장한 문서를 알아본다', () => {
    expect(hwpxTracksChanges(bytes('issue5169_changetracking.hwpx'))).toBe(true);
  });
  // 한/글은 모든 HWPX 머리에 변경 추적 설정(trackchageConfig)을 넣는다. 그것만으로는 걸리지 않아야 한다
  it.each(readdirSync(new URL('.', fixture('x'))).filter((f) => /\.hwpx$/i.test(f) && !f.includes('password') && f !== 'issue5169_changetracking.hwpx'))(
    '%s: 변경 기록 없음',
    (name) => {
      expect(hwpxTracksChanges(bytes(name))).toBe(false);
    },
  );
  it('HWPX 가 아니거나 깨진 파일은 아니라고 본다', () => {
    expect(hwpxTracksChanges(bytes('footnote-01.hwp'))).toBe(false);
    expect(hwpxTracksChanges(bytes('broken.hwp'))).toBe(false);
    const tracked = bytes('issue5169_changetracking.hwpx');
    expect(hwpxTracksChanges(tracked.slice(0, tracked.length / 2))).toBe(false);
    expect(hwpxTracksChanges(new Uint8Array(0))).toBe(false);
  });
});
