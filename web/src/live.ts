// 문서 방 연결(P4b 동시 편집): 서버 알림 스트림(SSE 형식, fetch로 받음)을 열어 두고, 끊기면 같은 클라이언트 번호로 다시 붙는다. 커서·편집 묶음·사본 올리기·받기
import { reportUnauthorized } from './api.ts';
import { APP } from './tab.ts';
import type { CoEntry } from './collab.ts';
import type { Effect, Op } from './collab-shift.ts';

// 표 칸 안이면 cell(그 문단의 개체·칸 번호)까지. 같은 문단이라도 칸이 다르면 함께 고친다
// text: 그 문단의 본문 글자만(같은 문단에 든 표 칸과는 겹치지 않는다)
export interface Cursor { sec: number; lo: number; hi: number; cell?: { ctrl: number; cell: number }; text?: boolean }
export interface Member { client: string; userId: string; name: string; role: string; cursor: Cursor | null; since: number | null }

export interface RoomState {
  members: Member[];
  saver: { client: string; userId: string; name: string } | null; // 디스크 저장을 맡은 화면
  rev: number;
  hasLive: boolean;
  etag: string | null;
  etagRev: number; // 그 저장이 담은 번호 (같은 번호일 때만 지문을 비교한다)
  etagCaret: [number, number, number] | null; // 그 저장에 찍힌 캐럿
}

/** 편집기가 기록한 엔진 호출 (P4a: 고친 내용만 보내기) */
export type LiveOps = unknown[];

export interface LiveHandlers {
  state(state: RoomState): void;
  ops(entry: CoEntry): void;
  /** 누가 문서를 통째로 바꿨다(rev) / 어긋나 다시 받으라는 알림(reload) → 사본부터 다시 받는다 */
  reload(rev: number): void;
  /** 저장 대표에게: 지금 확정 상태를 사본으로 올려 달라 */
  checkpoint(): void;
  error(message: string): void;
}

/** 서버가 거절한 요청. code 는 REBASE·LOCKED·SNAPSHOT_NEEDED 등 */
export class LiveError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const RETRY_MS = 1000;

export class LiveSession {
  client = '';
  state: RoomState | null = null;
  private path: string;
  private on: LiveHandlers;
  private abort = new AbortController();
  private closed = false;

  constructor(path: string, handlers: LiveHandlers) {
    this.path = path;
    this.on = handlers;
  }

  private q(extra = '') {
    return `path=${encodeURIComponent(this.path)}${extra}`;
  }

  // 첫 상태를 받으면 끝난다. 그 뒤로는 끊길 때마다 다시 붙는다
  start(): Promise<RoomState> {
    return new Promise((resolve, reject) => {
      let first = true;
      const connect = async () => {
        while (!this.closed) {
          try {
            const res = await fetch(`/api/live?${this.q(this.client ? `&resume=${this.client}` : '')}`, { headers: APP, cache: 'no-store', signal: this.abort.signal });
            if (!res.ok || !res.body) {
              const body = await res.json().catch(() => ({}));
              reportUnauthorized(res.status, body); // 로그인이 끊겼으면 로그인 창을 띄운다
              throw Object.assign(new Error(body.message ?? `오류 ${res.status}`), { fatal: res.status !== 503 && res.status < 500 });
            }
            await this.read(res.body, (state) => {
              if (first) {
                first = false;
                resolve(state);
              }
            });
          } catch (e) {
            if (this.closed) return;
            if (first) {
              reject(e);
              return;
            }
            if ((e as { fatal?: boolean }).fatal) {
              this.on.error(`문서 연결이 끊겼습니다. ${(e as Error).message}`);
              return;
            }
          }
          if (!this.closed) await new Promise((r) => setTimeout(r, RETRY_MS));
        }
      };
      connect();
    });
  }

  private async read(body: ReadableStream<Uint8Array>, firstState: (s: RoomState) => void) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const type = /^event: (.*)$/m.exec(block)?.[1];
        const raw = /^data: (.*)$/m.exec(block)?.[1];
        if (!type || raw === undefined) continue;
        const data = JSON.parse(raw);
        if (type === 'hello') this.client = data.client;
        else if (type === 'state') {
          this.state = data;
          firstState(data);
          this.on.state(data);
        } else if (type === 'ops') this.on.ops(data);
        else if (type === 'rev' || type === 'reload') this.on.reload(data.rev);
        else if (type === 'checkpoint') this.on.checkpoint();
      }
    }
  }

  get isSaver() {
    return !!this.client && this.state?.saver?.client === this.client;
  }

  private async post(action: string, extra = '', body?: Uint8Array): Promise<Record<string, unknown>> {
    const res = await fetch(`/api/live/${action}?${this.q(`&client=${this.client}${extra}`)}`, {
      method: 'POST',
      headers: APP,
      body: (body ?? new Uint8Array()) as Uint8Array<ArrayBuffer>,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new LiveError(json.message ?? `오류 ${res.status}`, json.error ?? '', res.status);
    return json;
  }
  private postJson(action: string, extra: string, data: unknown) {
    return this.post(action, extra, new TextEncoder().encode(JSON.stringify(data)));
  }

  /** 편집 묶음 올리기 (base = 마지막으로 반영한 서버 번호). 거절되면 LiveError(code) */
  async pushOps(base: number, ops: Op[], effects: (Effect | null)[]): Promise<number> {
    return (await this.postJson('ops', `&base=${base}`, { ops, effects })).rev as number;
  }
  /** 확정 상태의 문서 전체(번호 rev)를 사본으로 */
  async checkpoint(rev: number, bytes: Uint8Array): Promise<number> { return (await this.post('checkpoint', `&rev=${rev}`, bytes)).rev as number; }
  /** 문서를 통째로 바꾼 편집 (되돌리기 등) */
  async replace(base: number, bytes: Uint8Array): Promise<number> { return (await this.post('doc', `&base=${base}`, bytes)).rev as number; }
  /** 내 커서(본문 문단). rev = 그 자리가 기준한 서버 번호 */
  async cursor(rev: number, cursor: Cursor | null): Promise<void> { await this.postJson('cursor', `&rev=${rev}`, { cursor }); }
  // 어긋났다고 알린다 → 대표가 사본을 올리면 reload 알림이 온다
  requestResync() { return this.post('resync'); }

  // since 번호 다음부터의 편집 기록. 기록만으로 따라잡을 수 없으면 null (문서 전체부터 받는다)
  async opsSince(since: number): Promise<CoEntry[] | null> {
    const res = await fetch(`/api/live/ops?${this.q(`&since=${since}`)}`, { headers: APP, cache: 'no-store' });
    if (res.status === 409) return null;
    if (!res.ok) throw new Error(`편집 기록을 받지 못했습니다 (${res.status})`);
    return (await res.json()).ops;
  }

  // 실시간 사본 받기. 없으면 null
  async latest(): Promise<{ rev: number; bytes: Uint8Array } | null> {
    const res = await fetch(`/api/live/doc?${this.q()}`, { headers: APP, cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`실시간 사본을 받지 못했습니다 (${res.status})`);
    return { rev: Number(res.headers.get('x-hwpro-rev')), bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  close() {
    this.closed = true;
    this.abort.abort();
  }
}
