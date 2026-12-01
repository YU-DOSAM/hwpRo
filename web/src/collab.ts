// 동시 편집(P4b) 한 사람 몫: 내 편집을 먼저 반영하고(대기 묶음) 서버 순서를 받으면 확정 상태로 되돌려 다시 한다. 화면과 떨어져 있어 Node 퍼징에서도 그대로 쓴다
import { opAnchor, transform, type Batch, type Effect, type Op } from './collab-shift.ts';

/** 편집기(또는 시험용 엔진)에서 이 모듈이 쓰는 기능 */
export interface CoStudio {
  /** 지난번 뒤로 기록된 내 편집. 편집마다 d = 바뀐 본문 문단 수. unsafe 면 기록으로 다시 할 수 없는 편집이 끼었다 */
  takeOps(): { ops: (Op & { d?: number })[]; unsafe: boolean };
  /** 확정 상태(snap)로 되돌려 confirmed 를 하고 새 확정 상태를 저장한 뒤 pending 을 다시 한다. 기록은 남기지 않는다 */
  rebase(snap: number | null, confirmed: Op[][], pending: Op[][]): { snap: number | null; ok: boolean; pendingOk: boolean };
  saveSnapshot(): number;
  discardSnapshot(id: number): void;
  /** 캐럿 자리(본문 문단 번호를 옮기려고). 표 칸 안이면 parentParaIndex 가 본문 문단 */
  position(): CoPos | null;
  moveCaret(pos: CoPos): void;
  clearHistory(): void;
}

export interface CoPos { sectionIndex: number; paragraphIndex: number; charOffset: number; parentParaIndex?: number; [k: string]: unknown }

/** 서버에서 받은 편집 묶음 */
export interface CoEntry { rev: number; client: string; ops: Op[]; effects: (Effect | null)[] }

/** 서버와 주고받기 (화면에서는 LiveSession, 퍼징에서는 LiveRooms 를 바로 부른다) */
export interface CoServer {
  /** 묶음 올리기. 거절되면 code(REBASE·LOCKED·SNAPSHOT_NEEDED·BUSY 등)가 붙은 오류를 던진다 */
  pushOps(base: number, ops: Op[], effects: (Effect | null)[]): Promise<number>;
  /** since 다음부터의 묶음. 기록이 남지 않았으면 null */
  opsSince(since: number): Promise<CoEntry[] | null>;
}

export interface CoHooks {
  /** 사용자에게 알릴 일 (내 편집을 되돌렸다 등) */
  notice(text: string): void;
  /** 기록만으로 맞출 수 없다 → 문서 전체를 다시 받아야 한다 */
  reload(reason: string): void;
  /** 문서를 통째로 바꾸는 내 편집(되돌리기 등)이 생겼다 → 부르는 쪽이 문서 전체를 올린다 */
  unsafe(): void;
}

function pick(o: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
}

export class CoEdit {
  /** 화면에 반영한 서버 번호 (확정 상태) */
  rev: number;
  /** 남의 편집을 적용한 횟수(문서를 다시 받은 것 포함). 남의 편집은 편집기 변경 번호를 올리지 않으므로 저장 확인에 더한다.
   *  서버 번호(rev)를 더했더니 내 묶음이 받아들여질 때도 올라 같은 편집을 두 번 저장했다 */
  foreign = 0;
  private snap: number | null;
  private since: Op[][] = [];             // snap 뒤로 확정된 묶음 (이미 문서에 있음)
  private pending: Batch[] = [];          // 서버가 아직 받지 않은 내 묶음 (문서에 있음)
  private inflight: Promise<void> | null = null;
  private queue = new Map<number, CoEntry>();
  private gapSince = 0;
  private wanted = 0;                     // 서버에 있다고 알려진 가장 큰 번호 (상태 알림·받은 묶음)
  private rebaseWait = 0;
  // 문서 전체를 올리는 중(되돌리기 같은 기록으로 다시 할 수 없는 편집). 끝날 때까지 확정 상태가 아니다.
  // 이때 idle 이라 하면 대표가 새 내용을 옛 번호로 저장해 보는 사람의 어긋남 검사가 틀렸다(CI #107, 2026-11-26)
  private whole = false;
  closed = false;

  private studio: CoStudio;
  private server: CoServer;
  private me: string;
  private hooks: CoHooks;
  private now: () => number;

  constructor(studio: CoStudio, server: CoServer, me: string, rev: number, hooks: CoHooks, now: () => number = Date.now) {
    this.studio = studio;
    this.server = server;
    this.me = me;
    this.hooks = hooks;
    this.now = now;
    this.rev = rev;
    studio.takeOps(); // 여기까지의 기록은 이미 확정 상태에 들어 있다
    this.snap = studio.saveSnapshot();
  }

  /** 서버에 보낼 것도 받을 것도 없다(지금 문서 = 확정 상태). 저장·커서 알림·지문 비교는 이때만 한다 */
  get idle(): boolean {
    this.collect();
    return this.pending.length === 0 && !this.inflight && !this.whole;
  }

  /** 내 대기 묶음이 있다 (보내는 중 포함) */
  get hasPending(): boolean {
    return this.pending.length > 0 || !!this.inflight;
  }

  // 편집기에 쌓인 내 편집을 대기 묶음으로 옮긴다
  private collect() {
    if (this.whole) return; // 올리는 동안 친 것은 기록에 남겨 두었다가 올린 뒤에 본다(wholeDone)
    const batch = this.studio.takeOps();
    if (batch.unsafe) {
      this.whole = true;
      this.pending = []; // 앞선 대기 묶음도 올리는 문서에 들어 있다
      this.hooks.unsafe();
      return;
    }
    if (batch.ops.length === 0) return;
    const effects = batch.ops.map((op) => {
      const at = opAnchor(op);
      return at && op.d ? { sec: at.sec, lo: at.lo, hi: at.hi, d: op.d } : null; // 영향은 본문 문단 수만 (칸은 빼고)
    });
    // 반환 번호(r)·문단 수 변화(d)·개체 안 지움(t)은 서버 잠금 검사와 다시 하기 검사에 쓰이므로 함께 보낸다
    this.pending.push({ ops: batch.ops.map(({ m, a, ...rest }) => ({ m, a, ...pick(rest as Record<string, unknown>, ['r', 'd', 't']) })), effects });
  }

  /** 주기적으로(0.25초) 부른다: 내 편집을 모아 보내고, 빠진 번호가 오래 비면 기록을 다시 받는다 */
  async tick(): Promise<void> {
    if (this.closed) return;
    this.collect();
    const top = Math.max(this.wanted, ...this.queue.keys());
    if (!this.whole && top > this.rev && !this.queue.has(this.rev + 1) && !this.inflight) {
      if (!this.gapSince) this.gapSince = this.now();
      else if (this.now() - this.gapSince > 800) await this.catchUp();
    }
    if (!this.inflight && this.pending.length > 0 && this.now() >= this.rebaseWait) this.send();
  }

  /** 대기 묶음을 모두 보낸다(문서를 닫기 전·저장 전). 보내지 못하면 false */
  async flush(timeoutMs = 3000): Promise<boolean> {
    const end = this.now() + timeoutMs;
    while (!this.closed && this.now() < end) {
      this.collect();
      if (this.pending.length === 0 && !this.inflight && !this.whole) return true;
      if (this.inflight) await this.inflight;
      else if (this.whole) await new Promise((r) => setTimeout(r, 50));
      else {
        this.rebaseWait = 0;
        await this.tick();
        if (this.inflight) await this.inflight;
        else await new Promise((r) => setTimeout(r, 50));
      }
    }
    return this.pending.length === 0 && !this.inflight && !this.whole;
  }

  private send() {
    // 대기 묶음을 하나로 합쳐 보낸다 (차례대로 이어진 편집이라 그대로 이어 붙이면 된다)
    const merged: Batch = { ops: this.pending.flatMap((b) => b.ops), effects: this.pending.flatMap((b) => b.effects) };
    const count = this.pending.length;
    const base = this.rev;
    this.inflight = this.server.pushOps(base, merged.ops, merged.effects).then(
      (rev) => {
        this.inflight = null;
        this.accepted(rev, merged.ops, count);
      },
      (e: { code?: string; message?: string }) => {
        this.inflight = null;
        const code = e?.code ?? '';
        if (code === 'REBASE') {
          // 남 묶음이 먼저 들어갔다. 스트림으로 곧 오고(받으면 맞춘다), 안 오면 빠진 번호로 다시 받는다
          this.rebaseWait = this.now() + 150;
          if (!this.queue.has(this.rev + 1)) this.gapSince = this.gapSince || this.now();
        } else if (code === 'LOCKED') {
          this.dropPending(`${e.message ?? '다른 사람이 고치고 있는 문단입니다.'} 방금 한 편집은 되돌렸습니다.`);
        } else if (code === 'SNAPSHOT_NEEDED' || code === 'NOT_JOINED') {
          this.hooks.reload(e.message ?? code);
        } else {
          this.rebaseWait = this.now() + 1000; // 네트워크·서버 바쁨: 잠시 뒤 다시
        }
      },
    );
  }

  // 내 묶음(대기 앞쪽 count 개)이 번호 rev 로 확정됐다
  private accepted(rev: number, ops: Op[], count: number) {
    if (rev <= this.rev) return; // 스트림으로 먼저 확인했다
    this.rev = rev;
    this.since.push(ops);
    this.pending.splice(0, count);
    this.collect();
    if (this.pending.length === 0) this.resnapshot();
    this.drain();
  }

  // 지금 문서 = 확정 상태일 때 저장본을 새로 뜬다 (다음에 되돌릴 자리)
  private resnapshot() {
    if (this.snap !== null) this.studio.discardSnapshot(this.snap);
    this.snap = this.studio.saveSnapshot();
    this.since = [];
  }

  /** 서버 번호가 rev 까지 있다(상태 알림). 그만큼 받지 못했으면 잠시 뒤 기록을 다시 받는다(연결이 끊겼다 이어짐 등) */
  expect(rev: number) {
    this.wanted = Math.max(this.wanted, rev);
  }

  /** 서버에서 묶음이 왔다(스트림). 번호 차례대로 적용한다 */
  receive(entry: CoEntry) {
    if (this.closed || entry.rev <= this.rev) return;
    this.queue.set(entry.rev, entry);
    this.drain();
  }

  private drain() {
    for (const r of [...this.queue.keys()]) if (r <= this.rev) this.queue.delete(r); // 이미 반영한 번호(응답으로 먼저 확인한 내 묶음 등)
    for (;;) {
      const next = this.queue.get(this.rev + 1);
      if (!next) break;
      this.queue.delete(next.rev);
      this.gapSince = 0;
      if (next.client === this.me) {
        // 내 묶음이 확정됐다는 소식이 응답보다 먼저 왔다. 응답 쪽에서 맞추도록 기다린다
        if (this.inflight) {
          this.queue.set(next.rev, next);
          break;
        }
        // 보낸 것이 없는데 내 묶음이 왔다 → 맞출 수 없다
        this.hooks.reload('내 편집 기록이 맞지 않습니다');
        return;
      }
      if (!this.applyForeign(next)) return;
    }
    if (this.queue.size === 0) this.gapSince = 0;
  }

  // 남의 묶음 하나를 적용한다. 내 대기 묶음이 있으면 되돌려 서버 순서로 다시 하고 내 것을 옮겨 다시 한다
  private applyForeign(entry: CoEntry): boolean {
    this.collect();
    const foreign: Batch = { ops: entry.ops, effects: entry.effects };
    const mine: Batch = { ops: this.pending.flatMap((b) => b.ops), effects: this.pending.flatMap((b) => b.effects) };
    // 보내는 중인 묶음은 서버가 REBASE 로 거절한다(남 묶음이 먼저 들어갔으므로). 맞춘 뒤 다시 보낸다
    const t = transform(foreign, mine);
    const pos = this.studio.position();
    const r = this.studio.rebase(mine.ops.length ? this.snap : null, mine.ops.length ? [...this.since, entry.ops] : [entry.ops], mine.ops.length ? [t.second.ops] : []);
    if (!r.ok) {
      this.hooks.reload('받은 편집을 적용하지 못했습니다');
      return false;
    }
    if (!mine.ops.length && this.snap !== null) this.studio.discardSnapshot(this.snap);
    this.snap = r.snap;
    this.since = [];
    this.rev = entry.rev;
    this.foreign += 1;
    if (!r.pendingOk) {
      this.pending = [];
      this.hooks.notice('다른 사람 편집과 겹쳐 방금 한 편집을 되돌렸습니다.');
      this.studio.clearHistory();
    } else {
      this.pending = mine.ops.length ? [t.second] : [];
    }
    // 내 캐럿과 되돌리기 기록: 남의 편집이 내 문단보다 앞에서 문단 수를 바꿨으면 캐럿을 옮기고 되돌리기 기록은 비운다
    if (pos) {
      const top = pos.parentParaIndex ?? pos.paragraphIndex;
      const effects = t.first.effects.filter((e): e is Effect => !!e && e.d !== 0 && e.sec === pos.sectionIndex && e.hi < top);
      if (effects.length > 0) {
        const moved = effects.reduce((q, e) => (q > e.hi ? q + e.d : q), top);
        this.studio.moveCaret(pos.parentParaIndex !== undefined ? { ...pos, parentParaIndex: moved } : { ...pos, paragraphIndex: moved });
        this.studio.clearHistory();
      }
    }
    if (this.pending.length > 0 && !this.inflight) this.rebaseWait = 0;
    return true;
  }

  // 서버가 내 묶음을 거절했다(남이 잠근 문단 등): 확정 상태로 되돌린다
  private dropPending(text: string) {
    this.collect();
    if (this.pending.length > 0) {
      const r = this.studio.rebase(this.snap, this.since, []);
      if (!r.ok) {
        this.hooks.reload(text);
        return;
      }
      this.snap = r.snap;
      this.since = [];
      this.pending = [];
      this.studio.clearHistory();
    }
    this.hooks.notice(text);
  }

  // 빠진 번호: 서버에서 기록을 다시 받는다. 기록이 없으면 문서 전체
  private async catchUp() {
    this.gapSince = this.now();
    const list = await this.server.opsSince(this.rev).catch(() => undefined);
    if (list === undefined) return;
    if (list === null) {
      this.hooks.reload('놓친 편집 기록이 서버에 남아 있지 않습니다');
      return;
    }
    for (const e of list) if (e.rev > this.rev && !this.queue.has(e.rev)) this.queue.set(e.rev, e);
    // 응답을 못 받은 내 묶음이 확정돼 있으면(연결이 끊겼다 이어짐) 그것으로 확인한다
    const mineFirst = this.queue.get(this.rev + 1);
    if (mineFirst && mineFirst.client === this.me && !this.inflight && this.pending.length > 0) {
      this.queue.delete(mineFirst.rev);
      const count = this.pending.length;
      this.accepted(mineFirst.rev, mineFirst.ops, count);
      return;
    }
    this.drain();
  }

  /** 내가 올린 문서 전체가 번호 rev 로 확정됐다. 올리는 사이 또 고쳤으면 그것까지 다시 통째로 올린다
   *  (전에는 reset 으로 그 편집 기록을 버려 내 화면에만 남고 다른 사람에게 가지 않았다) */
  wholeDone(rev: number) {
    this.rev = rev;
    this.wanted = Math.max(this.wanted, rev);
    for (const r of [...this.queue.keys()]) if (r <= rev) this.queue.delete(r);
    this.gapSince = 0;
    this.pending = [];
    const batch = this.studio.takeOps();
    if (batch.ops.length > 0 || batch.unsafe) {
      this.hooks.unsafe();
      return;
    }
    this.whole = false;
    this.resnapshot(); // 엔진은 그대로라 옛 저장본을 버리고 지금(= 올린 문서)을 새 확정 상태로
    this.drain();
  }

  /** 문서를 통째로 다시 받은 뒤(번호 rev): 대기 묶음은 버린다(알림은 부르는 쪽) */
  reset(rev: number): boolean {
    const lost = this.pending.length > 0;
    this.whole = false;
    this.studio.takeOps();
    this.rev = rev;
    this.pending = [];
    this.since = [];
    this.queue.clear();
    this.gapSince = 0;
    this.wanted = rev;
    this.foreign += 1;
    this.snap = this.studio.saveSnapshot(); // 문서를 다시 읽으면 엔진의 옛 저장본은 함께 사라진다
    return lost;
  }

  close() {
    this.closed = true;
    if (this.snap !== null) this.studio.discardSnapshot(this.snap);
    this.snap = null;
  }
}
