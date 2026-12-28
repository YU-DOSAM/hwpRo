// 망가진 HWP(CFB)의 자리 번호가 아주 클 때 엔진이 멈추지 않고 '열 수 없는 문서'로 거절하는지 확인한다 (엔진 패치 0041)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixture } from './helpers.ts';

const ORIGINAL = new Uint8Array(readFileSync(fixture('footnote-01.hwp')));
// 512바이트 섹터에서 512 + 번호 × 512 가 32비트 끝에 딱 걸리는 번호와 그 둘레
const SIDS = [0x7ffffd, 0x7ffffe, 0x7fffff, 0x800000, 0xfffffffa];
// 머리말의 자리: 첫 디렉터리 섹터, 첫 미니 FAT 섹터, 첫 DIFAT 섹터(개수도 1로), 첫 FAT 섹터
const PLACES: [string, number][] = [['디렉터리', 48], ['미니 FAT', 60], ['DIFAT', 68], ['FAT', 76]];

function open(bytes: Uint8Array): 'opened' | 'refused' | 'crashed' {
  try {
    new (loadEngine().HwpDocument)(bytes).free();
    return 'opened';
  } catch (e) {
    return e instanceof WebAssembly.RuntimeError ? 'crashed' : 'refused';
  }
}

describe('자리 번호가 아주 큰 망가진 HWP', () => {
  it.each(PLACES)('%s 섹터 번호', (name, at) => {
    for (const sid of SIDS) {
      const bytes = ORIGINAL.slice();
      const view = new DataView(bytes.buffer);
      view.setUint32(at, sid, true);
      if (name === 'DIFAT') view.setUint32(72, 1, true);
      expect(open(bytes), `0x${sid.toString(16)}`).not.toBe('crashed');
    }
    expect(open(ORIGINAL)).toBe('opened');
  });
});
