// 마스터 화면 '설정': 문서 폴더 점검·저장·다시 켜기, 고른 폴더가 없을 때, 백업 도구가 고른 폴더를 따르는지
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, type Config } from '../src/config.ts';
import { startServer } from '../src/main.ts';
import { checkDocsDir } from '../src/settings.ts';
import { raw, tempConfig } from './helpers.ts';
// @ts-expect-error 백업 도구는 .mjs(형식 정보 없음)
import { docsDirOf } from '../../scripts/workdir.mjs';

const HEADER = { 'x-hwpro': '1' };
const body = (res: { body: Buffer }) => JSON.parse(res.body.toString());
const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0];
const post = (port: number, path: string, data: unknown, headers: Record<string, string>) =>
  raw(port, { method: 'POST', path, headers: { ...headers, 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(data)) });

describe('문서 폴더 점검', () => {
  const config = tempConfig();
  const outside = mkdtempSync(join(tmpdir(), 'hwpro-docs-'));
  const reason = (p: string) => checkDocsDir(config, p).then(() => 'ok', (e: Error) => e.message);

  it('작업 폴더 밖의 쓸 수 있는 폴더와 기본 문서 폴더는 된다', async () => {
    expect(await reason(outside)).toBe('ok');
    expect(await reason(`"${outside}"`)).toBe('ok'); // 탐색기 '경로로 복사'의 따옴표
    expect(await reason(config.defaultDocsRoot)).toBe('ok');
  });

  it('빈 값·상대 경로·없는 폴더·드라이브 맨 위·작업 폴더를 품은 폴더·작업 폴더 안 다른 폴더는 막는다', async () => {
    expect(await reason('  ')).toMatch('적으세요');
    expect(await reason('docs')).toMatch('전체 경로');
    expect(await reason(join(outside, '없는 폴더'))).toMatch('없습니다');
    expect(await reason(parse(outside).root)).toMatch('드라이브 맨 위');
    expect(await reason(tmpdir())).toMatch('품은');
    mkdirSync(join(config.workDir, 'backups'), { recursive: true });
    expect(await reason(join(config.workDir, 'backups'))).toMatch('작업 폴더 안');
  });

  it('작업 폴더 config.json 의 docsDir 을 문서 폴더로 쓴다(없거나 깨지면 기본 폴더)', () => {
    const work = mkdtempSync(join(tmpdir(), 'hwpro-work-'));
    expect(loadConfig({ HWPRO_WORK_DIR: work }).docsRoot).toBe(join(work, 'hwpRo-docs'));
    writeFileSync(join(work, 'config.json'), '{ 깨진');
    expect(loadConfig({ HWPRO_WORK_DIR: work })).toMatchObject({ docsRoot: join(work, 'hwpRo-docs'), docsCustom: false });
    writeFileSync(join(work, 'config.json'), JSON.stringify({ docsDir: outside }));
    expect(loadConfig({ HWPRO_WORK_DIR: work })).toMatchObject({ docsRoot: outside, docsCustom: true, workDir: work });
    // 백업 도구도 같은 폴더를 담는다
    expect(docsDirOf(work)).toBe(outside);
  });
});

describe('설정 API', () => {
  let config: Config;
  let server: Awaited<ReturnType<typeof startServer>>;
  let port = 0;
  let restarts = 0;
  let MASTER: Record<string, string>;
  let MEMBER: Record<string, string>;
  const outside = mkdtempSync(join(tmpdir(), 'hwpro-docs-'));

  beforeAll(async () => {
    config = tempConfig();
    server = await startServer(config, undefined, undefined, undefined, undefined, () => { restarts++; });
    port = (server.address() as AddressInfo).port;
    MASTER = { ...HEADER, cookie: cookieOf(await post(port, '/api/auth/setup', { password: 'master-pass-1' }, HEADER)) };
    const made = body(await post(port, '/api/users', { id: 'kim', name: '김', role: 'editor' }, MASTER));
    const login = await post(port, '/api/auth/login', { id: 'kim', password: made.tempPassword }, HEADER);
    MEMBER = { ...HEADER, cookie: cookieOf(login) };
    await post(port, '/api/auth/password', { current: made.tempPassword, next: 'kim-pass-123' }, MEMBER);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('마스터만 본다: 지금 문서 폴더·기본 폴더·작업 폴더·문서를 연 사람', async () => {
    expect((await raw(port, { path: '/api/settings', headers: HEADER })).status).toBe(401);
    expect(body(await raw(port, { path: '/api/settings', headers: MEMBER })).error).toBe('MASTER_ONLY');
    expect(body(await raw(port, { path: '/api/settings', headers: MASTER }))).toMatchObject({
      docsDir: config.docsRoot, defaultDocsDir: config.defaultDocsRoot, workDir: config.workDir, docsCustom: false, docsReady: true, openers: [], cert: null,
    });
  });

  it('부팅 작업(시스템 계정)으로 돌면 폴더 고르기 창을 쓰지 않는다(H33)', async () => {
    process.env.HWPRO_SERVICE = '1';
    try {
      expect(body(await raw(port, { path: '/api/settings', headers: MASTER })).canPick).toBe(false);
      if (process.platform === 'win32') {
        const res = await post(port, '/api/settings/pick-folder', {}, MASTER);
        expect(body(res).error).toBe('NO_DESKTOP');
      }
    } finally {
      delete process.env.HWPRO_SERVICE;
    }
    expect(body(await raw(port, { path: '/api/settings', headers: MASTER })).canPick).toBe(process.platform === 'win32');
  });

  it('문서 폴더를 바꾸면 config.json 에 적고 공유 폴더를 만들고, 상태 파일을 비우고, 기록을 남기고, 다시 켠다', async () => {
    writeFileSync(config.stateFile, '{}');
    const bad = await post(port, '/api/settings/docs-dir', { path: 'relative' }, MASTER);
    expect(bad.status).toBe(400);
    expect(restarts).toBe(0);
    const res = await post(port, '/api/settings/docs-dir', { path: outside }, MASTER);
    expect(body(res)).toMatchObject({ docsDir: outside, restarting: true });
    expect(JSON.parse(readFileSync(config.configFile, 'utf8'))).toEqual({ docsDir: outside });
    expect(existsSync(join(outside, '공유'))).toBe(true);
    expect(existsSync(config.stateFile)).toBe(false);
    expect(existsSync(`${config.stateFile}.old`)).toBe(true);
    expect(readFileSync(config.auditFile, 'utf8')).toContain('settings-docs-dir');
    await new Promise((r) => setTimeout(r, 500));
    expect(restarts).toBe(1);
    // 기본 폴더로 되돌리면 docsDir 을 지운다
    expect(body(await post(port, '/api/settings/docs-dir', { reset: true }, MASTER))).toMatchObject({ docsDir: config.defaultDocsRoot });
    expect(JSON.parse(readFileSync(config.configFile, 'utf8'))).toEqual({});
  });

  it('회원 출입구가 꺼져 있으면 인증서를 만들지 않는다', async () => {
    expect(body(await post(port, '/api/settings/cert', { extra: ['example.com'] }, MASTER)).error).toBe('LAN_OFF');
  });
});

describe('고른 문서 폴더가 아직 없을 때 (늦게 붙는 드라이브)', () => {
  it('기본 폴더로 바꾸지 않고 문서 API 를 멈췄다가, 폴더가 생기면 그때부터 쓴다', async () => {
    const base = tempConfig();
    const later = join(mkdtempSync(join(tmpdir(), 'hwpro-late-')), '드라이브');
    const config: Config = { ...base, docsRoot: later, docsCustom: true };
    const server = await startServer(config);
    try {
      const port = (server.address() as AddressInfo).port;
      const MASTER = { ...HEADER, cookie: cookieOf(await post(port, '/api/auth/setup', { password: 'master-pass-1' }, HEADER)) };
      const missing = await raw(port, { path: '/api/files', headers: MASTER });
      expect(missing.status).toBe(503);
      expect(body(missing).error).toBe('DOCS_MISSING');
      expect(existsSync(later)).toBe(false); // 없는 자리에 만들지 않는다
      expect(body(await raw(port, { path: '/api/settings', headers: MASTER }))).toMatchObject({ docsReady: false });
      mkdirSync(later);
      await new Promise((r) => setTimeout(r, 3600));
      expect((await raw(port, { path: '/api/files', headers: MASTER })).status).toBe(200);
      expect(existsSync(join(later, '공유'))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(later, { recursive: true, force: true });
    }
  }, 15_000);
});
