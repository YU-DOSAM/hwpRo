// P4b 전제 확인: 서로 다른 문단을 고친 두 묶음을, 순서를 바꾸고 문단 번호만 옮겨(collab-shift) 적용해도 같은 문서가 되는가.
// 같으면 글자 편집끼리는 되돌리지 않고 옮기기만 해도 된다. 서식처럼 공용 목록을 건드리는 편집은 되돌려 서버 순서로 다시 한다
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { opAnchor, transform, type Batch, type Op } from '../../web/src/collab-shift.ts';
import { loadEngine } from '../src/engine.ts';
import { fixture } from './helpers.ts';

type Doc = InstanceType<ReturnType<typeof loadEngine>['HwpDocument']>;
const E = () => loadEngine();
const open = (bytes: Uint8Array) => new (E().HwpDocument)(bytes);
const call = (doc: Doc, op: Op) => (doc as unknown as Record<string, (...a: unknown[]) => unknown>)[op.m](...op.a);

// 편집을 하나씩 하며 영향(문단 수 변화)을 잰다. 편집하는 사람의 화면이 하는 일
function record(doc: Doc, ops: Op[]): Batch {
  const effects = ops.map((op) => {
    const at = opAnchor(op);
    const before = at ? doc.getParagraphCount(at.sec) : 0;
    call(doc, op);
    if (!at) return null;
    const d = doc.getParagraphCount(at.sec) - before;
    return d === 0 ? null : { ...at, d };
  });
  return { ops, effects };
}
const play = (doc: Doc, b: Batch) => b.ops.forEach((op) => call(doc, op));

// 문단이 넉넉한(14개) 바탕 문서. 실제 문서 하나(HWP)와 빈 문서
function base(kind: 'fixture' | 'blank'): Uint8Array {
  const doc = kind === 'fixture' ? open(new Uint8Array(readFileSync(fixture('footnote-01.hwp')))) : E().HwpDocument.createEmpty();
  if (kind === 'blank') doc.createBlankDocument();
  while (doc.getParagraphCount(0) < 14) {
    const last = doc.getParagraphCount(0) - 1;
    doc.insertText(0, last, 0, `문단${last} `);
    doc.splitParagraph(0, last, doc.getParagraphLength(0, last));
  }
  const bytes = doc.exportHwp();
  doc.free();
  return bytes;
}

// 두 사람이 같은 바탕에서 각자 고친 뒤, 서로의 묶음을 옮겨 받아 적용한다. 두 문서와 '서버 순서(A 다음 B)' 문서를 내보낸다
function both(bytes: Uint8Array, aOps: Op[], bOps: Op[]) {
  const a = open(bytes);
  const b = open(bytes);
  const A = record(a, aOps);
  const B = record(b, bOps);
  const t = transform(A, B);
  play(a, t.second); // A 위에 B'
  play(b, t.first); // B 위에 A'
  // 엔진은 마지막 편집 자리를 캐럿으로 문서에 찍는다(문서 속성). 순서가 다르면 캐럿만 다르므로 같은 캐럿으로 맞춰 비교한다
  a.setCaretPosition(0, 0, 0);
  b.setCaretPosition(0, 0, 0);
  const out = { a: a.exportHwp(), b: b.exportHwp(), textA: texts(a), textB: texts(b) };
  a.free();
  b.free();
  return out;
}
function texts(doc: Doc): string[] {
  return Array.from({ length: doc.getParagraphCount(0) }, (_, i) => doc.getTextRange(0, i, 0, doc.getParagraphLength(0, i)));
}

describe('P4b 전제: 서로 다른 문단 편집은 순서를 바꿔도(번호 옮김) 같은 문서가 된다', () => {
  for (const kind of ['fixture', 'blank'] as const) {
    it(`글자 넣기·지우기·문단 나누기·합치기·여러 문단 지우기 (${kind})`, () => {
      const bytes = base(kind);
      // A 는 아래쪽(8~11), B 는 위쪽(2~5). 둘 다 문단 수를 바꾼다
      const aOps: Op[] = [
        { m: 'insertText', a: [0, 8, 0, '가나다'] },
        { m: 'splitParagraph', a: [0, 8, 2] },
        { m: 'insertText', a: [0, 9, 0, '새 문단'] },
        { m: 'mergeParagraph', a: [0, 11] },
        { m: 'deleteText', a: [0, 8, 0, 1] },
      ];
      const bOps: Op[] = [
        { m: 'insertText', a: [0, 2, 0, '라마'] },
        { m: 'splitParagraph', a: [0, 2, 1] },
        { m: 'splitParagraph', a: [0, 3, 1] },
        { m: 'deleteRange', a: [0, 4, 0, 5, 1] },
        { m: 'insertText', a: [0, 4, 0, '바'] },
      ];
      const r = both(bytes, aOps, bOps);
      expect(r.textB).toEqual(r.textA);
      expect(r.b).toEqual(r.a);
    });
  }

  it('무작위 200회: 두 사람이 서로 다른 문단 무리에서 글자·문단 편집을 섞어도 같은 문서가 된다', () => {
    const bytes = base('blank');
    let seed = 20261111;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const probe = open(bytes);
    let mismatch = 0;
    for (let round = 0; round < 200; round++) {
      // 문단 0~5 는 B, 7~13 은 A 차지. 문단 수가 바뀌면 각자 자기 무리 안에서만 고른다
      const n = probe.getParagraphCount(0);
      const pick = (who: 'A' | 'B', count: number) => (who === 'B' ? rnd(Math.min(6, count)) : 7 + rnd(Math.max(1, count - 7)));
      const gen = (who: 'A' | 'B'): Op[] => {
        const ops: Op[] = [];
        let count = n;
        for (let k = 0; k < 3; k++) {
          const p = pick(who, count);
          const r = rnd(4);
          if (r === 0) ops.push({ m: 'insertText', a: [0, p, 0, `${who}${round}`] });
          else if (r === 1) { ops.push({ m: 'splitParagraph', a: [0, p, 0] }); count += 1; }
          else if (r === 2 && p > (who === 'B' ? 0 : 7)) { ops.push({ m: 'mergeParagraph', a: [0, p] }); count -= 1; }
          else ops.push({ m: 'insertText', a: [0, p, 0, '·'] });
        }
        return ops;
      };
      const r = both(bytes, gen('A'), gen('B'));
      if (Buffer.compare(Buffer.from(r.a), Buffer.from(r.b)) !== 0) mismatch += 1;
    }
    probe.free();
    expect(mismatch).toBe(0);
  });

  it('서식(공용 목록)이 섞이면 순서를 바꾼 결과는 다를 수 있지만, 바탕으로 되돌려 서버 순서로 다시 하면 같다', () => {
    const bytes = base('fixture');
    const aOps: Op[] = [{ m: 'insertText', a: [0, 9, 0, '굵게'] }, { m: 'applyCharFormat', a: [0, 9, 0, 2, JSON.stringify({ bold: true })] }];
    const bOps: Op[] = [{ m: 'insertText', a: [0, 2, 0, '기울임'] }, { m: 'applyCharFormat', a: [0, 2, 0, 3, JSON.stringify({ italic: true })] }, { m: 'splitParagraph', a: [0, 2, 1] }];
    const swapped = both(bytes, aOps, bOps);
    console.log('서식이 섞일 때 순서만 바꿔도 같은가:', Buffer.compare(Buffer.from(swapped.a), Buffer.from(swapped.b)) === 0);
    expect(swapped.textB).toEqual(swapped.textA); // 글은 같다
    // B 의 화면: 바탕 저장본으로 되돌린 뒤 서버 순서(A, B')로 다시 한다
    const a = open(bytes);
    const A = record(a, aOps);
    const b = open(bytes);
    const snap = b.saveSnapshot();
    const B = record(b, bOps);
    b.restoreSnapshot(snap);
    const t = transform(A, B);
    play(b, A);
    play(b, t.second);
    play(a, t.second);
    expect(b.exportHwp()).toEqual(a.exportHwp());
    a.free();
    b.free();
  });

  it('큰 문서(5MB)에서 엔진 통째 저장·복원 시간', () => {
    const doc = open(new Uint8Array(readFileSync(fixture('issue7333-footer-picture.hwp'))));
    let t = performance.now();
    const snap = doc.saveSnapshot();
    const saveMs = performance.now() - t;
    doc.insertText(0, 0, 0, '가');
    t = performance.now();
    doc.restoreSnapshot(snap);
    const restoreMs = performance.now() - t;
    console.log(`저장 ${saveMs.toFixed(1)}ms, 복원 ${restoreMs.toFixed(1)}ms`);
    expect(doc.getTextRange(0, 0, 0, 1)).not.toBe('가');
    doc.free();
  });
});
