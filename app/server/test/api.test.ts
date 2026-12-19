// HTTP 입구(Host·Origin·전용 헤더 검사), 파일 API, 정적 파일 제공을 실제 서버로 확인한다
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { loadEngine } from '../src/engine.ts';
import { startServer } from '../src/main.ts';
import { raw, tempConfig } from './helpers.ts';

let server: Server;
let port = 0;
let config: Config;
const HEADER = { 'x-hwpro': '1' };
let APP: Record<string, string> = HEADER; // 마스터로 로그인한 요청 머리
const MASTER_PW = 'master-pass-1';

const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0];
const post = (path: string, body: unknown, headers: Record<string, string> = APP) =>
  raw(port, { method: 'POST', path, headers: { ...headers, 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(body)) });

beforeAll(async () => {
  config = tempConfig({ maxUploadBytes: 1024 * 1024 });
  server = await startServer(config);
  port = (server.address() as AddressInfo).port;
  const setup = await post('/api/auth/setup', { password: MASTER_PW }, HEADER);
  APP = { ...HEADER, cookie: cookieOf(setup) };
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('보안 입구', () => {
  it('Host가 다른 요청은 403 (DNS 리바인딩 방어)', async () => {
    const res = await raw(port, { path: '/api/files', headers: { ...APP, host: 'evil.example:80' } });
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body.toString()).error).toBe('BAD_HOST');
    // 받은 주소와 들어와야 할 주소를 함께 알린다 (2026-12-01)
    expect(JSON.parse(res.body.toString()).message).toContain('evil.example:80');
    expect(JSON.parse(res.body.toString()).message).toContain(`http://127.0.0.1:${port}`);
  });
  it('화면 주소(브라우저)로 막히면 JSON 대신 읽을 수 있는 안내 쪽을 준다 (2026-12-02)', async () => {
    const res = await raw(port, { path: '/', headers: { ...APP, host: 'evil.example:80', accept: 'text/html,application/xhtml+xml' } });
    expect(res.status).toBe(403);
    expect(String(res.headers['content-type'])).toContain('text/html');
    const body = res.body.toString();
    expect(body).toContain('이 주소로는 hwpRo에 들어올 수 없습니다');
    expect(body).toContain('evil.example:80');
    expect(body).not.toContain('<script');
  });
  it('localhost:포트는 허용', async () => {
    expect((await raw(port, { path: '/api/files', headers: { ...APP, host: `localhost:${port}` } })).status).toBe(200);
  });
  it('전용 헤더가 없는 API 요청은 403', async () => {
    expect((await raw(port, { path: '/api/files' })).status).toBe(403);
  });
  it('다른 출처(Origin)에서 온 쓰기 요청은 403', async () => {
    const res = await raw(port, { method: 'PUT', path: '/api/file?path=footnote-01.hwp', headers: { ...APP, origin: 'https://evil.example', 'if-match': '"x"' }, body: new Uint8Array(1) });
    expect(JSON.parse(res.body.toString()).error).toBe('BAD_ORIGIN');
  });
  it('상태 확인은 헤더 없이도 된다', async () => {
    const res = await raw(port, { path: '/api/health' });
    expect(JSON.parse(res.body.toString())).toEqual({ ok: true, engine: expect.stringMatching(/^\d+\.\d+\.\d+/) });
  });
  it('응답에 CORS 허용 헤더를 절대 보내지 않는다', async () => {
    const res = await raw(port, { path: '/api/files', headers: { ...APP, origin: `http://127.0.0.1:${port}` } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('파일 API', () => {
  it('목록 → 읽기 → 저장 → 다시 읽기', async () => {
    const list = JSON.parse((await raw(port, { path: '/api/files', headers: APP })).body.toString());
    expect(list.entries.map((e: { name: string }) => e.name)).toEqual(['공유', '하위 폴더', 'footnote-01.hwp']);

    const got = await raw(port, { path: '/api/file?path=footnote-01.hwp', headers: APP });
    expect(got.status).toBe(200);
    expect(got.headers['x-hwpro-pages']).toBe('6');
    const etag = got.headers.etag as string;

    const doc = new (loadEngine().HwpDocument)(new Uint8Array(got.body));
    doc.insertText(0, 2, 0, 'API저장 ');
    const next = doc.exportHwp();
    doc.free();

    const put = await raw(port, { method: 'PUT', path: '/api/file?path=footnote-01.hwp', headers: { ...APP, 'if-match': etag, origin: `http://127.0.0.1:${port}` }, body: next });
    expect(put.status).toBe(200);
    expect(put.headers.etag).not.toBe(etag);
    expect(new Uint8Array(readFileSync(join(config.docsRoot, 'footnote-01.hwp')))).toEqual(next);

    const stale = await raw(port, { method: 'PUT', path: '/api/file?path=footnote-01.hwp', headers: { ...APP, 'if-match': etag }, body: next });
    expect(stale.status).toBe(409);
  });

  it('목록 응답에 문서 폴더의 실제 경로가 들어 있다', async () => {
    const list = JSON.parse((await raw(port, { path: '/api/files', headers: APP })).body.toString());
    expect(list.root).toContain('hwpRo-docs');
  });
  it('POST /api/import는 201과 들어간 경로를 돌려주고, 전용 헤더 없이는 403', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('../../fixtures/samples/hwp-img-001.hwp', import.meta.url)));
    const res = await raw(port, { method: 'POST', path: `/api/import?name=${encodeURIComponent('가져온 문서.hwp')}`, headers: APP, body: bytes });
    expect(res.status).toBe(201);
    expect(JSON.parse(res.body.toString()).path).toBe('가져온 문서.hwp');
    expect((await raw(port, { method: 'POST', path: '/api/import?name=x.hwp', body: bytes })).status).toBe(403);
  });
  it('POST /api/new는 빈 문서를 만들어 경로를 돌려준다. 확장자가 없으면 .hwp, 같은 이름이면 (2), .hwpx면 HWPX', async () => {
    // 사용자 요청(2026-11-10): 새 문서를 시작하는 기능
    const make = async (name: string) => {
      const res = await raw(port, { method: 'POST', path: `/api/new?name=${encodeURIComponent(name)}`, headers: APP });
      expect(res.status).toBe(201);
      return JSON.parse(res.body.toString()).path as string;
    };
    expect(await make('회의록')).toBe('회의록.hwp');
    expect(await make('회의록')).toBe('회의록 (2).hwp');
    expect(await make('보고서.hwpx')).toBe('보고서.hwpx');
    for (const path of ['회의록.hwp', '보고서.hwpx']) {
      const got = await raw(port, { path: `/api/file?path=${encodeURIComponent(path)}`, headers: APP });
      expect(got.status).toBe(200);
      const doc = new (loadEngine().HwpDocument)(new Uint8Array(got.body));
      expect(doc.pageCount()).toBe(1);
      // HWPX 는 zip(PK), HWP 는 복합 문서(D0 CF 11 E0)
      expect([...got.body.subarray(0, 2)]).toEqual(path.endsWith('.hwpx') ? [0x50, 0x4b] : [0xd0, 0xcf]);
      doc.free();
    }
    expect((await raw(port, { method: 'POST', path: '/api/new?name=x' })).status).toBe(403);
  });
  it('새 문서·가져오기는 지금 보는 폴더(dir)에 넣는다. 문서 폴더 밖·없는 폴더는 막는다 (사용자 결정 2026-11-27)', async () => {
    mkdirSync(join(config.docsRoot, '하위 시험'), { recursive: true });
    const res = await raw(port, { method: 'POST', path: `/api/new?name=${encodeURIComponent('하위 새 문서')}&dir=${encodeURIComponent('하위 시험')}`, headers: APP });
    expect(res.status).toBe(201);
    expect(JSON.parse(res.body.toString()).path).toBe('하위 시험/하위 새 문서.hwp');
    expect(existsSync(join(config.docsRoot, '하위 시험', '하위 새 문서.hwp'))).toBe(true);
    const bytes = new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url)));
    const imp = await raw(port, { method: 'POST', path: `/api/import?name=a.hwp&dir=${encodeURIComponent('하위 시험')}`, headers: APP, body: bytes });
    expect(JSON.parse(imp.body.toString()).path).toBe('하위 시험/a.hwp');
    for (const dir of ['..', '../..', '없는 폴더']) {
      expect((await raw(port, { method: 'POST', path: `/api/new?name=x&dir=${encodeURIComponent(dir)}`, headers: APP })).status).toBeGreaterThanOrEqual(400);
    }
  });
  it('DELETE /api/file은 문서를 휴지통으로 옮기고 그 경로를 돌려주며, 전용 헤더 없이는 403', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('../../fixtures/samples/hwp-img-001.hwp', import.meta.url)));
    const path = JSON.parse((await raw(port, { method: 'POST', path: '/api/import?name=trash-me.hwp', headers: APP, body: bytes })).body.toString()).path;
    expect((await raw(port, { method: 'DELETE', path: `/api/file?path=${encodeURIComponent(path)}` })).status).toBe(403);
    const res = await raw(port, { method: 'DELETE', path: `/api/file?path=${encodeURIComponent(path)}`, headers: APP });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body.toString()).trashedTo).toContain('trash');
    expect((await raw(port, { path: `/api/file?path=${encodeURIComponent(path)}`, headers: APP })).status).toBe(404);
  });
  it('한글 경로를 URL 인코딩해 읽을 수 있다', async () => {
    const path = encodeURIComponent('하위 폴더/긴 문서 이름 SO-SUEOP.hwpx');
    expect((await raw(port, { path: `/api/file?path=${path}`, headers: APP })).status).toBe(200);
  });
  it('URL 인코딩된 상위 폴더(%2e%2e)는 400', async () => {
    expect((await raw(port, { path: '/api/file?path=%2e%2e%2fsecret.hwp', headers: APP })).status).toBe(400);
  });
  it('허용 크기를 넘는 업로드는 413', async () => {
    const res = await raw(port, { method: 'PUT', path: '/api/file?path=footnote-01.hwp', headers: { ...APP, 'if-match': '"x"' }, body: new Uint8Array(config.maxUploadBytes + 1) });
    expect(res.status).toBe(413);
  });
  it('문서가 아닌 확장자는 400', async () => {
    expect((await raw(port, { path: '/api/file?path=memo.txt', headers: APP })).status).toBe(400);
  });
  it('없는 API는 404', async () => {
    expect((await raw(port, { path: '/api/nope', headers: APP })).status).toBe(404);
  });
});

describe('정적 파일', () => {
  it('/ 는 웹 셸, /studio/ 는 studio', async () => {
    expect((await raw(port, { path: '/' })).body.toString()).toContain('shell');
    expect((await raw(port, { path: '/studio/' })).body.toString()).toContain('studio');
  });
  it('wasm은 application/wasm으로 보낸다', async () => {
    expect((await raw(port, { path: '/studio/assets/engine.wasm' })).headers['content-type']).toBe('application/wasm');
  });
  it('studio 서비스 워커는 등록하지 않고, 이미 등록된 것은 캐시를 비우고 물러나게 한다', async () => {
    const register = await raw(port, { path: '/studio/registerSW.js' });
    expect(register.status).toBe(200);
    expect(register.headers['cache-control']).toBe('no-store');
    expect(register.body.toString()).toContain('unregister()');
    expect(register.body.toString()).not.toContain('.register(');
    const sw = await raw(port, { path: '/studio/sw.js' });
    expect(sw.body.toString()).toContain('caches.delete');
    expect(sw.body.toString()).toContain('self.registration.unregister()');
  });
  it('해시가 붙은 빌드 파일만 오래 캐시하고, 나머지는 매번 서버에 확인한다', async () => {
    expect((await raw(port, { path: '/studio/assets/engine.wasm' })).headers['cache-control']).toContain('immutable');
    expect((await raw(port, { path: '/studio/' })).headers['cache-control']).toBe('no-cache');
    expect((await raw(port, { path: '/' })).headers['cache-control']).toBe('no-cache');
  });
  it('정적 경로로 상위 폴더를 읽을 수 없다', async () => {
    for (const path of ['/studio/%2e%2e/%2e%2e/state.json', '/%2e%2e/backups', '/..%2f..%2fstate.json']) {
      const res = await raw(port, { path });
      expect([400, 404]).toContain(res.status);
    }
  });
  it('잘못된 % 인코딩은 500이 아니라 400', async () => {
    expect((await raw(port, { path: '/studio/%E0%A4%A' })).status).toBe(400);
  });
  it('GET·HEAD가 아닌 정적 요청은 405', async () => {
    expect((await raw(port, { method: 'POST', path: '/' })).status).toBe(405);
  });
});

describe('회원과 권한 (서버에서 강제)', () => {
  // 회원을 만들고 첫 접속에서 비밀번호를 바꾼 뒤, 그 회원의 요청 머리를 돌려준다
  async function member(id: string, role: 'editor' | 'viewer') {
    const created = JSON.parse((await post('/api/users', { id, name: id, role })).body.toString());
    const login = await post('/api/auth/login', { id, password: created.tempPassword }, HEADER);
    const headers = { ...HEADER, cookie: cookieOf(login) };
    expect((await post('/api/auth/password', { current: created.tempPassword, next: `${id}-pass-1` }, headers)).status).toBe(200);
    return headers;
  }

  it('로그인하지 않으면 문서·회원 API가 모두 401', async () => {
    for (const path of ['/api/files', '/api/file?path=footnote-01.hwp', '/api/users']) {
      expect((await raw(port, { path, headers: HEADER })).status, path).toBe(401);
    }
    expect((await raw(port, { method: 'PUT', path: '/api/file?path=footnote-01.hwp', headers: { ...HEADER, 'if-match': '"x"' }, body: new Uint8Array(1) })).status).toBe(401);
  });
  it('마스터 첫 설정은 한 번만 되고, 상태 API가 설정 여부와 로그인한 사람을 알려 준다', async () => {
    expect((await post('/api/auth/setup', { password: 'other-pass-1' }, HEADER)).status).toBe(409);
    expect(JSON.parse((await raw(port, { path: '/api/auth/status', headers: HEADER })).body.toString())).toEqual({ setupNeeded: false, user: null, local: true, replaced: false });
    const me = JSON.parse((await raw(port, { path: '/api/auth/status', headers: APP })).body.toString());
    expect(me.user).toMatchObject({ id: 'Master', role: 'master' });
  });
  it('세션 쿠키는 HttpOnly·SameSite=Strict이고, 응답에 비밀번호 해시가 없다', async () => {
    const login = await post('/api/auth/login', { id: 'Master', password: MASTER_PW }, HEADER);
    APP = { ...HEADER, cookie: cookieOf(login) }; // 한 아이디는 한 곳에서만: 새 로그인이 앞 로그인을 끊는다
    expect(String(login.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(String(login.headers['set-cookie'])).toMatch(/SameSite=Strict/);
    const list = (await raw(port, { path: '/api/users', headers: APP })).body.toString();
    expect(list).not.toMatch(/scrypt|password/);
  });
  it('첫 접속한 회원은 비밀번호를 바꾸기 전에 다른 API를 쓸 수 없다', async () => {
    const created = JSON.parse((await post('/api/users', { id: 'first-timer', name: '처음', role: 'editor' })).body.toString());
    const headers = { ...HEADER, cookie: cookieOf(await post('/api/auth/login', { id: 'first-timer', password: created.tempPassword }, HEADER)) };
    const res = await raw(port, { path: '/api/files', headers });
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body.toString()).error).toBe('PASSWORD_CHANGE_REQUIRED');
  });
  it('회원에게는 공유 폴더만 보이고, 그 밖의 문서는 열 수 없다', async () => {
    copyFileSync(join(config.docsRoot, 'footnote-01.hwp'), join(config.docsRoot, '공유', '공유 문서.hwp'));
    const editor = await member('editor1', 'editor');
    const list = JSON.parse((await raw(port, { path: '/api/files', headers: editor })).body.toString());
    expect(list.entries.map((e: { path: string }) => e.path)).toEqual(['공유 문서.hwp']);
    expect(list.root).not.toContain(config.docsRoot);
    expect((await raw(port, { path: `/api/file?path=${encodeURIComponent('공유 문서.hwp')}`, headers: editor })).status).toBe(200);
    expect((await raw(port, { path: '/api/file?path=footnote-01.hwp', headers: editor })).status).toBe(404);
    expect((await raw(port, { path: '/api/file?path=..%2Ffootnote-01.hwp', headers: editor })).status).toBe(400);
  });
  it('회원은 회원 관리를 할 수 없다, 열람자는 가져오기·새 문서·지우기를 할 수 없다 (403)', async () => {
    const editor = await member('editor2', 'editor');
    const viewer = await member('viewer2', 'viewer');
    expect((await raw(port, { path: '/api/users', headers: editor })).status).toBe(403);
    expect((await post('/api/users', { id: 'x1', name: 'x', role: 'viewer' }, editor)).status).toBe(403);
    const hwp = readFileSync(join(config.docsRoot, '공유', '공유 문서.hwp'));
    expect((await raw(port, { method: 'POST', path: '/api/import?name=x.hwp', headers: viewer, body: hwp })).status).toBe(403);
    expect((await raw(port, { method: 'POST', path: '/api/new?name=x', headers: viewer })).status).toBe(403);
    expect((await raw(port, { method: 'DELETE', path: `/api/file?path=${encodeURIComponent('공유 문서.hwp')}`, headers: viewer })).status).toBe(403);
    // 마스터가 넣은 문서는 편집자도 못 지운다
    expect(JSON.parse(String((await raw(port, { method: 'DELETE', path: `/api/file?path=${encodeURIComponent('공유 문서.hwp')}`, headers: editor })).body)).error).toBe('NOT_OWNER');
  });
  it('편집자는 공유 폴더에 가져오기·새 문서를 하고, 자기가 넣은 문서만 지운다 (H34)', async () => {
    const kim = await member('editor-kim', 'editor');
    const lee = await member('editor-lee', 'editor');
    const json = (r: { body: unknown }) => JSON.parse(String(r.body));
    const made = await raw(port, { method: 'POST', path: '/api/new?name=' + encodeURIComponent('김 새 문서'), headers: kim });
    expect(made.status).toBe(201);
    expect(json(made).path).toBe('김 새 문서.hwp');
    expect(existsSync(join(config.docsRoot, '공유', '김 새 문서.hwp'))).toBe(true);
    const hwp = readFileSync(join(config.docsRoot, '공유', '공유 문서.hwp'));
    const up = await raw(port, { method: 'POST', path: '/api/import?name=' + encodeURIComponent('김 올림.hwp'), headers: kim, body: hwp });
    expect(json(up).path).toBe('김 올림.hwp');
    // 공유 폴더 밖으로는 못 넣는다
    expect((await raw(port, { method: 'POST', path: '/api/new?name=x&dir=..', headers: kim })).status).toBe(400);
    const mine = (h: Record<string, string>) => raw(port, { path: '/api/files', headers: h }).then((r) => json(r).entries.filter((e: { mine?: boolean }) => e.mine).map((e: { name: string }) => e.name).sort());
    expect(await mine(kim)).toEqual(['김 새 문서.hwp', '김 올림.hwp']);
    expect(await mine(lee)).toEqual([]);
    const del = (name: string, h: Record<string, string>) => raw(port, { method: 'DELETE', path: `/api/file?path=${encodeURIComponent(name)}`, headers: h });
    expect(json(await del('김 올림.hwp', lee)).error).toBe('NOT_OWNER');
    const gone = await del('김 올림.hwp', kim);
    expect(gone.status).toBe(200);
    expect(json(gone).trashedTo).toBeNull();
    expect(existsSync(join(config.docsRoot, '공유', '김 올림.hwp'))).toBe(false);
    expect(await mine(kim)).toEqual(['김 새 문서.hwp']);
    // 마스터도 지울 수 있다
    expect((await del('공유/김 새 문서.hwp', APP)).status).toBe(200);
  });
  it('열람자가 저장하면 403이고 문서는 바뀌지 않는다, 편집자는 저장된다', async () => {
    const viewer = await member('viewer1', 'viewer');
    const editor = await member('editor3', 'editor');
    const path = `/api/file?path=${encodeURIComponent('공유 문서.hwp')}`;
    const got = await raw(port, { path, headers: viewer });
    const before = readFileSync(join(config.docsRoot, '공유', '공유 문서.hwp'));
    const doc = new (loadEngine().HwpDocument)(new Uint8Array(got.body));
    doc.insertText(0, 2, 0, '수정 ');
    const next = doc.exportHwp();
    doc.free();
    const denied = await raw(port, { method: 'PUT', path, headers: { ...viewer, 'if-match': got.headers.etag as string }, body: next });
    expect(denied.status).toBe(403);
    expect(readFileSync(join(config.docsRoot, '공유', '공유 문서.hwp'))).toEqual(before);
    const ok = await raw(port, { method: 'PUT', path, headers: { ...editor, 'if-match': got.headers.etag as string }, body: next });
    expect(ok.status).toBe(200);
  });
  it('사용 중지된 회원은 기존 로그인으로도 바로 막힌다', async () => {
    const editor = await member('editor4', 'editor');
    expect((await raw(port, { path: '/api/files', headers: editor })).status).toBe(200);
    const patch = await raw(port, { method: 'PATCH', path: '/api/users/editor4', headers: { ...APP, 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify({ status: 'disabled' })) });
    expect(patch.status).toBe(200);
    expect((await raw(port, { path: '/api/files', headers: editor })).status).toBe(401);
  });
  it('다른 출처에서 보낸 회원 추가 요청과 전용 헤더 없는 요청은 막힌다 (CSRF)', async () => {
    expect((await post('/api/users', { id: 'csrf1', name: 'x', role: 'viewer' }, { ...APP, origin: 'https://evil.example' })).status).toBe(403);
    const { 'x-hwpro': _, ...noHeader } = APP;
    expect((await post('/api/users', { id: 'csrf2', name: 'x', role: 'viewer' }, noHeader)).status).toBe(403);
    const list = (await raw(port, { path: '/api/users', headers: APP })).body.toString();
    expect(list).not.toContain('csrf');
  });
  it('로그아웃하면 그 쿠키로는 더 못 들어온다', async () => {
    const headers = { ...HEADER, cookie: cookieOf(await post('/api/auth/login', { id: 'Master', password: MASTER_PW }, HEADER)) };
    expect((await raw(port, { path: '/api/files', headers })).status).toBe(200);
    await post('/api/auth/logout', {}, headers);
    expect((await raw(port, { path: '/api/files', headers })).status).toBe(401);
    APP = { ...HEADER, cookie: cookieOf(await post('/api/auth/login', { id: 'Master', password: MASTER_PW }, HEADER)) };
  });
});

describe('종료 API', () => {
  it('onShutdown이 없으면 404', async () => {
    expect((await raw(port, { method: 'POST', path: '/api/shutdown', headers: APP })).status).toBe(404);
  });
  it('전용 헤더가 있어야 하고, 있으면 onShutdown을 부른다', async () => {
    let called = 0;
    const s = await startServer(tempConfig(), undefined, () => { called++; });
    const p = (s.address() as AddressInfo).port;
    expect((await raw(p, { method: 'POST', path: '/api/shutdown' })).status).toBe(403);
    expect((await raw(p, { method: 'POST', path: '/api/shutdown', headers: APP })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    await new Promise<void>((r) => s.close(() => r()));
    expect(called).toBe(1);
  });
});

describe('빌드 전', () => {
  it('화면 파일이 없으면 503과 안내 문구', async () => {
    const empty = tempConfig({ staticDir: join(tempConfig().docsRoot, 'no-dist') });
    const s = await startServer(empty);
    const p = (s.address() as AddressInfo).port;
    const res = await raw(p, { path: '/' });
    await new Promise<void>((r) => s.close(() => r()));
    expect(res.status).toBe(503);
    expect(JSON.parse(res.body.toString()).message).toContain('npm run build');
  });
});
