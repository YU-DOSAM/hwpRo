// 회원 주소(안전하지 않은 주소)에서 쓰는 JS SHA-256이 Node의 계산과 같은지 확인한다
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Js } from './sha256.ts';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('sha256Js', () => {
  it('블록 경계 근처 길이를 포함해 Node와 같다', () => {
    for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 70_000]) {
      const data = new Uint8Array(randomBytes(n));
      expect(hex(sha256Js(data)), `길이 ${n}`).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });
  it('다른 배열의 일부(subarray)도 맞게 계산한다', () => {
    const big = new Uint8Array(randomBytes(300));
    const part = big.subarray(17, 250);
    expect(hex(sha256Js(part))).toBe(createHash('sha256').update(part).digest('hex'));
  });
});
