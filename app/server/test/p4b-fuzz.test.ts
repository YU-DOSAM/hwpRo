// P4b 퍼징 [308]: 가상 사용자 셋이 각자 엔진(Node)으로 문서를 열고, 자기 문단을 잠근 뒤 무작위로 1,000번 고친다.
// 서버(LiveRooms)와 주고받는 요청·응답·알림은 무작위로 늦게 섞어 배달한다. 끝나면 모두의 문서가 바이트까지 같아야 한다
import { describe, expect, it } from 'vitest';
import { CoEdit, type CoEntry, type CoPos, type CoStudio } from '../../web/src/collab.ts';
import { anchorsOverlap, type Anchor, type Effect, type Op } from '../../web/src/collab-shift.ts';
import { LiveRooms, type LiveEvent, type LiveUser } from '../src/live.ts';
import { loadEngine } from '../src/engine.ts';
import { HttpError } from '../src/paths.ts';

type Doc = InstanceType<ReturnType<typeof loadEngine>['HwpDocument']>;
const DOC = '퍼징.hwp';

// 시험용 편집기: 엔진 문서 하나 + 내 편집 기록 + 캐럿(본문 문단)
class FakeStudio implements CoStudio {
  doc: Doc;
  buffer: (Op & { d?: number })[] = [];
  caret: CoPos = { sectionIndex: 0, paragraphIndex: 0, charOffset: 0 };
  constructor(bytes: Uint8Array) {
    this.doc = new (loadEngine().HwpDocument)(bytes);
  }
  private call(op: Op) {
    (this.doc as unknown as Record<string, (...a: unknown[]) => unknown>)[op.m](...op.a);
  }
  /** 사용자가 고친다: 엔진에 하고 기록한다(편집기 기록기와 같은 일) */
  edit(op: Op) {
    const before = this.doc.getParagraphCount(0);
    // 편집기 기록기처럼: 본문 글자 지우기가 개체를 건드리지 않으면 t
    if (op.m === 'deleteText') {
      const [, p, off, count] = op.a as number[];
      const at: number[] = JSON.parse(this.doc.getControlTextPositions(0, p));
      if (!at.some((x) => x >= off && x < off + count)) op = { ...op, t: true };
    }
    this.call(op);
    const d = this.doc.getParagraphCount(0) - before;
    this.buffer.push(d ? { ...op, d } : op);
  }
  takeOps() {
    const ops = this.buffer;
    this.buffer = [];
    return { ops, unsafe: false };
  }
  rebased = 0; // 내 대기 편집을 되돌려 다시 한 횟수
  rebase(snap: number | null, confirmed: Op[][], pending: Op[][]) {
    if (pending.length) this.rebased += 1;
    try {
      if (snap !== null) this.doc.restoreSnapshot(snap);
      for (const ops of confirmed) for (const op of ops) this.call(op);
    } catch {
      return { snap, ok: false, pendingOk: false };
    }
    if (snap !== null) this.doc.discardSnapshot(snap);
    const next = this.doc.saveSnapshot();
    try {
      for (const ops of pending) for (const op of ops) this.call(op);
      return { snap: next, ok: true, pendingOk: true };
    } catch {
      this.doc.restoreSnapshot(next);
      return { snap: next, ok: true, pendingOk: false };
    }
  }
  saveSnapshot() { return this.doc.saveSnapshot(); }
  discardSnapshot(id: number) { this.doc.discardSnapshot(id); }
  position() { return { ...this.caret }; }
  moveCaret(pos: CoPos) { this.caret = { ...pos }; }
  clearHistory() {}
  paras() { return this.doc.getParagraphCount(0); }
  /** 표가 든 본문 문단 (없으면 -1) */
  tablePara() {
    for (let p = 0; p < this.paras(); p++) {
      try {
        this.doc.getTableDimensions(0, p, 0);
        return p;
      } catch { /* 표 없음 */ }
    }
    return -1;
  }
  cellCount(tp: number) { return JSON.parse(this.doc.getTableDimensions(0, tp, 0)).cellCount as number; }
}

// 씨앗을 정한 난수
function rng(seed: number) {
  let s = seed;
  return (n: number) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) % n);
}

function baseDoc(table: boolean): Uint8Array {
  const doc = loadEngine().HwpDocument.createEmpty();
  doc.createBlankDocument();
  for (let i = 0; i < 20; i++) {
    doc.insertText(0, i, 0, `문단${i}`);
    doc.splitParagraph(0, i, doc.getParagraphLength(0, i));
  }
  if (table) doc.createTable(0, 10, 0, 3, 4); // 칸 12개짜리 표 (쪽 전체가 표인 문서처럼 여러 사람이 한 표를 고친다)
  const bytes = doc.exportHwp();
  doc.free();
  return bytes;
}

async function fuzz(seed: number, steps: number, table = false) {
  const rnd = rng(seed);
  const rooms = new LiveRooms({ graceMs: 60_000 });
  const bytes = baseDoc(table);
  const tasks: (() => void)[] = []; // 배달을 기다리는 일(요청 도착·응답·알림)
  const users = ['가', '나', '다'].map((name, i) => {
    const user: LiveUser = { id: `u${i}`, name, role: 'editor' };
    const inbox: LiveEvent[] = [];
    const client = rooms.join(DOC, user, (e) => { inbox.push(e); tasks.push(() => deliver()); });
    const studio = new FakeStudio(bytes);
    const notices: string[] = [];
    let co!: CoEdit;
    const deliver = () => {
      const e = inbox.shift();
      if (e?.type === 'ops') co.receive(e.data as CoEntry);
    };
    co = new CoEdit(studio, {
      pushOps: (base: number, ops: Op[], effects: (Effect | null)[]) => new Promise<number>((resolve, reject) => {
        // 요청이 늦게 도착하고, 응답도 늦게 돌아온다
        tasks.push(() => {
          let result: { rev?: number; err?: unknown };
          try {
            result = { rev: rooms.pushOps(DOC, client, base, JSON.parse(JSON.stringify(ops)), effects, 100) };
          } catch (e) {
            result = { err: e instanceof HttpError ? Object.assign(new Error(e.message), { code: e.code }) : e };
          }
          tasks.push(() => (result.err ? reject(result.err) : resolve(result.rev!)));
        });
      }),
      opsSince: async (since: number) => rooms.opsSince(DOC, since),
    }, client, 0, { notice: (t) => notices.push(t), reload: (r) => { throw new Error(`reload: ${r}`); }, unsafe: () => { throw new Error('unsafe'); } }, () => clock);
    return { name, client, studio, co, notices };
  });
  let clock = 0;
  rooms.checkpoint(DOC, users[0].client, 0, bytes);
  // 그 자리의 잠금 주인: 겹치는 커서 중 먼저 온 사람 (칸 단위)
  const owner = (at: Anchor) => {
    const ms = rooms.stateOf(DOC)!.members.filter((m) => m.cursor && anchorsOverlap(m.cursor, at));
    return ms.sort((a, b) => a.since! - b.since!)[0]?.client ?? null;
  };
  const caretAnchor = (c: CoPos): Anchor => (c.parentParaIndex !== undefined
    ? { sec: 0, lo: c.parentParaIndex, hi: c.parentParaIndex, cell: { ctrl: 0, cell: c.cellIndex as number } }
    : { sec: 0, lo: c.paragraphIndex, hi: c.paragraphIndex, text: true });
  let cellEdits = 0;
  const runSome = async (max: number) => {
    for (let k = 0; k < max && tasks.length; k++) {
      const [t] = tasks.splice(rnd(Math.min(tasks.length, 4)), 1); // 앞쪽 몇 개 중 하나: 순서가 조금씩 섞인다
      t();
      await Promise.resolve();
    }
  };
  let edits = 0;
  let locked = 0;
  for (let step = 0; edits < steps && step < steps * 20; step++) {
    clock += 50;
    const u = users[rnd(users.length)];
    const n = u.studio.paras();
    const tp = table ? u.studio.tablePara() : -1;
    if (u.co.idle && rnd(3) === 0) {
      // 다른 문단(또는 표 칸)으로 옮겨 커서를 알린다(확정 상태 기준)
      if (tp >= 0 && rnd(2) === 0) {
        const cell = rnd(u.studio.cellCount(tp));
        u.studio.caret = { sectionIndex: 0, paragraphIndex: 0, charOffset: 0, parentParaIndex: tp, controlIndex: 0, cellIndex: cell, cellParaIndex: 0 };
        rooms.cursor(DOC, u.client, u.co.rev, { sec: 0, lo: tp, hi: tp, cell: { ctrl: 0, cell } });
      } else {
        const p = rnd(n);
        u.studio.caret = { sectionIndex: 0, paragraphIndex: p, charOffset: 0 };
        rooms.cursor(DOC, u.client, u.co.rev, { sec: 0, lo: p, hi: p, text: true });
      }
    } else if (u.co.idle && owner(caretAnchor(u.studio.caret)) !== u.client) {
      locked += 1; // 남이 잠근 문단·칸이면 고치지 않는다(화면은 입력을 막는다)
    } else if (u.studio.caret.parentParaIndex !== undefined) {
      // 표 칸 안: 표가 든 문단은 그 사이 옮겨졌을 수 있다(캐럿은 함께 고치기 모듈이 옮긴다)
      const pp = u.studio.caret.parentParaIndex;
      const cell = u.studio.caret.cellIndex as number;
      if (pp !== tp || cell >= u.studio.cellCount(tp)) {
        u.studio.caret = { sectionIndex: 0, paragraphIndex: Math.min(pp, n - 1), charOffset: 0 };
        continue;
      }
      const r = rnd(10);
      if (r < 6) u.studio.edit({ m: 'insertTextInCell', a: [0, pp, 0, cell, 0, 0, `${u.name}${edits % 10}`] });
      else if (r < 7) u.studio.edit({ m: 'splitParagraphInCell', a: [0, pp, 0, cell, 0, 0] });
      else if (r < 8 && u.studio.doc.getCellParagraphLength(0, pp, 0, cell, 0) > 0) u.studio.edit({ m: 'deleteTextInCell', a: [0, pp, 0, cell, 0, 0, 1] });
      else if (r < 9) u.studio.edit({ m: 'insertTableRow', a: [0, pp, 0, 0, true] }); // 표 구조: 그 표에 남이 있으면 서버가 거절하고 되돌린다
      else u.studio.edit({ m: 'applyCharFormatInCell', a: [0, pp, 0, cell, 0, 0, 1, JSON.stringify({ bold: true })] });
      edits += 1;
      cellEdits += 1;
    } else {
      const p = Math.min(u.studio.caret.paragraphIndex, n - 1);
      const r = rnd(10);
      if (r < 6) u.studio.edit({ m: 'insertText', a: [0, p, 0, `${u.name}${edits % 10}`] });
      else if (r < 8) {
        u.studio.edit({ m: 'splitParagraph', a: [0, p, 1] });
        u.studio.caret = { sectionIndex: 0, paragraphIndex: p + 1, charOffset: 0 };
      } else if (r < 9 && p > 0) {
        u.studio.edit({ m: 'mergeParagraph', a: [0, p] }); // 앞 문단이 남의 것이면 서버가 거절하고 되돌린다
        u.studio.caret = { sectionIndex: 0, paragraphIndex: p - 1, charOffset: 0 };
      } else if (u.studio.doc.getParagraphLength(0, p) > (p === tp ? 1 : 0)) u.studio.edit({ m: 'deleteText', a: [0, p, p === tp ? 1 : 0, 1] }); // 표가 든 문단은 표 뒤 글자만(앞을 지우면 표가 지워진다)
      else u.studio.edit({ m: 'insertText', a: [0, p, 0, '·'] });
      edits += 1;
    }
    await u.co.tick();
    await runSome(rnd(5));
  }
  // 모두 보내고 받을 때까지
  for (let round = 0; round < 400; round++) {
    clock += 1000;
    for (const u of users) await u.co.tick();
    await runSome(50);
    if (tasks.length === 0 && users.every((u) => u.co.idle) && users.every((u) => u.co.rev === rooms.stateOf(DOC)!.rev)) break;
  }
  const out = users.map((u) => {
    u.studio.doc.setCaretPosition(0, 0, 0);
    return Buffer.from(u.studio.doc.exportHwp());
  });
  const texts = users.map((u) => Array.from({ length: u.studio.paras() }, (_, i) => u.studio.doc.getTextRange(0, i, 0, u.studio.doc.getParagraphLength(0, i))).join('\n'));
  return { out, texts, rev: rooms.stateOf(DOC)!.rev, revs: users.map((u) => u.co.rev), edits, cellEdits, locked, rebased: users.reduce((n, u) => n + u.studio.rebased, 0), notices: users.flatMap((u) => u.notices) };
}

describe('P4b 퍼징 [308]', () => {
  it('세 사람이 무작위로 1,000번 고쳐도(배달 순서·지연 섞음) 모두의 문서가 같다', async () => {
    const r = await fuzz(20261111, 1000);
    console.log(`편집 ${r.edits}, 서버 번호 ${r.rev}, 되돌려 다시 하기 ${r.rebased}, 잠겨서 안 고침 ${r.locked}, 되돌림 알림 ${r.notices.length}`);
    expect(r.rebased).toBeGreaterThan(20); // 동시에 고친 경우가 실제로 많이 있었다
    expect(r.revs).toEqual([r.rev, r.rev, r.rev]);
    expect(r.texts[1]).toBe(r.texts[0]);
    expect(r.texts[2]).toBe(r.texts[0]);
    expect(r.out[1].equals(r.out[0])).toBe(true);
    expect(r.out[2].equals(r.out[0])).toBe(true);
    expect(r.rev).toBeGreaterThan(50);
  }, 300_000);

  it('표 하나(칸 12개)를 세 사람이 칸마다 나눠 고치고 표 구조·본문 편집도 섞어 1,000번: 모두의 문서가 같다', async () => {
    const r = await fuzz(20261125, 1000, true);
    console.log(`표: 편집 ${r.edits}(칸 ${r.cellEdits}), 서버 번호 ${r.rev}, 되돌려 다시 하기 ${r.rebased}, 잠겨서 안 고침 ${r.locked}, 되돌림 알림 ${r.notices.length}`);
    expect(r.revs).toEqual([r.rev, r.rev, r.rev]);
    expect(r.cellEdits).toBeGreaterThan(200);
    expect(r.rebased).toBeGreaterThan(20);
    expect(r.texts[1]).toBe(r.texts[0]);
    expect(r.texts[2]).toBe(r.texts[0]);
    expect(r.out[1].equals(r.out[0]) && r.out[2].equals(r.out[0])).toBe(true);
  }, 300_000);

  for (const seed of [1, 2, 3]) {
    it(`다른 씨앗 ${seed}: 300번`, async () => {
      const r = await fuzz(seed, 300);
      expect(r.texts[1]).toBe(r.texts[0]);
      expect(r.texts[2]).toBe(r.texts[0]);
      expect(r.out[1].equals(r.out[0]) && r.out[2].equals(r.out[0])).toBe(true);
    }, 300_000);
  }
});
