// 탭별 로그인과 같은 아이디 중복 로그인 차단 (사용자 요청 2026-11-03): 새 탭은 로그인부터, 같은 아이디로 로그인하면 앞 탭이 끊기고
// 이유를 알려 준다, 다른 회원이면 두 탭이 함께 쓴다, 끊긴 세션의 알림 스트림은 닫힌다, 닫힌 탭의 쿠키는 정리된다
import { copyFileSync, mkdirSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../src/main.ts';
import { fixture, raw, tempConfig } from './helpers.ts';

const HEADER = { 'x-hwpro': '1' };
let server: Server;
let port = 0;
const jar = new Map<string, string>(); // 한 브라우저의 쿠키 상자 (탭들이 함께 쓴다)

const body = (res: { body: Buffer }) => JSON.parse(res.body.toString());
// 응답의 set-cookie를 쿠키 상자에 반영한다 (Max-Age=0이면 지운다)
function keep(res: { headers: Record<string, unknown> }) {
  for (const line of (res.headers['set-cookie'] as string[] | undefined) ?? []) {
    const [pair] = line.split(';');
    const [k, v] = pair.split('=');
    if (/Max-Age=0/.test(line)) jar.delete(k);
    else jar.set(k, v);
  }
}
const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
const tab = (id: string) => ({ ...HEADER, 'x-hwpro-tab': id });
async function call(tabId: string, method: string, path: string, data?: unknown) {
  const res = await raw(port, {
    method,
    path,
    headers: { ...tab(tabId), cookie: cookie(), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? new TextEncoder().encode(JSON.stringify(data)) : undefined,
  });
  keep(res);
  return res;
}
const login = (tabId: string, id: string, password: string) => call(tabId, 'POST', '/api/auth/login', { id, password });
const status = async (tabId: string) => body(await call(tabId, 'GET', '/api/auth/status'));

beforeAll(async () => {
  const config = tempConfig();
  mkdirSync(join(config.docsRoot, '공유'), { recursive: true });
  copyFileSync(fixture('footnote-01.hwp'), join(config.docsRoot, '공유', 'a.hwp'));
  server = await startServer(config);
  port = (server.address() as AddressInfo).port;
  await call('tab-master-1', 'POST', '/api/auth/setup', { password: 'master-pass-1' });
  for (const id of ['u001', 'u002']) {
    const created = body(await call('tab-master-1', 'POST', '/api/users', { id, name: id, role: 'editor' }));
    await login(`tab-${id}-setup`, id, created.tempPassword);
    await call(`tab-${id}-setup`, 'POST', '/api/auth/password', { current: created.tempPassword, next: `${id}-pass-123` });
  }
});
afterAll(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));

describe('탭별 로그인', () => {
  it('탭 쿠키는 탭 번호가 붙은 이름이고, 브라우저를 닫으면 사라진다(만료 시각 없음)', async () => {
    const res = await login('tab-aaaaaaaa', 'u001', 'u001-pass-123');
    const line = String((res.headers['set-cookie'] as string[])[0]);
    expect(line).toMatch(/^hwpro_sid_tab-aaaaaaaa=/);
    expect(line).toMatch(/HttpOnly/);
    expect(line).not.toMatch(/Max-Age/);
  });

  it('같은 브라우저라도 새 탭은 로그인부터 한다', async () => {
    expect((await status('tab-aaaaaaaa')).user.id).toBe('u001');
    expect((await status('tab-bbbbbbbb')).user).toBeNull();
  });

  it('다른 회원(002)으로 로그인하면 두 탭이 함께 쓴다', async () => {
    await login('tab-bbbbbbbb', 'u002', 'u002-pass-123');
    expect((await status('tab-aaaaaaaa')).user.id).toBe('u001');
    expect((await status('tab-bbbbbbbb')).user.id).toBe('u002');
  });

  it('같은 아이디(001)로 새 탭에서 로그인하면 앞 탭은 끊기고, 그 이유를 알려 준다', async () => {
    await login('tab-cccccccc', 'u001', 'u001-pass-123');
    expect((await status('tab-cccccccc')).user.id).toBe('u001');
    const old = await status('tab-aaaaaaaa');
    expect(old.user).toBeNull();
    expect(old.replaced).toBe(true);
    const denied = await call('tab-aaaaaaaa', 'GET', '/api/files?dir=');
    expect(denied.status).toBe(401);
    expect(body(denied).error).toBe('LOGGED_IN_ELSEWHERE');
    expect(body(denied).message).toContain('다른 창');
    expect((await status('tab-bbbbbbbb')).user.id).toBe('u002'); // 다른 회원은 그대로
  });

  it('끊긴 탭의 알림 스트림은 바로 닫힌다', async () => {
    await login('tab-dddddddd', 'u002', 'u002-pass-123'); // 002가 새 탭(dddd)에서 로그인 → bbbb는 끊긴다
    await login('tab-bbbbbbbb', 'u002', 'u002-pass-123'); // 다시 bbbb로 로그인 → dddd가 끊긴다
    const ended = new Promise<string>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/api/live?path=${encodeURIComponent('a.hwp')}`, headers: { host: `127.0.0.1:${port}`, ...tab('tab-bbbbbbbb'), cookie: cookie() } }, (res) => {
        if (res.statusCode !== 200) return reject(new Error(String(res.statusCode)));
        res.on('data', () => {});
        res.on('end', () => resolve('closed'));
      });
      req.on('error', () => resolve('closed'));
      req.end();
    });
    await new Promise((r) => setTimeout(r, 100));
    await login('tab-eeeeeeee', 'u002', 'u002-pass-123'); // bbbb를 끊는다
    expect(await ended).toBe('closed');
  });

  it('닫힌 탭이 남긴 쓸모없는 쿠키는 상태를 물을 때 지운다 (같은 아이디 로그인으로 끊긴 탭의 쿠키는 이유를 알리려고 남긴다)', async () => {
    jar.set('hwpro_sid_tab-zzzzzzzz', 'expired-or-unknown-session');
    await status('tab-cccccccc');
    expect(jar.has('hwpro_sid_tab-zzzzzzzz')).toBe(false);
    expect(jar.has('hwpro_sid_tab-aaaaaaaa')).toBe(true);  // 끊긴 이유를 알려 줄 쿠키
    expect(jar.has('hwpro_sid_tab-cccccccc')).toBe(true);  // 살아 있는 쿠키
  });

  it('로그아웃은 그 탭 쿠키만 지운다', async () => {
    await call('tab-cccccccc', 'POST', '/api/auth/logout');
    expect((await status('tab-cccccccc')).user).toBeNull();
    expect((await status('tab-eeeeeeee')).user.id).toBe('u002');
  });
});

// 같은 아이디로 로그인하면 앞 탭이 끊기므로 맨 뒤에 둔다
describe('홈 화면 앱', () => {
  it('홈 화면에 설치한 앱(x-hwpro-app)은 닫았다 열어도 로그인이 남게 쿠키를 7일 둔다', async () => {
    const res = await raw(port, {
      method: 'POST', path: '/api/auth/login',
      headers: { ...tab('app_cccccccc'), 'x-hwpro-app': '1', 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ id: 'u001', password: 'u001-pass-123' })),
    });
    const line = String((res.headers['set-cookie'] as string[])[0]);
    expect(line).toMatch(/^hwpro_sid_app_cccccccc=/);
    expect(line).toMatch(/Max-Age=604800/);
  });
});
