// 회원 출입구(같은 네트워크): 주소·Origin 검사, 바깥에서 못 하는 일(첫 설정·서버 끄기·마스터), 회원 접속, 보안 헤더, 감사 로그
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { hostname } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lanAddresses, startServer } from '../src/main.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { raw, tempConfig } from './helpers.ts';

const HEADER = { 'x-hwpro': '1' };
const MASTER_PW = 'master-pass-1';
let config: Config;
let shutdowns = 0;
let server: Awaited<ReturnType<typeof startServer>>;
let local = 0; // 마스터 출입구
let lan = 0;   // 회원 출입구
let MASTER: Record<string, string>;

const body = (res: { body: Buffer }) => JSON.parse(res.body.toString());
const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0];
const post = (port: number, path: string, data: unknown, headers: Record<string, string> = HEADER) =>
  raw(port, { method: 'POST', path, headers: { ...headers, 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(data)) });

beforeAll(async () => {
  config = tempConfig({ lanPort: 0 });
  server = await startServer(config, undefined, () => { shutdowns++; });
  local = (server.address() as AddressInfo).port;
  lan = (server.lan!.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('회원 출입구 (같은 네트워크)', () => {
  it('마스터 첫 설정은 회원 출입구에서 할 수 없고, 상태도 "바깥"으로 알려 준다', async () => {
    expect(body(await raw(lan, { path: '/api/auth/status', headers: HEADER }))).toMatchObject({ setupNeeded: true, local: false });
    const res = await post(lan, '/api/auth/setup', { password: MASTER_PW });
    expect(res.status).toBe(403);
    expect(body(res).error).toBe('LOCAL_ONLY');
    // 마스터 출입구에서는 된다
    const setup = await post(local, '/api/auth/setup', { password: MASTER_PW });
    expect(setup.status).toBe(200);
    MASTER = { ...HEADER, cookie: cookieOf(setup) };
    expect(body(await raw(local, { path: '/api/auth/status', headers: MASTER }))).toMatchObject({ local: true, user: { id: 'Master' } });
  });

  it('이 PC의 IP·PC 이름·127.0.0.1로 온 요청만 받는다 (DNS 리바인딩 방어)', async () => {
    for (const host of [...lanAddresses(), hostname(), hostname().toUpperCase(), '127.0.0.1']) {
      expect((await raw(lan, { path: '/api/health', headers: { host: `${host}:${lan}` } })).status, host).toBe(200);
    }
    const evil = await raw(lan, { path: '/api/health', headers: { host: `evil.example:${lan}` } });
    expect(body(evil).error).toBe('BAD_HOST');
    // 마스터 출입구는 지금처럼 127.0.0.1만
    if (lanAddresses()[0]) expect((await raw(local, { path: '/api/health', headers: { host: `${lanAddresses()[0]}:${local}` } })).status).toBe(403);
  });

  it('다른 주소의 화면(Origin)에서 보낸 요청은 막는다', async () => {
    const res = await raw(lan, { path: '/api/auth/status', headers: { ...HEADER, origin: 'http://evil.example' } });
    expect(body(res).error).toBe('BAD_ORIGIN');
    expect((await raw(lan, { path: '/api/auth/status', headers: { ...HEADER, origin: `http://127.0.0.1:${lan}` } })).status).toBe(200);
  });

  it('서버 끄기는 회원 출입구에서 할 수 없다', async () => {
    const res = await raw(lan, { method: 'POST', path: '/api/shutdown', headers: HEADER });
    expect(res.status).toBe(401); // 종료 API가 없는 것처럼 일반 API로 넘어가 로그인부터 요구한다
    await new Promise((r) => setTimeout(r, 200));
    expect(shutdowns).toBe(0);
  });

  it('마스터는 회원 출입구에서 로그인할 수 없고, 여러 번 시도해도 마스터 계정이 잠기지 않는다', async () => {
    for (let i = 0; i < 7; i++) {
      const res = await post(lan, '/api/auth/login', { id: i % 2 ? 'master' : ' Master ', password: 'wrong-pass' });
      expect(body(res).error).toBe('MASTER_LOCAL_ONLY');
    }
    expect(body(await post(lan, '/api/auth/login', { id: 'Master', password: MASTER_PW })).error).toBe('MASTER_LOCAL_ONLY');
    const again = await post(local, '/api/auth/login', { id: 'Master', password: MASTER_PW });
    expect(again.status).toBe(200);
    MASTER = { ...HEADER, cookie: cookieOf(again) }; // 한 아이디는 한 곳에서만: 새 로그인이 앞 로그인을 끊는다
  });

  it('마스터 세션 쿠키를 회원 출입구로 보내도 마스터로 쓰지 못한다', async () => {
    expect(body(await raw(lan, { path: '/api/auth/status', headers: MASTER })).user).toBeNull();
    expect(body(await raw(lan, { path: '/api/users', headers: MASTER })).error).toBe('MASTER_LOCAL_ONLY');
    expect(body(await raw(lan, { path: '/api/files', headers: MASTER })).error).toBe('MASTER_LOCAL_ONLY');
  });

  it('회원은 회원 출입구로 들어와 공유 폴더를 쓰고, 감사 로그에 접속한 IP가 남는다', async () => {
    const created = body(await post(local, '/api/users', { id: 'kim', name: '김철수', role: 'editor' }, MASTER));
    const login = await post(lan, '/api/auth/login', { id: 'kim', password: created.tempPassword });
    expect(login.status).toBe(200);
    const kim = { ...HEADER, cookie: cookieOf(login) };
    expect((await post(lan, '/api/auth/password', { current: created.tempPassword, next: 'kim-pass-123' }, kim)).status).toBe(200);
    expect(body(await raw(lan, { path: '/api/files', headers: kim })).root).toBe('공유 폴더');
    expect(body(await raw(lan, { path: '/api/users', headers: kim })).error).toBe('MASTER_ONLY');

    const lines = readFileSync(config.auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.find((l) => l.action === 'login' && l.actor === 'kim')).toMatchObject({ from: '127.0.0.1' });
    expect(lines.find((l) => l.action === 'login' && l.actor === 'Master')).toMatchObject({ from: 'local' });
  });

  it('회원 안내문 주소(/api/server-info)는 마스터만 보고, 회원 출입구 포트를 쓴다', async () => {
    const info = body(await raw(local, { path: '/api/server-info', headers: MASTER }));
    expect(info.lanUrls).toEqual(lanAddresses().map((ip) => `http://${ip}:${lan}/`));
    expect((await raw(local, { path: '/api/server-info', headers: HEADER })).status).toBe(401);
  });

  it('모든 응답에 보안 헤더가 붙는다 (다른 사이트 iframe 금지, 형식 추측 금지, 주소 유출 금지)', async () => {
    for (const [port, path] of [[lan, '/'], [lan, '/api/health'], [local, '/studio/'], [lan, '/nope']] as const) {
      const res = await raw(port, { path });
      expect(res.headers['content-security-policy'], path).toBe("frame-ancestors 'self'");
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('회원 출입구를 열지 않으면(기본) 서버는 마스터 출입구만 연다', async () => {
    const only = await startServer(tempConfig());
    expect(only.lan).toBeNull();
    const info = body(await raw((only.address() as AddressInfo).port, { path: '/api/auth/status', headers: HEADER }));
    expect(info.local).toBe(true);
    await new Promise((r) => only.close(r));
  });

  it('HWPRO_LAN_PORT: 없거나 off면 닫고, 숫자면 그 포트로 연다 (run.bat은 8788)', () => {
    expect(loadConfig({}).lanPort).toBeNull();
    expect(loadConfig({ HWPRO_LAN_PORT: 'off' }).lanPort).toBeNull();
    expect(loadConfig({ HWPRO_LAN_PORT: '8788' }).lanPort).toBe(8788);
  });

  it('회원 등록 요청은 회원 출입구에서만, 처리는 마스터만, 한 곳에서 한 시간에 10번까지 (H39)', async () => {
    const ask = (id: string, port = lan) => post(port, '/api/auth/request', { id, name: '박', memo: '', password: 'park-pass-1' });
    expect((await ask('park1', local)).status).toBe(401);
    expect((await ask('park1')).status).toBe(201);
    expect((await raw(lan, { path: '/api/requests', headers: HEADER })).status).toBe(401);
    expect(body(await raw(local, { path: '/api/requests', headers: MASTER })).requests).toMatchObject([{ id: 'park1', name: '박' }]);
    expect((await post(lan, '/api/requests/park1/approve', { role: 'editor' })).status).toBe(401);
    expect((await post(local, '/api/requests/park1/approve', { role: 'editor' }, MASTER)).status).toBe(200);
    const login = await post(lan, '/api/auth/login', { id: 'park1', password: 'park-pass-1' });
    expect(login.status).toBe(200);
    // 회원은 목록을 보거나 승인할 수 없다
    const PARK = { ...HEADER, cookie: cookieOf(login) };
    expect(body(await raw(lan, { path: '/api/requests', headers: PARK })).error).toBe('MASTER_ONLY');
    expect(body(await post(lan, '/api/requests/x/approve', { role: 'editor' }, PARK)).error).toBe('MASTER_ONLY');
    // 이미 있는 아이디라 거절된 것도 센다
    for (let i = 0; i < 9; i++) expect(body(await ask('park1')).error).toBe('ID_TAKEN');
    expect(body(await ask('park2')).error).toBe('IP_LOCKED');
  });
});
