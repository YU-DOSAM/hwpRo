// 한컴 차례(목차) 문단의 짝 없는 필드 종료 마커가 편집·저장 뒤에도 남아 목차 줄이 깨지지 않는지 확인한다 (engine/patches/0037 회귀 테스트)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
// 주간 보고 양식: 9번 문단 표(컨트롤 2)의 칸 안에 한컴이 만든 차례가 있다. 차례 문단에는 짝 없는 종료 마커가 5개 있다
const DOC = fixtureUrl('private/coanchored-two-tables.hwp');

type Run = { text: string; y: number; parentParaIdx?: number; controlIdx?: number };

/** 목차 칸의 글을 줄(y)마다 모은다 */
function tocLines(doc: InstanceType<typeof rhwp.HwpDocument>): string[] {
  const runs = (JSON.parse(doc.getPageTextLayout(1)).runs as Run[]).filter((r) => r.parentParaIdx === 9 && r.controlIdx === 2);
  const lines = new Map<number, string>();
  for (const r of runs) lines.set(Math.round(r.y), (lines.get(Math.round(r.y)) ?? '') + r.text);
  return [...lines.values()].map((t) => t.trim()).filter(Boolean);
}

describe.skipIf(!existsSync(DOC))('한컴 차례 문단 (짝 없는 필드 종료 마커)', () => {
  it('다른 곳을 고쳐 저장해도 목차 줄이 그대로다', () => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(DOC)));
    let saved: InstanceType<typeof rhwp.HwpDocument> | undefined;
    try {
      const before = tocLines(doc);
      expect(before.some((l) => l.includes('위험이슈관리'))).toBe(true);
      // 목차와 상관없는 본문 문단에 글자를 넣으면 구역 전체가 다시 직렬화된다
      doc.insertText(0, 16, 0, '가');
      saved = new rhwp.HwpDocument(doc.exportHwp());
      // 종전: 마커 40유닛이 빠져 '위험이슈관 | 리 3 | 분야별 추 + 문제(이슈)… | 진 실적 및 계획 4' 로 깨졌다
      expect(tocLines(saved)).toEqual(before);
    } finally {
      saved?.free();
      doc.free();
    }
  });
});
