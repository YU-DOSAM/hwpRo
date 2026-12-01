// 문서 방 HTTP API(P4b 동시 편집)를 실제 서버로 확인한다: 알림 스트림, 저장 대표, 사본·편집 묶음(바탕 번호), 커서·잠금, 남의 번호 사칭, 다시 붙기
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { LiveRooms } from '../src/live.ts';
import { startServer } from '../src/main.ts';
import { Auth } from '../src/auth.ts';
import { DocStore } from '../src/files.ts';
import { fixture, raw, tempConfig } from './helpers.ts';

const HEADER = { 'x-hwpro': '1' };
let server: Server;
let port = 0;
let config: Config;
let MASTER: Record<string, string>;
let KIM: Record<string, string>;
let LEE: Record<string, string>;
let VIEWER: Record<string, string>;

const body = (res: { body: Buffer }) => JSON.parse(res.body.toString());
const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0];
const post = (path: string, data: unknown, headers: Record<string, string>) =>
  raw(port, { method: 'POST', path, headers: { ...headers, 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(data)) });
const q = (path: string) => encodeURIComponent(path);

// 알림 스트림 하나 (한 사람이 문서를 연 상태)
interface Stream { events: { type: string; data: any }[]; next(type: string, pred?: (d: any) => boolean): Promise<any>; close(): void; client: string }
function openStream(path: string, headers: Record<string, string>, resume?: string): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const events: Stream['events'] = [];
    const waiters: { type: string; pred: (d: any) => boolean; resolve: (d: any) => void }[] = [];
    let seen = 0; // next()가 이미 지나간 사건 수
    const take = (w: (typeof waiters)[number]) => {
      const i = events.findIndex((e, k) => k >= seen && e.type === w.type && w.pred(e.data));
      if (i < 0) return false;
      seen = i + 1;
      w.resolve(events[i].data);
      return true;
    };
    let buf = '';
    const req = request({ host: '127.0.0.1', port, path: `/api/live?path=${q(path)}${resume ? `&resume=${resume}` : ''}`, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`stream ${res.statusCode}`));
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const type = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (!type || data === undefined) continue;
          events.push({ type, data: JSON.parse(data) });
          for (const w of [...waiters]) if (take(w)) waiters.splice(waiters.indexOf(w), 1);
          if (type === 'hello') stream.client = JSON.parse(data).client;
          if (type === 'state' && stream.client && !resolved) { resolved = true; resolve(stream); }
        }
      });
    });
    let resolved = false;
    const stream: Stream = {
      events,
      client: '',
      // 지난번 next()가 찾은 사건 다음부터 찾는다
      next(type, pred = () => true) {
        return new Promise((res) => {
          const w = { type, pred, resolve: res };
          if (!take(w)) waiters.push(w);
        });
      },
      close() { req.destroy(); },
    };
    req.on('error', () => {});
    req.end();
  });
}

async function member(id: string, role: 'editor' | 'viewer') {
  const created = body(await post('/api/users', { id, name: id === 'kim' ? '김철수' : id === 'lee' ? '이영희' : '박열람', role }, MASTER));
  const login = await post('/api/auth/login', { id, password: created.tempPassword }, HEADER);
  const headers = { ...HEADER, cookie: cookieOf(login) };
  await post('/api/auth/password', { current: created.tempPassword, next: `${id}-pass-123` }, headers);
  return headers;
}

const DOC = '회의록.hwp'; // 회원에게는 공유 폴더 기준
const MASTER_DOC = '공유/회의록.hwp';

beforeAll(async () => {
  config = tempConfig();
  mkdirSync(join(config.docsRoot, '공유'), { recursive: true });
  copyFileSync(fixture('footnote-01.hwp'), join(config.docsRoot, '공유', DOC));
  // 끊김 유예를 짧게 해서 회수를 빠르게 확인한다
  server = await startServer(config, new DocStore(config), undefined, new Auth(config), new LiveRooms({ graceMs: 300 }));
  port = (server.address() as AddressInfo).port;
  const setup = await post('/api/auth/setup', { password: 'master-pass-1' }, HEADER);
  MASTER = { ...HEADER, cookie: cookieOf(setup) };
  KIM = await member('kim', 'editor');
  LEE = await member('lee', 'editor');
  VIEWER = await member('park', 'viewer');
});
afterAll(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));

const put = (headers: Record<string, string>, client: string | undefined, bytes: Uint8Array, etag: string) =>
  raw(port, { method: 'PUT', path: `/api/file?path=${q(DOC)}`, headers: { ...headers, 'if-match': etag, ...(client ? { 'x-hwpro-client': client } : {}) }, body: bytes });

const live = (action: string, extra: string, headers: Record<string, string>, data?: unknown, bytes?: Uint8Array) =>
  raw(port, { method: 'POST', path: `/api/live/${action}?path=${q(DOC)}${extra}`, headers: { ...headers, 'content-type': 'application/json' }, body: bytes ?? new TextEncoder().encode(JSON.stringify(data ?? {})) });

describe('문서 방 HTTP API', () => {
  it('마스터(공유/ 경로)와 회원(공유 기준 경로)이 같은 방에 모이고, 저장은 대표(마스터)만 한다', async () => {
    const kim = await openStream(DOC, KIM);
    const lee = await openStream(DOC, LEE);
    const master = await openStream(MASTER_DOC, MASTER);
    const state = await lee.next('state', (s) => s.members.length === 3);
    expect(state.saver.name).toBe('마스터');
    expect(state.members.map((m: any) => m.name).sort()).toEqual(['김철수', '마스터', '이영희'].sort());

    // 커서를 둔 편집자는 문서 목록에 "편집 중"으로 보인다
    expect((await live('cursor', `&client=${kim.client}&rev=0`, KIM, { cursor: { sec: 0, lo: 0, hi: 0 } })).status).toBe(200);
    const list = body(await raw(port, { path: '/api/files?dir=', headers: LEE }));
    expect(list.entries.find((e: any) => e.name === DOC).editors).toEqual(['김철수']);

    // 대표가 아닌 사람의 저장은 423, 대표는 저장되고 etag가 모두에게 알려진다
    const etag = String((await raw(port, { path: `/api/file?path=${q(DOC)}`, headers: KIM })).headers.etag);
    const bytes = new Uint8Array(readFileSync(join(config.docsRoot, '공유', DOC)));
    const denied = await put(KIM, kim.client, bytes, etag);
    expect(denied.status).toBe(423);
    expect(body(denied).message).toContain('마스터님의 화면이 저장');
    expect((await put(KIM, master.client, bytes, etag)).status).toBe(423); // 남의 클라이언트 번호를 대도 안 된다
    const ok = await raw(port, { method: 'PUT', path: `/api/file?path=${q(MASTER_DOC)}`, headers: { ...MASTER, 'if-match': etag, 'x-hwpro-client': master.client }, body: bytes });
    expect(ok.status).toBe(200);
    expect((await lee.next('state', (s) => s.etag === body(ok).etag)).etag).toBe(body(ok).etag);

    kim.close();
    lee.close();
    master.close();
    await new Promise((r) => setTimeout(r, 400)); // 유예(300ms)가 지나 방이 비워진다
  });

  it('사본(번호 0) → 편집 묶음: 번호를 받고 다른 사람에게 보낸 사람·영향과 함께 가며, 남 묶음이 끼면 REBASE', async () => {
    const kim = await openStream(DOC, KIM);
    const lee = await openStream(DOC, LEE);
    const ops = [{ m: 'splitParagraph', a: [0, 1, 0] }];
    const effects = [{ sec: 0, lo: 1, hi: 1, d: 1 }];
    // 사본이 먼저다
    expect((await live('ops', `&client=${kim.client}&base=0`, KIM, { ops, effects })).status).toBe(409);
    expect(body(await live('checkpoint', `&client=${kim.client}&rev=0`, KIM, undefined, new Uint8Array([9]))).rev).toBe(0);
    expect(body(await live('ops', `&client=${kim.client}&base=0`, KIM, { ops, effects })).rev).toBe(1);
    expect(await lee.next('ops', (d) => d.rev === 1)).toEqual({ rev: 1, client: kim.client, ops, effects });
    // 이영희는 번호 0 바탕으로 보내 거절된다 → 맞춘 뒤 번호 1 바탕으로
    const stale = await live('ops', `&client=${lee.client}&base=0`, LEE, { ops: [{ m: 'insertText', a: [0, 5, 0, '가'] }], effects: [null] });
    expect(stale.status).toBe(409);
    expect(body(stale).error).toBe('REBASE');
    expect(body(await live('ops', `&client=${lee.client}&base=1`, LEE, { ops: [{ m: 'insertText', a: [0, 6, 0, '가'] }], effects: [null] })).rev).toBe(2);
    // 늦게 온 사람: 사본 + 그 뒤 기록
    const got = await raw(port, { path: `/api/live/doc?path=${q(DOC)}`, headers: LEE });
    expect([...got.body]).toEqual([9]);
    expect(got.headers['x-hwpro-rev']).toBe('0');
    expect(body(await raw(port, { path: `/api/live/ops?path=${q(DOC)}&since=0`, headers: LEE })).ops.map((e: any) => e.rev)).toEqual([1, 2]);
    // 영향 수가 편집 수와 다르면 400
    expect((await live('ops', `&client=${kim.client}&base=2`, KIM, { ops, effects: [] })).status).toBe(400);
    // 어긋났다고 알리면 대표(김철수)가 checkpoint 를 받고, 올리면 알린 사람이 reload 를 받는다
    expect((await live('resync', `&client=${lee.client}`, LEE)).status).toBe(200);
    await kim.next('checkpoint');
    await live('checkpoint', `&client=${kim.client}&rev=2`, KIM, undefined, new Uint8Array([8]));
    expect((await lee.next('reload')).rev).toBe(2);
    kim.close();
    lee.close();
    await new Promise((r) => setTimeout(r, 400));
  });

  it('남이 커서를 둔 문단을 건드리면 LOCKED', async () => {
    const kim = await openStream(DOC, KIM);
    const lee = await openStream(DOC, LEE);
    await live('checkpoint', `&client=${kim.client}&rev=0`, KIM, undefined, new Uint8Array([1]));
    await live('cursor', `&client=${lee.client}&rev=0`, LEE, { cursor: { sec: 0, lo: 3, hi: 3 } });
    const res = await live('ops', `&client=${kim.client}&base=0`, KIM, { ops: [{ m: 'insertText', a: [0, 3, 0, '가'] }], effects: [null] });
    expect(res.status).toBe(409);
    expect(body(res).message).toContain('이영희님이 고치고');
    kim.close();
    lee.close();
    await new Promise((r) => setTimeout(r, 400));
  });

  it('열람자는 스트림은 열지만 묶음·사본을 올리지 못하고 커서도 두지 않는다', async () => {
    const park = await openStream(DOC, VIEWER);
    expect(park.events.find((e) => e.type === 'state')!.data.saver).toBeNull();
    expect((await live('checkpoint', `&client=${park.client}&rev=0`, VIEWER, undefined, new Uint8Array([1]))).status).toBe(403);
    const state = body(await live('cursor', `&client=${park.client}&rev=0`, VIEWER, { cursor: { sec: 0, lo: 0, hi: 0 } }));
    expect(state.members[0].cursor).toBeNull();
    park.close();
  });

  it('같은 클라이언트 번호로 다시 붙으면 커서(잠금)를 이어 간다', async () => {
    const kim = await openStream(DOC, KIM);
    await live('cursor', `&client=${kim.client}&rev=0`, KIM, { cursor: { sec: 0, lo: 2, hi: 2 } });
    kim.close();
    await new Promise((r) => setTimeout(r, 50));
    const again = await openStream(DOC, KIM, kim.client);
    expect(again.client).toBe(kim.client);
    await new Promise((r) => setTimeout(r, 400)); // 유예(300ms)가 지나도
    const lee = await openStream(DOC, LEE);
    expect(lee.events.find((e) => e.type === 'state')!.data.members.find((m: any) => m.client === kim.client).cursor).toEqual({ sec: 0, lo: 2, hi: 2 });
    again.close();
    lee.close();
    await new Promise((r) => setTimeout(r, 400));
  });

  it('편집 중 알림(/api/presence): 마스터는 문서 폴더 기준, 회원은 공유 폴더 기준 경로로 받는다', async () => {
    const read = (headers: Record<string, string>) => new Promise<{ events: any[]; close(): void }>((resolve) => {
      const events: any[] = [];
      let buf = '';
      const req = request({ host: '127.0.0.1', port, path: '/api/presence', headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buf += chunk;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (/^event: editors$/m.test(block) && data) events.push(JSON.parse(data));
          }
        });
        resolve({ events, close: () => req.destroy() });
      });
      req.on('error', () => {});
      req.end();
    });
    const masterFeed = await read(MASTER);
    const leeFeed = await read(LEE);
    const kim = await openStream(DOC, KIM);
    await live('cursor', `&client=${kim.client}&rev=0`, KIM, { cursor: { sec: 0, lo: 0, hi: 0 } });
    await new Promise((r) => setTimeout(r, 200));
    expect(masterFeed.events).toContainEqual({ path: MASTER_DOC, editors: ['김철수'] });
    expect(leeFeed.events).toContainEqual({ path: DOC, editors: ['김철수'] });
    kim.close();
    masterFeed.close();
    leeFeed.close();
    await new Promise((r) => setTimeout(r, 400));
  });

  it('로그인하지 않았거나 없는 문서면 스트림을 열지 않는다', async () => {
    expect((await raw(port, { path: `/api/live?path=${q(DOC)}`, headers: HEADER })).status).toBe(401);
    expect((await raw(port, { path: `/api/live?path=${q('없는.hwp')}`, headers: KIM })).status).toBe(404);
    // 회원은 공유 폴더 밖 문서를 열 수 없다
    expect((await raw(port, { path: `/api/live?path=${q('../footnote-01.hwp')}`, headers: KIM })).status).toBe(400);
  });
});
