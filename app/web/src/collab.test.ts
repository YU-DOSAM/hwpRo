// 동시 편집 한 사람 몫(CoEdit): 문서 전체를 올리는 동안은 확정 상태가 아니고, 올리는 사이 친 편집도 버리지 않는다
import { describe, expect, it } from 'vitest';
import { CoEdit, type CoStudio } from './collab.ts';
import type { Op } from './collab-shift.ts';

// 엔진 없이 기록만 흉내 내는 편집기
function fakeStudio() {
  let buffer: Op[] = [];
  let unsafe = false;
  let snaps = 0;
  const studio: CoStudio = {
    takeOps: () => {
      const out = { ops: buffer, unsafe };
      buffer = [];
      unsafe = false;
      return out;
    },
    rebase: (snap) => ({ snap, ok: true, pendingOk: true }),
    saveSnapshot: () => ++snaps,
    discardSnapshot: () => {},
    position: () => null,
    moveCaret: () => {},
    clearHistory: () => {},
  };
  return {
    studio,
    type: (op: Op) => buffer.push(op),
    undo: () => { unsafe = true; }, // 스냅샷 되돌리기 → 기록으로 다시 할 수 없는 편집
    left: () => buffer.length,
  };
}

function setup() {
  const f = fakeStudio();
  const pushed: number[] = [];
  let unsafeCalls = 0;
  const co = new CoEdit(f.studio, {
    pushOps: async (base) => { pushed.push(base); return base + 1; },
    opsSince: async () => [],
  }, 'me', 5, { notice: () => {}, reload: () => { throw new Error('reload'); }, unsafe: () => { unsafeCalls += 1; } });
  return { f, co, pushed, unsafe: () => unsafeCalls };
}

describe('CoEdit 문서 전체 올리기', () => {
  it('올리는 동안은 idle 이 아니다(대표가 새 내용을 옛 번호로 저장하지 않게, CI #107)', () => {
    const { f, co, unsafe } = setup();
    f.undo();
    expect(co.idle).toBe(false);
    expect(unsafe()).toBe(1);
    co.wholeDone(6);
    expect(co.idle).toBe(true);
    expect(co.rev).toBe(6);
  });

  it('올리는 사이 친 편집은 버리지 않고, 올린 뒤 그것까지 다시 통째로 올린다', () => {
    const { f, co, unsafe, pushed } = setup();
    f.undo();
    expect(co.idle).toBe(false);
    f.type({ m: 'insertText', a: [0, 0, 0, '가'] });
    expect(co.idle).toBe(false);
    expect(f.left()).toBe(1); // 기록에 그대로 남아 있다
    expect(unsafe()).toBe(1);
    co.wholeDone(6);
    expect(unsafe()).toBe(2); // 그 편집까지 담아 다시 올린다
    expect(co.idle).toBe(false);
    co.wholeDone(7);
    expect(co.idle).toBe(true);
    expect(co.rev).toBe(7);
    expect(pushed).toEqual([]); // 편집 묶음으로는 따로 보내지 않았다(두 번 들어가지 않게)
  });

  it('저장 전 flush 는 올리기가 끝날 때까지 기다린다', async () => {
    const { f, co } = setup();
    f.undo();
    const done = co.flush(2000);
    setTimeout(() => co.wholeDone(6), 100);
    expect(await done).toBe(true);
    expect(co.rev).toBe(6);
  });
});
