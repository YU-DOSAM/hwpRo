// 동시 편집(P4b) 문단 번호 옮기기: 편집기 문서 변경 메서드가 모두 분류되고, 영향·옮기기·두 묶음 맞추기가 맞는지 본다
import { describe, expect, it } from 'vitest';
import { MUTATING_METHODS } from '../../vendor/rhwp/rhwp-studio/src/core/mutation-method-registry.ts';
import { AUX, CLASSIFIED, anchorsOverlap, opAnchor, opCell, opKind, shiftOp, shiftPara, transform, type Batch } from './collab-shift.ts';

describe('collab-shift', () => {
  it('편집기의 문서 변경 메서드(141개)가 모두 분류되어 있고, 목록에 없는 이름은 없다', () => {
    expect(MUTATING_METHODS.filter((m) => !CLASSIFIED.has(m))).toEqual([]);
    expect([...CLASSIFIED].filter((m) => !MUTATING_METHODS.includes(m))).toEqual([]);
  });

  it('편집기 엔진 길목에서 기록되는 호출은 모두 분류되어 있다 (문서 변경 목록 밖의 복사·쪽 배치 등은 global)', async () => {
    // 기록기(hwpro-op-log)가 기록하는 것: 읽기·화면 설정·되돌리기용 저장을 뺀 엔진 길목의 모든 메서드
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../vendor/rhwp/rhwp-studio/src/core/wasm-bridge.ts', import.meta.url), 'utf8');
    const log = readFileSync(new URL('../../vendor/rhwp/rhwp-studio/src/core/hwpro-op-log.ts', import.meta.url), 'utf8');
    const listOf = (name: string) => new Set([...log.split(`const ${name}`)[1].split(']);')[0].matchAll(/'(\w+)'/g)].map((m) => m[1]));
    const read = /^(?!findOrCreate)(get|is|has|render|export|find|search|hitTest|measure|list|compute|resolve|query|can(?!cel)|check|validate|dump|debug|trace|count|navigate|moveVertical|clipboardHas|pageHas)/;
    // 기록기의 읽기 규칙과 같아야 한다 (다르면 이 시험이 기록되는 호출을 놓친다)
    expect(log).toContain(read.source);
    const skip = new Set([...listOf('NOT_DOCUMENT'), ...listOf('UNREPRODUCIBLE'), 'if', 'for', 'while', 'switch', 'return', 'catch']);
    const recorded = [...new Set([...src.matchAll(/\n {2}(?:async )?([a-zA-Z_]\w*)\(/g)].map((m) => m[1]))].filter((n) => !read.test(n) && !skip.has(n));
    expect(recorded.filter((m) => !CLASSIFIED.has(m) && !AUX.has(m))).toEqual([]);
    expect(opKind('flushDeferredPagination')).toBe('global');
  });

  it('모르는 편집은 가장 조심스러운 exclusive', () => {
    expect(opKind('insertText')).toBe('text');
    expect(opKind('applyCharFormat')).toBe('para');
    expect(opKind('setPageDef')).toBe('global');
    expect(opKind('replaceAll')).toBe('exclusive');
    expect(opKind('somethingNew')).toBe('exclusive');
  });

  it('건드린 문단: 본문·표 칸은 (구역, 문단), 합치기는 앞 문단까지, 여러 문단 지우기는 그 범위, 표 만들기는 객체 안 자리', () => {
    expect(opAnchor({ m: 'insertText', a: [1, 5, 0, '가'] })).toEqual({ sec: 1, lo: 5, hi: 5, text: true });
    expect(opAnchor({ m: 'insertTextInCell', a: [0, 7, 0, 3, 0, 0, '가'] })).toEqual({ sec: 0, lo: 7, hi: 7, cell: { ctrl: 0, cell: 3 } });
    expect(opAnchor({ m: 'mergeParagraph', a: [0, 4] })).toEqual({ sec: 0, lo: 3, hi: 4 });
    expect(opAnchor({ m: 'deleteRange', a: [0, 6, 2, 3, 0] })).toEqual({ sec: 0, lo: 3, hi: 6 });
    expect(opAnchor({ m: 'createTableEx', a: [{ sectionIdx: 0, paraIdx: 9, charOffset: 0, rowCount: 2, colCount: 2 }] })).toEqual({ sec: 0, lo: 9, hi: 9 });
    expect(opAnchor({ m: 'setPageDef', a: [0, {}] })).toBeNull();
  });

  it('표 칸 안 편집은 칸까지(맨 바깥 표 기준), 표 구조·본문 편집은 문단 전체', () => {
    expect(opAnchor({ m: 'insertTextInCell', a: [0, 7, 1, 3, 0, 0, '가'] })).toEqual({ sec: 0, lo: 7, hi: 7, cell: { ctrl: 1, cell: 3 } });
    expect(opAnchor({ m: 'splitParagraphInCell', a: [0, 7, 0, 5, 2, 1] })).toEqual({ sec: 0, lo: 7, hi: 7, cell: { ctrl: 0, cell: 5 } });
    // 칸 경로: JSON 글이든 배열이든 첫 항목(맨 바깥 표의 칸). 중첩 표 안이어도 바깥 칸으로 잠근다
    const path = JSON.stringify([{ controlIndex: 0, cellIndex: 9, cellParaIndex: 2 }, { controlIndex: 1, cellIndex: 0, cellParaIndex: 0 }]);
    expect(opAnchor({ m: 'insertTextInCellByPath', a: [0, 4, path, 0, '가'] })).toEqual({ sec: 0, lo: 4, hi: 4, cell: { ctrl: 0, cell: 9 } });
    expect(opCell({ m: 'setCellPicturePropertiesByPath', a: [0, 4, [{ controlIndex: 2, cellIndex: 1, cellParaIndex: 0 }], 0, {}] })).toEqual({ ctrl: 2, cell: 1 });
    expect(opCell({ m: 'insertPicture', a: [0, 4, 0, path] })).toEqual({ ctrl: 0, cell: 9 });
    expect(opCell({ m: 'insertPicture', a: [0, 4, 0, ''] })).toBeNull(); // 본문에 넣는 그림
    expect(opCell({ m: 'setTablePropertiesByPath', a: [0, 4, '[]', {}] })).toBeNull(); // 맨 바깥 표 자체
    // 표 구조를 바꾸는 편집은 문단 전체 (칸 번호가 바뀌므로 그 표의 누구와도 겹친다)
    for (const m of ['insertTableRow', 'deleteTableRow', 'mergeTableCells', 'splitTableCell', 'deleteTableControl', 'resizeTableCells', 'setTableProperties']) {
      expect(opAnchor({ m, a: [0, 7, 0, 1, 1] })).toEqual({ sec: 0, lo: 7, hi: 7 });
    }
  });

  it('칸 단위로 고치는 편집은 모두 분류된 편집이다 (빠지면 잠금 검사가 문단 전체로만 본다)', () => {
    const cellOps = ['insertTextInCell', 'deleteTextInCell', 'applyCharFormatInCell', 'setCellProperties', 'insertTextInCellByPath', 'assignPictureImage', 'insertPicture', 'setFormValueInCell'];
    for (const m of cellOps) expect(CLASSIFIED.has(m)).toBe(true);
  });

  it('본문 글자 자리: 글자 넣기·서식, 개체를 지우지 않는 지우기. 문단 수가 바뀌거나 개체를 지울 수 있으면 문단 전체', () => {
    expect(opAnchor({ m: 'applyCharFormat', a: [0, 5, 0, 3, '{}'] })).toEqual({ sec: 0, lo: 5, hi: 5, text: true });
    expect(opAnchor({ m: 'deleteText', a: [0, 5, 0, 1], t: true })).toEqual({ sec: 0, lo: 5, hi: 5, text: true });
    expect(opAnchor({ m: 'deleteText', a: [0, 5, 0, 1] })).toEqual({ sec: 0, lo: 5, hi: 5 }); // 표 글자를 지울 수도 있다
    expect(opAnchor({ m: 'insertText', a: [0, 5, 0, '가\n나'], d: 1 })).toEqual({ sec: 0, lo: 5, hi: 5 }); // 문단이 늘었다
    expect(opAnchor({ m: 'splitParagraph', a: [0, 5, 1] })).toEqual({ sec: 0, lo: 5, hi: 5 });
    const t = { sec: 0, lo: 5, hi: 5, text: true };
    expect(anchorsOverlap(t, { sec: 0, lo: 5, hi: 5, cell: { ctrl: 0, cell: 2 } })).toBe(false); // 표 제목과 표 칸
    expect(anchorsOverlap(t, t)).toBe(true);
    expect(anchorsOverlap(t, { sec: 0, lo: 5, hi: 5 })).toBe(true);
  });

  it('겹침: 같은 문단이라도 칸이 다르면 겹치지 않고, 같은 칸·문단 전체와는 겹친다', () => {
    const c = (cell: number) => ({ sec: 0, lo: 7, hi: 7, cell: { ctrl: 0, cell } });
    expect(anchorsOverlap(c(1), c(2))).toBe(false);
    expect(anchorsOverlap(c(1), c(1))).toBe(true);
    expect(anchorsOverlap(c(1), { sec: 0, lo: 7, hi: 7, cell: { ctrl: 1, cell: 1 } })).toBe(false); // 같은 문단의 다른 표
    expect(anchorsOverlap(c(1), { sec: 0, lo: 7, hi: 7 })).toBe(true); // 문단 전체(표 구조·본문 글자)
    expect(anchorsOverlap(c(1), { sec: 0, lo: 5, hi: 8 })).toBe(true); // 범위 선택
    expect(anchorsOverlap(c(1), { sec: 0, lo: 8, hi: 8 })).toBe(false);
    expect(anchorsOverlap(c(1), { sec: 1, lo: 7, hi: 7, cell: { ctrl: 0, cell: 1 } })).toBe(false); // 다른 구역
  });

  it('영향 뒤 문단만 옮긴다(다른 구역은 그대로)', () => {
    const e = { sec: 0, lo: 3, hi: 3, d: 2 };
    expect([2, 3, 4].map((q) => shiftPara(0, q, e))).toEqual([2, 3, 6]);
    expect(shiftPara(1, 9, e)).toBe(9);
    expect(shiftOp({ m: 'deleteRange', a: [0, 5, 0, 7, 1] }, e).a).toEqual([0, 7, 0, 9, 1]);
    expect(shiftOp({ m: 'createTableEx', a: [{ sectionIdx: 0, paraIdx: 8 }] }, e).a).toEqual([{ sectionIdx: 0, paraIdx: 10 }]);
  });

  it('묶음 안 앞 편집이 문단을 지운 뒤의 번호도 맞춘다', () => {
    // A: 문단 10 을 나눔. B: 문단 2 를 지우고(뒤가 하나씩 당겨짐) 원래 11 이던 문단(지금 10)에 글자
    const A: Batch = { ops: [{ m: 'splitParagraph', a: [0, 10, 1] }], effects: [{ sec: 0, lo: 10, hi: 10, d: 1 }] };
    const B: Batch = {
      ops: [{ m: 'deleteParagraph', a: [0, 2] }, { m: 'insertText', a: [0, 10, 0, '가'] }],
      effects: [{ sec: 0, lo: 2, hi: 2, d: -1 }, null],
    };
    const t = transform(A, B);
    // A 먼저 한 문서에서 원래 11 은 12, 그 위에 B 의 지우기로 11
    expect(t.second.ops[1].a[1]).toBe(11);
    // B 먼저 한 문서에서 A 의 나누기(원래 10)는 9
    expect(t.first.ops[0].a[1]).toBe(9);
  });
});
