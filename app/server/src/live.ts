// 문서별 방 (P4b 동시 편집): 접속자와 커서(문단 잠금), 편집 기록 순서 매기기, 실시간 사본(메모리), 저장 대표, 그 알림
import { randomBytes } from 'node:crypto';
import { anchorCovers, anchorsOverlap, opAnchor, opKind, shiftPara, type Anchor, type Cell, type Effect, type Op } from '../../web/src/collab-shift.ts';
import { HttpError } from './paths.ts';

export interface LiveTimings {
  graceMs: number; // 편집자의 연결이 끊긴 뒤 커서(문단 잠금)를 거둘 때까지 (같은 클라이언트가 다시 붙으면 유지)
}

export const DEFAULT_TIMINGS: LiveTimings = { graceMs: 30_000 };

export interface LiveUser { id: string; name: string; role: 'master' | 'editor' | 'viewer' }

// 브라우저로 보내는 사건. 스트림에 `event: <type>` + `data: <json>`으로 나간다
export type LiveEvent = { type: string; data: unknown };

/** 커서 자리: 구역 sec 의 본문 문단 lo~hi (선택 영역이면 범위). 표 칸 안이면 cell(그 문단의 개체·칸)까지. 이 자리가 그 사람의 잠금이다 */
export interface Cursor { sec: number; lo: number; hi: number; cell?: Cell; text?: boolean }

interface Client {
  id: string;
  user: LiveUser;
  send: ((e: LiveEvent) => void) | null; // null이면 연결이 끊긴 채 유예 중
  goneTimer?: NodeJS.Timeout;
  cursor: (Cursor & { at: number }) | null; // at: 이 문단에 들어온 차례(먼저 온 사람이 잠금을 가진다)
}

interface Entry { rev: number; client: string; ops: Op[]; effects: (Effect | null)[]; size: number }

interface Room {
  path: string;
  clients: Map<string, Client>; // 들어온 차례
  rev: number;                  // 서버 번호 (편집 묶음·문서 통째 바꾸기마다 1씩)
  live: Uint8Array | null;      // 실시간 사본 (확정 상태의 문서 전체, 아직 디스크에 없을 수 있다)
  liveRev: number;              // 그 사본의 번호
  entries: Entry[];             // 편집 기록 (entriesFrom 다음 번호부터)
  entriesFrom: number;
  entriesBytes: number;
  resyncWaiters: Set<string>;   // 어긋나 다시 받기를 기다리는 클라이언트 (대표가 새 사본을 올리면 알린다)
  etag: string | null;          // 이 방에서 마지막으로 저장한 디스크 파일의 etag
  etagRev: number;              // 그 저장이 담은 번호 (같은 번호일 때만 지문을 비교한다, 모르면 -1)
  etagCaret: number[] | null;   // 그 저장에 찍힌 캐럿 [구역, 문단, 글자]
}

// since: 커서가 그 문단에 들어온 차례. 같은 문단에 둘이면 작은 쪽이 잠금 주인
export interface MemberState { client: string; userId: string; name: string; role: string; cursor: Cursor | null; since: number | null }

export interface RoomState {
  path: string;
  members: MemberState[];
  saver: { client: string; userId: string; name: string } | null;
  rev: number;
  hasLive: boolean;
  etag: string | null;
  etagRev: number;
  etagCaret: number[] | null;
}

const canEdit = (user: LiveUser) => user.role !== 'viewer';

// 편집 기록을 이만큼 넘게 쌓지 않는다. 넘으면 대표에게 새 사본(checkpoint)을 올려 달라고 한다
const MAX_OPS = 500;
const MAX_OPS_BYTES = 8 * 1024 * 1024;

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** 브라우저가 보낸 영향 목록을 검사한다 (편집마다 하나, 문단 수가 그대로면 null) */
export function parseEffects(raw: unknown, count: number): (Effect | null)[] {
  if (!Array.isArray(raw) || raw.length !== count) throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
  return raw.map((e) => {
    if (e === null) return null;
    const { sec, lo, hi, d } = (e ?? {}) as Record<string, unknown>;
    if (!int(sec) || !int(lo) || !int(hi) || !int(d) || sec < 0 || lo < 0 || hi < lo) throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
    return { sec, lo, hi, d };
  });
}

export class LiveRooms {
  private rooms = new Map<string, Room>();
  private timings: LiveTimings;
  private now: () => number;
  private seq = 0;
  /** 문서를 고치고 있는 사람이 바뀌면 부른다(문서 목록의 얼굴을 바로 고치려고). 같은 목록이면 부르지 않는다 */
  onEditors: ((path: string, names: string[]) => void) | null = null;
  private lastEditors = new Map<string, string>();

  private noticeEditors(path: string) {
    const names = this.editorsOf(path);
    const key = names.join('\n');
    if ((this.lastEditors.get(path) ?? '') === key) return;
    if (key) this.lastEditors.set(path, key);
    else this.lastEditors.delete(path);
    this.onEditors?.(path, names);
  }

  constructor(timings: Partial<LiveTimings> = {}, now: () => number = Date.now) {
    this.timings = { ...DEFAULT_TIMINGS, ...timings };
    this.now = now;
  }

  // 문서를 연다(스트림 연결). 끊겼던 같은 클라이언트가 다시 붙으면 커서를 그대로 이어 간다
  join(path: string, user: LiveUser, send: (e: LiveEvent) => void, resume?: string): string {
    const room = this.room(path);
    let client = resume ? room.clients.get(resume) : undefined;
    if (client && client.user.id === user.id) {
      clearTimeout(client.goneTimer);
      client.send = send;
    } else {
      client = { id: randomBytes(9).toString('base64url'), user, send, cursor: null };
      room.clients.set(client.id, client);
    }
    send({ type: 'hello', data: { client: client.id } });
    this.broadcast(room);
    return client.id;
  }

  // 스트림이 끊겼다. 편집자는 유예 시간 동안 다시 붙기를 기다린다(그동안 잠금 유지)
  leave(path: string, clientId: string) {
    const room = this.rooms.get(path);
    const client = room?.clients.get(clientId);
    if (!room || !client) return;
    client.send = null;
    const drop = () => {
      room.clients.delete(clientId);
      room.resyncWaiters.delete(clientId);
      this.broadcast(room);
      this.cleanup(room);
    };
    if (canEdit(client.user) && client.cursor) client.goneTimer = setTimeout(drop, this.timings.graceMs);
    else drop();
    this.broadcast(room);
  }

  // 커서 알림. 브라우저는 대기 묶음이 없을 때(확정 상태 번호 rev 기준) 보낸다. 그 뒤 다른 사람 편집만큼 옮겨 둔다
  cursor(path: string, clientId: string, rev: number, cursor: Cursor | null): RoomState {
    const { room, client } = this.member(path, clientId);
    if (!canEdit(client.user)) return this.state(room);
    if (cursor === null) {
      client.cursor = null;
    } else if (rev >= room.entriesFrom && rev <= room.rev) {
      const lo = Math.min(cursor.lo, cursor.hi);
      const hi = Math.max(cursor.lo, cursor.hi);
      // 칸은 한 문단 안일 때만 뜻이 있다
      // 칸·본문 글자는 한 문단 안일 때만 뜻이 있다
      let c: Cursor = lo !== hi ? { sec: cursor.sec, lo, hi }
        : cursor.cell ? { sec: cursor.sec, lo, hi, cell: { ctrl: cursor.cell.ctrl, cell: cursor.cell.cell } }
        : cursor.text ? { sec: cursor.sec, lo, hi, text: true } : { sec: cursor.sec, lo, hi };
      for (const e of room.entries) {
        if (e.rev <= rev || e.client === clientId) continue;
        for (const eff of e.effects) if (eff) c = shiftCursor(c, eff);
      }
      const old = client.cursor;
      const moved = !old || old.sec !== c.sec || old.lo !== c.lo || old.hi !== c.hi || old.cell?.ctrl !== c.cell?.ctrl || old.cell?.cell !== c.cell?.cell || !!old.text !== !!c.text;
      client.cursor = { ...c, at: moved ? ++this.seq : old!.at };
    }
    this.broadcast(room);
    return this.state(room);
  }

  // 편집 묶음 올리기. base: 보낸 사람이 마지막으로 반영한 서버 번호.
  // 그 뒤에 다른 사람 묶음이 끼었으면 REBASE(맞춘 뒤 다시), 남이 잠근 문단을 건드리면 LOCKED. 받으면 다른 사람 커서를 옮긴다
  pushOps(path: string, clientId: string, base: number, ops: Op[], effects: (Effect | null)[], size: number): number {
    const { room, client } = this.member(path, clientId);
    if (!canEdit(client.user)) throw new HttpError(403, 'READ_ONLY', '열람자는 문서를 고칠 수 없습니다.');
    if (!room.live) throw new HttpError(409, 'SNAPSHOT_NEEDED', '먼저 문서 전체를 올려야 합니다.');
    this.mustBeCurrent(room, clientId, base);
    if (room.entriesBytes + size > MAX_OPS_BYTES * 2) throw new HttpError(409, 'BUSY', '편집 기록이 너무 많이 쌓였습니다. 잠시 뒤 다시 보냅니다.');
    // 다른 사람 잠금을 편집 차례대로 옮겨 가며 검사한다
    const others = [...room.clients.values()].filter((c) => c.id !== clientId && c.cursor);
    let locks = others.map((c) => ({ c, cur: cursorOnly(c.cursor!) }));
    ops.forEach((op, i) => {
      const kind = opKind(op.m);
      if (kind === 'exclusive' && locks.length > 0) {
        throw new HttpError(409, 'LOCKED', `${locks[0].c.user.name}님이 함께 고치고 있어 이 편집(${op.m})은 할 수 없습니다.`);
      }
      const at = opAnchor(op);
      if (at) {
        // 겹치는 다른 사람 커서가 있으면 막는다. 단 보낸 사람 커서가 그 자리를 다 품고 먼저 들어왔으면 보낸 사람 잠금이다
        // (내 커서가 같은 표의 다른 칸에만 있으면 표 전체를 건드리는 편집은 내 잠금이 아니다)
        const mine = client.cursor;
        const hit = locks.find((l) => anchorsOverlap(l.cur, at) && !(mine && anchorCovers(cursorOnly(mine), at) && mine.at < l.c.cursor!.at));
        if (hit) throw new HttpError(409, 'LOCKED', `${hit.c.user.name}님이 고치고 있는 문단입니다.`);
      }
      const eff = effects[i];
      if (eff) locks = locks.map((l) => ({ c: l.c, cur: shiftCursor(l.cur, eff) }));
    });
    room.rev += 1;
    room.entries.push({ rev: room.rev, client: clientId, ops, effects, size });
    room.entriesBytes += size;
    for (const { c, cur } of locks) c.cursor = { ...cur, at: c.cursor!.at };
    for (const c of room.clients.values()) {
      if (c.id !== clientId) c.send?.({ type: 'ops', data: { rev: room.rev, client: clientId, ops, effects } });
    }
    if (room.entries.length > MAX_OPS || room.entriesBytes > MAX_OPS_BYTES) this.askSaver(room, 'checkpoint');
    this.broadcast(room);
    return room.rev;
  }

  // 확정 상태의 문서 전체(번호 rev)를 실시간 사본으로 둔다. 처음 연 사람(사본이 없을 때)과 대표가 올린다.
  // 기록은 늦게 온 사람이 따라잡을 만큼만 남기고 버린다. 다시 받기를 기다리던 사람에게 알린다
  checkpoint(path: string, clientId: string, rev: number, bytes: Uint8Array): number {
    const { room, client } = this.member(path, clientId);
    if (!canEdit(client.user)) throw new HttpError(403, 'READ_ONLY', '열람자는 문서를 고칠 수 없습니다.');
    if (room.live && (rev < room.liveRev || rev > room.rev)) throw new HttpError(409, 'STALE', '이미 더 새 사본이 있습니다.');
    if (!room.live && rev !== room.rev) throw new HttpError(409, 'STALE', '번호가 맞지 않습니다.');
    room.live = bytes;
    room.liveRev = rev;
    // 사본 앞 기록은 MAX_OPS 를 넘을 때만 버린다(조금 늦은 사람이 기록으로 따라잡을 수 있게)
    while (room.entries.length > 0 && room.entries[0].rev <= rev && (room.entries.length > MAX_OPS / 2 || room.entriesBytes > MAX_OPS_BYTES / 2)) {
      const gone = room.entries.shift()!;
      room.entriesBytes -= gone.size;
      room.entriesFrom = gone.rev;
    }
    if (room.entries.length === 0) room.entriesFrom = Math.max(room.entriesFrom, rev);
    for (const id of room.resyncWaiters) room.clients.get(id)?.send?.({ type: 'reload', data: { rev } });
    room.resyncWaiters.clear();
    this.broadcast(room);
    return room.liveRev;
  }

  // 문서를 통째로 바꾸는 편집(기록으로 다시 할 수 없는 되돌리기 등). 그 뒤에 남 묶음이 끼었으면 REBASE. 다른 사람은 문서를 다시 받는다
  replace(path: string, clientId: string, base: number, bytes: Uint8Array): number {
    const { room, client } = this.member(path, clientId);
    if (!canEdit(client.user)) throw new HttpError(403, 'READ_ONLY', '열람자는 문서를 고칠 수 없습니다.');
    if (room.live) this.mustBeCurrent(room, clientId, base);
    room.rev += 1;
    room.live = bytes;
    room.liveRev = room.rev;
    room.entries = [];
    room.entriesFrom = room.rev;
    room.entriesBytes = 0;
    for (const c of room.clients.values()) {
      if (c.id !== clientId) c.send?.({ type: 'rev', data: { rev: room.rev } });
    }
    this.broadcast(room);
    return room.rev;
  }

  // 실시간 사본 (없으면 null → 디스크 파일을 쓴다). 그 뒤 편집 기록은 opsSince로 받는다
  latest(path: string): { rev: number; bytes: Uint8Array } | null {
    const room = this.rooms.get(path);
    return room?.live ? { rev: room.liveRev, bytes: room.live } : null;
  }

  // since 번호 다음부터의 편집 기록. 기록이 그만큼 남아 있지 않으면 null (사본부터 받는다)
  opsSince(path: string, since: number): Omit<Entry, 'size'>[] | null {
    const room = this.rooms.get(path);
    if (!room?.live || since < room.entriesFrom || since > room.rev) return null;
    return room.entries.filter((o) => o.rev > since).map(({ size: _, ...e }) => e);
  }

  // 어긋났다(적용 실패·지문 불일치). 대표에게 새 사본을 올려 달라고 하고, 올라오면 이 사람에게 다시 받으라고 알린다
  requestResync(path: string, clientId: string) {
    const { room } = this.member(path, clientId);
    room.resyncWaiters.add(clientId);
    this.askSaver(room, 'checkpoint');
  }

  // 디스크 저장 허락. 대표만 저장한다. 방이 없거나 대표가 없으면 종전대로 허락
  canSave(path: string, clientId: string | undefined, userId?: string): void {
    const room = this.rooms.get(path);
    const saver = room && this.saverOf(room);
    if (!room || !saver) return;
    if (saver.id === clientId && (userId === undefined || saver.user.id === userId)) return;
    throw new HttpError(423, 'LOCKED', `${saver.user.name}님의 화면이 저장을 맡고 있어 저장할 수 없습니다.`);
  }

  // 디스크에 저장했다. rev: 저장 바이트가 담은 서버 번호(대표가 보냄). 없으면 지금 번호, -1 이면 모름
  saved(path: string, clientId: string | undefined, etag: string, caret: number[] | null = null, rev?: number) {
    void clientId;
    const room = this.rooms.get(path);
    if (!room) return;
    room.etag = etag;
    room.etagRev = rev === undefined ? room.rev : rev >= 0 && rev <= room.rev ? rev : -1;
    room.etagCaret = caret;
    this.broadcast(room);
  }

  // 문서 목록에 보일 "편집 중" 이름 (지금 문서를 연 편집자)
  editorOf(path: string): string | null {
    const names = this.editorsOf(path);
    return names.length === 0 ? null : names.length === 1 ? names[0] : `${names[0]} 외 ${names.length - 1}명`;
  }

  // 문서 목록의 얼굴: 지금 그 문서를 고치고 있는(커서가 있는) 편집자 이름들
  /** 문서를 열어 둔 사람 이름(겹침 없이). 설정에서 서버를 다시 켜기 전에 끊길 사람을 알린다 */
  openers(): string[] {
    return [...new Set([...this.rooms.values()].flatMap((r) => [...r.clients.values()].filter((c) => c.send).map((c) => c.user.name)))];
  }

  editorsOf(path: string): string[] {
    const room = this.rooms.get(path);
    if (!room) return [];
    return [...new Set([...room.clients.values()].filter((c) => c.send && c.cursor && canEdit(c.user)).map((c) => c.user.name))];
  }

  stateOf(path: string): RoomState | null {
    const room = this.rooms.get(path);
    return room ? this.state(room) : null;
  }

  // 클라이언트 번호는 상태 알림으로 모두에게 보이므로, 그 번호가 요청한 회원의 것인지 확인한다
  owns(path: string, clientId: string, userId: string): boolean {
    return this.rooms.get(path)?.clients.get(clientId)?.user.id === userId;
  }

  // 저장 대표: 연결된 편집자 중 마스터, 없으면 먼저 들어온 사람
  private saverOf(room: Room): Client | null {
    const editors = [...room.clients.values()].filter((c) => c.send && canEdit(c.user));
    return editors.find((c) => c.user.role === 'master') ?? editors[0] ?? null;
  }

  private askSaver(room: Room, type: string) {
    this.saverOf(room)?.send?.({ type, data: {} });
  }

  // 바탕 번호 뒤에 다른 사람 묶음이 끼어 있으면 거절한다 (보낸 사람이 받아 맞춘 뒤 다시 보낸다)
  private mustBeCurrent(room: Room, clientId: string, base: number) {
    if (base > room.rev) throw new HttpError(409, 'REBASE', '번호가 맞지 않습니다.');
    if (base < room.entriesFrom) throw new HttpError(409, 'REBASE', '먼저 다른 사람 편집을 받아야 합니다.');
    if (room.entries.some((e) => e.rev > base && e.client !== clientId)) throw new HttpError(409, 'REBASE', '먼저 다른 사람 편집을 받아야 합니다.');
  }

  private room(path: string): Room {
    let room = this.rooms.get(path);
    if (!room) {
      room = {
        path, clients: new Map(), rev: 0, live: null, liveRev: 0, entries: [], entriesFrom: 0, entriesBytes: 0,
        resyncWaiters: new Set(), etag: null, etagRev: 0, etagCaret: null,
      };
      this.rooms.set(path, room);
    }
    return room;
  }

  private member(path: string, clientId: string) {
    const room = this.rooms.get(path);
    const client = room?.clients.get(clientId);
    if (!room || !client) throw new HttpError(409, 'NOT_JOINED', '문서 연결이 끊겼습니다. 문서를 다시 여세요.');
    return { room, client };
  }

  private cleanup(room: Room) {
    if (room.clients.size === 0) {
      this.rooms.delete(room.path);
      this.noticeEditors(room.path);
    }
  }

  private state(room: Room): RoomState {
    const saver = this.saverOf(room);
    return {
      path: room.path,
      members: [...room.clients.values()].filter((c) => c.send).map((c) => ({
        client: c.id, userId: c.user.id, name: c.user.name, role: c.user.role,
        cursor: c.cursor ? cursorOnly(c.cursor) : null,
        since: c.cursor?.at ?? null,
      })),
      saver: saver ? { client: saver.id, userId: saver.user.id, name: saver.user.name } : null,
      rev: room.rev,
      hasLive: !!room.live,
      etag: room.etag,
      etagRev: room.etagRev,
      etagCaret: room.etagCaret,
    };
  }

  private broadcast(room: Room) {
    if (!this.rooms.has(room.path)) return;
    const state = this.state(room);
    for (const c of room.clients.values()) c.send?.({ type: 'state', data: state });
    this.noticeEditors(room.path);
  }
}

// 커서에서 차례(at)를 뺀 자리
function cursorOnly(c: Cursor): Anchor {
  return c.cell ? { sec: c.sec, lo: c.lo, hi: c.hi, cell: { ...c.cell } } : c.text ? { sec: c.sec, lo: c.lo, hi: c.hi, text: true } : { sec: c.sec, lo: c.lo, hi: c.hi };
}

// 다른 사람 편집(문단 수 변화)만큼 커서 문단 번호를 옮긴다. 칸은 그대로(칸이 든 문단이 통째로 옮겨질 뿐)
function shiftCursor(c: Cursor, e: Effect): Cursor {
  const lo = shiftPara(c.sec, c.lo, e);
  const hi = shiftPara(c.sec, c.hi, e);
  return c.cell ? { sec: c.sec, lo, hi, cell: c.cell } : c.text ? { sec: c.sec, lo, hi, text: true } : { sec: c.sec, lo, hi };
}
