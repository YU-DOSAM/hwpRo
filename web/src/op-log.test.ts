// 함께 보기(P4a) 편집 기록: 편집기가 '문서를 바꾸는 메서드'로 등록한 것은 모두 기록되어 보는 쪽에서 다시 할 수 있어야 한다
import { describe, expect, it } from 'vitest';
import { installHwproOpRecorder, setHwproOpRecording, takeHwproOps } from '../../vendor/rhwp/rhwp-studio/src/core/hwpro-op-log.ts';
import { MUTATING_METHODS } from '../../vendor/rhwp/rhwp-studio/src/core/mutation-method-registry.ts';

describe('hwpro-op-log', () => {
  it('편집기의 문서 변경 메서드 목록(MUTATING_METHODS)은 하나도 빠짐없이 기록된다', () => {
    class Fake {}
    for (const name of MUTATING_METHODS) Object.defineProperty(Fake.prototype, name, { value: () => 0, writable: true, configurable: true });
    installHwproOpRecorder(Fake.prototype);
    setHwproOpRecording(true);
    const fake = new Fake() as Record<string, (...a: unknown[]) => unknown>;
    for (const name of MUTATING_METHODS) fake[name]('x');
    const recorded = takeHwproOps().ops.map((o) => o.m);
    setHwproOpRecording(false);
    // 고치기 전에는 findOrCreateFontId·findOrCreateFontIdForLang이 '읽기'(find…)로 분류돼 빠졌다
    expect(MUTATING_METHODS.filter((m) => !recorded.includes(m))).toEqual([]);
  });
});
