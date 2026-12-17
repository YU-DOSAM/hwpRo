// 문서별 방(P4b 동시 편집) 규칙: 커서·문단 잠금, 편집 묶음 순서(바탕 번호 비교·잠금 검사·커서 옮기기), 사본·기록, 저장 대표, 끊김 유예
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Effect, Op } from '../../web/src/collab-shift.ts';
import { LiveRooms, parseEffects, type LiveEvent, type LiveUser } from '../src/live.ts';

const KIM: LiveUser = { id: 'kim', name: '김철수', role: 'editor' };
const LEE: LiveUser = { id: 'lee', name: '이영희', role: 'editor' };
const PARK: LiveUser = { id: 'park', name: '박열람', role: 'viewer' };
const MASTER: LiveUser = { id: 'Master', name: '마스터', role: 'master' };
const DOC = '공유/회의록.hwp';

// 한 사람의 브라우저: 받은 사건을 모아 둔다
function browser() {
  const events: LiveEvent[] = [];
  const send = (e: LiveEvent) => { events.push(e); };
  const last = (type: string) => [...events].reverse().find((e) => e.type === type)?.data as any;
  return { events, send, last };
}

let rooms: LiveRooms;
beforeEach(() => {
  vi.useFakeTimers();
  rooms = new LiveRooms({ graceMs: 30_000 });
});
afterEach(() => vi.useRealTimers());

const text = (para: number, t = '가'): Op => ({ m: 'insertText', a: [0, para, 0, t] });
const split = (para: number): Op => ({ m: 'splitParagraph', a: [0, para, 0] });
const grow = (para: number): Effect => ({ sec: 0, lo: para, hi: para, d: 1 });
const cursorOf = (client: string) => rooms.stateOf(DOC)!.members.find((m) => m.client === client)!.cursor;

// 두 편집자가 들어와 사본(번호 0)이 있는 방
function twoEditors() {
  const kb = browser();
  const lb = browser();
  const kim = rooms.join(DOC, KIM, kb.send);
  const lee = rooms.join(DOC, LEE, lb.send);
  rooms.checkpoint(DOC, kim, 0, new Uint8Array([1]));
  return { kim, lee, kb, lb };
}

describe('커서와 문단 잠금', () => {
  it('편집자의 커서는 모두에게 보이고, 열람자는 커서를 두지 않는다', () => {
    const { kim, lb } = twoEditors();
    const park = rooms.join(DOC, PARK, browser().send);
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 3, hi: 3 });
    rooms.cursor(DOC, park, 0, { sec: 0, lo: 5, hi: 5 });
    expect(lb.last('state').members.find((m: any) => m.client === kim).cursor).toEqual({ sec: 0, lo: 3, hi: 3 });
    expect(cursorOf(park)).toBeNull();
  });

  it('남이 먼저 들어온 문단을 건드리는 묶음은 LOCKED, 내가 먼저면 받는다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 3, hi: 3 });
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 3, hi: 3 }); // 이영희는 나중에 들어옴
    expect(() => rooms.pushOps(DOC, lee, 0, [text(3)], [null], 10)).toThrow(/김철수님이 고치고/);
    expect(rooms.pushOps(DOC, kim, 0, [text(3)], [null], 10)).toBe(1);
  });

  it('합치기는 앞 문단까지, 여러 문단 지우기는 그 범위의 잠금을 본다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 4, hi: 4 });
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'mergeParagraph', a: [0, 5] }], [{ sec: 0, lo: 4, hi: 5, d: -1 }], 10)).toThrow(/LOCKED|고치고/);
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'deleteRange', a: [0, 2, 0, 6, 0] }], [{ sec: 0, lo: 2, hi: 6, d: -4 }], 10)).toThrow(/고치고/);
    expect(rooms.pushOps(DOC, kim, 0, [{ m: 'mergeParagraph', a: [0, 6] }], [{ sec: 0, lo: 5, hi: 6, d: -1 }], 10)).toBe(1);
  });

  it('여러 문단을 마음대로 건드리는 편집(모두 바꾸기)은 다른 편집자 커서가 있으면 못 한다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 9, hi: 9 });
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'replaceAll', a: ['가', '나', false] }], [null], 10)).toThrow(/함께 고치고/);
    rooms.cursor(DOC, lee, 0, null);
    expect(rooms.pushOps(DOC, kim, 0, [{ m: 'replaceAll', a: ['가', '나', false] }], [null], 10)).toBe(1);
  });

  it('받은 묶음이 문단 수를 바꾸면 다른 사람 커서를 옮긴다(묶음 안 차례대로)', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 8, hi: 9 });
    rooms.pushOps(DOC, kim, 0, [split(2), split(3), text(4)], [grow(2), grow(3), null], 10);
    expect(cursorOf(lee)).toEqual({ sec: 0, lo: 10, hi: 11 });
  });

  it('늦게 온 커서 알림(옛 번호 기준)은 그 뒤 다른 사람 편집만큼 옮겨 둔다', () => {
    const { kim, lee } = twoEditors();
    rooms.pushOps(DOC, kim, 0, [split(1)], [grow(1)], 10); // 번호 1
    rooms.pushOps(DOC, lee, 1, [text(7)], [null], 10); // 번호 2 (이영희 자기 것)
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 5, hi: 5 }); // 번호 0 기준 → 김철수의 나누기만큼
    expect(cursorOf(lee)).toEqual({ sec: 0, lo: 6, hi: 6 });
  });
});

describe('표 칸 단위 잠금 (사용자 보고 2026-11-25: 쪽 전체가 표 하나인 문서에서 같은 표의 다른 칸도 막혔다)', () => {
  const inCell = (para: number, ctrl: number, cell: number, t = '가'): Op => ({ m: 'insertTextInCell', a: [0, para, ctrl, cell, 0, 0, t] });
  const at = (para: number, ctrl: number, cell: number) => ({ sec: 0, lo: para, hi: para, cell: { ctrl, cell } });

  it('같은 표의 다른 칸은 함께 고치고, 같은 칸은 먼저 온 사람만', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, kim, 0, at(5, 0, 1));
    rooms.cursor(DOC, lee, 0, at(5, 0, 2));
    expect(rooms.pushOps(DOC, kim, 0, [inCell(5, 0, 1)], [null], 10)).toBe(1);
    expect(rooms.pushOps(DOC, lee, 1, [inCell(5, 0, 2)], [null], 10)).toBe(2);
    expect(() => rooms.pushOps(DOC, lee, 2, [inCell(5, 0, 1)], [null], 10)).toThrow(/김철수님이 고치고/);
  });

  it('표 구조를 바꾸거나 문단 전체를 건드리는 편집은 그 표 칸에 남이 있으면 막는다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, at(5, 0, 2));
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'insertTableRow', a: [0, 5, 0, 1, true] }], [null], 10)).toThrow(/이영희님이 고치고/);
    expect(() => rooms.pushOps(DOC, kim, 0, [split(5)], [grow(5)], 10)).toThrow(/이영희님이 고치고/);
    // 표가 든 문단의 본문 글자 지우기는 표를 지울 수도 있어 막는다(개체를 안 지우면 t 표시 → 괜찮다)
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'deleteText', a: [0, 5, 0, 1] }], [null], 10)).toThrow(/이영희님이 고치고/);
    expect(rooms.pushOps(DOC, kim, 0, [text(6)], [null], 10)).toBe(1); // 다음 문단은 괜찮다
  });

  it('내 커서가 같은 표의 다른 칸에 먼저 있었어도, 표 구조 편집은 남이 그 표에 있으면 막는다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, kim, 0, at(5, 0, 1)); // 김철수가 먼저
    rooms.cursor(DOC, lee, 0, at(5, 0, 6));
    expect(() => rooms.pushOps(DOC, kim, 0, [{ m: 'insertTableRow', a: [0, 5, 0, 0, true] }], [null], 10)).toThrow(/이영희님이 고치고/);
  });

  it('표 제목이 표와 한 문단이어도: 제목(본문 글자)과 칸은 함께 고친다. 제목을 고치는 둘은 겹친다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, at(5, 0, 2));
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 5, hi: 5, text: true });
    expect(rooms.pushOps(DOC, kim, 0, [text(5)], [null], 10)).toBe(1);
    expect(rooms.pushOps(DOC, kim, 1, [{ m: 'deleteText', a: [0, 5, 0, 1], t: true }], [null], 10)).toBe(2);
    expect(rooms.pushOps(DOC, lee, 2, [inCell(5, 0, 2)], [null], 10)).toBe(3);
    expect(() => rooms.pushOps(DOC, lee, 3, [text(5)], [null], 10)).toThrow(/김철수님이 고치고/);
  });

  it('본문 글자에 커서(문단 전체)를 둔 사람이 있으면 그 문단 표의 칸도 못 고친다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 5, hi: 5 });
    expect(() => rooms.pushOps(DOC, kim, 0, [inCell(5, 0, 1)], [null], 10)).toThrow(/이영희님이 고치고/);
  });

  it('같은 문단 안에서 칸만 옮겨도 새로 들어온 것으로 친다(먼저 있던 사람이 잠금 주인)', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, at(5, 0, 2));
    rooms.cursor(DOC, kim, 0, at(5, 0, 1));
    rooms.cursor(DOC, kim, 0, at(5, 0, 2)); // 이영희가 있던 칸으로
    expect(() => rooms.pushOps(DOC, kim, 0, [inCell(5, 0, 2)], [null], 10)).toThrow(/이영희님이 고치고/);
    expect(rooms.pushOps(DOC, lee, 0, [inCell(5, 0, 2)], [null], 10)).toBe(1);
  });

  it('칸 커서도 앞 문단 수가 바뀌면 문단 번호만 옮기고 칸은 그대로', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, lee, 0, at(5, 1, 4));
    rooms.pushOps(DOC, kim, 0, [split(2)], [grow(2)], 10);
    expect(cursorOf(lee)).toEqual(at(6, 1, 4));
  });
});

describe('편집 묶음 순서', () => {
  it('사본이 없으면 먼저 사본(번호 0)을 올려야 한다', () => {
    const kim = rooms.join(DOC, KIM, browser().send);
    expect(() => rooms.pushOps(DOC, kim, 0, [text(0)], [null], 10)).toThrow(/문서 전체/);
    rooms.checkpoint(DOC, kim, 0, new Uint8Array([1]));
    expect(rooms.pushOps(DOC, kim, 0, [text(0)], [null], 10)).toBe(1);
  });

  it('바탕 번호 뒤에 다른 사람 묶음이 끼었으면 REBASE, 내 것만 끼었으면 받는다', () => {
    const { kim, lee, lb } = twoEditors();
    expect(rooms.pushOps(DOC, kim, 0, [text(1)], [null], 10)).toBe(1);
    expect(rooms.pushOps(DOC, kim, 0, [text(1)], [null], 10)).toBe(2); // 김철수 자기 것만 끼어 있다
    expect(() => rooms.pushOps(DOC, lee, 0, [text(5)], [null], 10)).toThrow(/다른 사람 편집/);
    expect(rooms.pushOps(DOC, lee, 2, [text(5)], [null], 10)).toBe(3);
    // 이영희는 김철수 묶음을 보낸 사람과 영향까지 받는다
    expect(lb.events.filter((e) => e.type === 'ops').map((e: any) => [e.data.rev, e.data.client])).toEqual([[1, kim], [2, kim]]);
  });

  it('늦게 온 사람은 사본 + 그 뒤 기록으로 따라잡는다. 기록이 남지 않은 번호면 null', () => {
    const { kim } = twoEditors();
    rooms.pushOps(DOC, kim, 0, [text(1)], [null], 10);
    rooms.pushOps(DOC, kim, 1, [split(1)], [grow(1)], 10);
    expect(rooms.latest(DOC)!.rev).toBe(0);
    expect(rooms.opsSince(DOC, 0)!.map((e) => e.rev)).toEqual([1, 2]);
    expect(rooms.opsSince(DOC, 0)![1].effects).toEqual([grow(1)]);
    expect(rooms.opsSince(DOC, 5)).toBeNull();
  });

  it('대표가 올린 사본(번호 2)은 사본만 바꾸고 기록은 따라잡을 만큼 남긴다. 더 옛 번호는 거절', () => {
    const { kim } = twoEditors();
    rooms.pushOps(DOC, kim, 0, [text(1)], [null], 10);
    rooms.pushOps(DOC, kim, 1, [text(1)], [null], 10);
    rooms.checkpoint(DOC, kim, 2, new Uint8Array([2]));
    expect(rooms.latest(DOC)).toEqual({ rev: 2, bytes: new Uint8Array([2]) });
    expect(rooms.opsSince(DOC, 0)!.length).toBe(2);
    expect(() => rooms.checkpoint(DOC, kim, 1, new Uint8Array([3]))).toThrow(/더 새 사본/);
  });

  it('문서를 통째로 바꾸면 다른 사람에게 다시 받으라고 알리고 기록을 비운다. 남 묶음이 끼었으면 REBASE', () => {
    const { kim, lee, lb } = twoEditors();
    rooms.pushOps(DOC, lee, 0, [text(1)], [null], 10);
    expect(() => rooms.replace(DOC, kim, 0, new Uint8Array([5]))).toThrow(/다른 사람 편집/);
    expect(rooms.replace(DOC, kim, 1, new Uint8Array([5]))).toBe(2);
    expect(lb.last('rev')).toEqual({ rev: 2 });
    expect(rooms.opsSince(DOC, 1)).toBeNull();
    expect(rooms.opsSince(DOC, 2)).toEqual([]);
  });

  it('열람자는 묶음·사본을 올릴 수 없다', () => {
    const { kim } = twoEditors();
    const park = rooms.join(DOC, PARK, browser().send);
    expect(() => rooms.pushOps(DOC, park, 0, [text(0)], [null], 10)).toThrow(/열람자/);
    expect(() => rooms.checkpoint(DOC, park, 0, new Uint8Array([1]))).toThrow(/열람자/);
    void kim;
  });

  it('어긋났다고 알리면 대표에게 새 사본을 부탁하고, 올라오면 그 사람에게 reload 를 보낸다', () => {
    const { kim, lee, kb, lb } = twoEditors();
    rooms.requestResync(DOC, lee);
    expect(kb.last('checkpoint')).toEqual({});
    rooms.checkpoint(DOC, kim, 0, new Uint8Array([4]));
    expect(lb.last('reload')).toEqual({ rev: 0 });
  });

  it('영향 목록 검사: 편집 수와 같아야 하고 정수만', () => {
    expect(parseEffects([null, { sec: 0, lo: 1, hi: 1, d: 1 }], 2)).toEqual([null, { sec: 0, lo: 1, hi: 1, d: 1 }]);
    expect(() => parseEffects([null], 2)).toThrow();
    expect(() => parseEffects([{ sec: 0, lo: 2, hi: 1, d: 1 }], 1)).toThrow();
    expect(() => parseEffects([{ sec: 0, lo: 1, hi: 1, d: 0.5 }], 1)).toThrow();
  });
});

describe('문서 목록의 편집 중 알림 (화면 현대화 2026-11-26)', () => {
  it('고치는 사람(커서)이 바뀔 때만 알리고, 모두 나가면 빈 목록으로 한 번 알린다', () => {
    const got: [string, string[]][] = [];
    rooms.onEditors = (path, names) => got.push([path, names]);
    const { kim, lee } = twoEditors();
    expect(got).toEqual([]); // 열기만 해서는 알리지 않는다
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 1, hi: 1 });
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 2, hi: 2 }); // 같은 사람이 자리만 옮김 → 알리지 않는다
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 5, hi: 5 });
    expect(got).toEqual([[DOC, ['김철수']], [DOC, ['김철수', '이영희']]]);
    rooms.leave(DOC, lee); // 커서가 있어 유예 중 → 연결이 끊긴 사람은 빠진다
    rooms.leave(DOC, kim);
    vi.advanceTimersByTime(31_000);
    expect(got.at(-1)).toEqual([DOC, []]);
  });
});

describe('저장 대표와 끊김', () => {
  it('대표는 마스터, 없으면 먼저 들어온 편집자. 대표만 저장하고, 대표가 나가면 다음 사람이 잇는다', () => {
    const { kim, lee } = twoEditors();
    expect(rooms.stateOf(DOC)!.saver!.name).toBe('김철수');
    expect(() => rooms.canSave(DOC, lee, 'lee')).toThrow(/김철수님의 화면이 저장/);
    rooms.canSave(DOC, kim, 'kim');
    const master = rooms.join(DOC, MASTER, browser().send);
    expect(rooms.stateOf(DOC)!.saver!.client).toBe(master);
    rooms.leave(DOC, master);
    rooms.leave(DOC, kim); // 커서가 없으면 바로 나간다
    expect(rooms.stateOf(DOC)!.saver!.name).toBe('이영희');
  });

  it('저장한 etag·번호·캐럿을 모두에게 알린다 (-1·범위 밖이면 모름)', () => {
    const { kim, lb } = twoEditors();
    rooms.pushOps(DOC, kim, 0, [text(1)], [null], 10);
    rooms.saved(DOC, kim, '"e1"', [0, 1, 2], 1);
    expect(lb.last('state')).toMatchObject({ etag: '"e1"', etagRev: 1, etagCaret: [0, 1, 2] });
    rooms.saved(DOC, kim, '"e2"', null, 9);
    expect(rooms.stateOf(DOC)!.etagRev).toBe(-1);
  });

  it('커서가 있는 편집자의 연결이 끊기면 30초 동안 잠금을 지키고, 그 안에 다시 붙으면 이어 간다', () => {
    const { kim, lee } = twoEditors();
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 2, hi: 2 });
    rooms.leave(DOC, kim);
    expect(() => rooms.pushOps(DOC, lee, 0, [text(2)], [null], 10)).toThrow(/고치고/);
    expect(rooms.join(DOC, KIM, browser().send, kim)).toBe(kim);
    vi.advanceTimersByTime(31_000);
    expect(cursorOf(kim)).toEqual({ sec: 0, lo: 2, hi: 2 });
    rooms.leave(DOC, kim);
    vi.advanceTimersByTime(31_000);
    expect(rooms.stateOf(DOC)!.members.map((m) => m.name)).toEqual(['이영희']);
    expect(rooms.pushOps(DOC, lee, 0, [text(2)], [null], 10)).toBe(1);
  });

  it('다른 사람의 클라이언트 번호로는 이어 붙지 못한다', () => {
    const { kim } = twoEditors();
    expect(rooms.join(DOC, LEE, browser().send, kim)).not.toBe(kim);
  });

  it('문서 목록의 "편집 중"은 커서가 있는 편집자 이름', () => {
    const { kim, lee } = twoEditors();
    expect(rooms.editorOf(DOC)).toBeNull();
    rooms.cursor(DOC, kim, 0, { sec: 0, lo: 0, hi: 0 });
    expect(rooms.editorOf(DOC)).toBe('김철수');
    rooms.cursor(DOC, lee, 0, { sec: 0, lo: 4, hi: 4 });
    expect(rooms.editorOf(DOC)).toBe('김철수 외 1명');
  });

  it('모두 나가면 방과 사본을 지운다', () => {
    const { kim, lee } = twoEditors();
    rooms.leave(DOC, kim);
    rooms.leave(DOC, lee);
    expect(rooms.stateOf(DOC)).toBeNull();
    expect(rooms.latest(DOC)).toBeNull();
  });
});
