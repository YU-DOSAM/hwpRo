// 서버 테스트용 임시 작업 폴더와 설정, 그리고 Host 헤더까지 직접 정할 수 있는 요청 함수
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
// @ts-expect-error 타입 선언 없는 스크립트 모듈
import { DEV_DIR } from '../../scripts/workdir.mjs';
import { loadConfig, type Config } from '../src/config.ts';

export const fixture = (name: string) => new URL(`../../fixtures/samples/${name}`, import.meta.url);

// 실제 기관 문서(공개 저장소에 넣지 않음)는 개발 작업 폴더의 ref\fixtures 에 둔다(HWPRO_PRIVATE_FIXTURES 로 바꿈). 없으면 그 시험은 건너뛴다
export const PRIVATE_FIXTURES = process.env.HWPRO_PRIVATE_FIXTURES || join(DEV_DIR, 'ref', 'fixtures');
/** 'samples/…' 는 저장소, 'private/…' 는 개발 작업 폴더의 ref\fixtures */
export const fixtureUrl = (rel: string) =>
  rel.startsWith('private/') ? pathToFileURL(join(PRIVATE_FIXTURES, rel.slice('private/'.length))) : new URL(`../../fixtures/${rel}`, import.meta.url);

export function tempConfig(overrides: Partial<Config> = {}): Config {
  const work = mkdtempSync(join(tmpdir(), 'hwpro-test-'));
  const docsRoot = join(work, 'hwpRo-docs');
  mkdirSync(join(docsRoot, '하위 폴더'), { recursive: true });
  cpSync(fixture('footnote-01.hwp'), join(docsRoot, 'footnote-01.hwp'));
  cpSync(fixture('SO-SUEOP.hwpx'), join(docsRoot, '하위 폴더', '긴 문서 이름 SO-SUEOP.hwpx'));
  writeFileSync(join(docsRoot, 'memo.txt'), 'not a document');
  writeFileSync(join(docsRoot, '.hidden.hwp'), 'hidden');

  const staticDir = join(work, 'dist');
  mkdirSync(join(staticDir, 'web'), { recursive: true });
  mkdirSync(join(staticDir, 'studio', 'assets'), { recursive: true });
  writeFileSync(join(staticDir, 'web', 'index.html'), '<!doctype html><title>shell</title>');
  writeFileSync(join(staticDir, 'studio', 'index.html'), '<!doctype html><title>studio</title>');
  writeFileSync(join(staticDir, 'studio', 'assets', 'engine.wasm'), new Uint8Array([0, 97, 115, 109]));

  return {
    workDir: work,
    configFile: join(work, 'config.json'),
    defaultDocsRoot: docsRoot,
    docsCustom: false,
    certScript: loadConfig().certScript,
    port: 0,
    lanPort: null,
    docsRoot,
    backupDir: join(work, 'backups'),
    trashDir: join(work, 'trash'),
    stateFile: join(work, 'state.json'),
    ownersFile: join(work, 'owners.json'),
    usersFile: join(work, 'users.json'),
    sessionsFile: join(work, 'sessions.json'),
    auditFile: join(work, 'audit.log'),
    certDir: join(work, 'cert'),
    sharedDir: '공유',
    staticDir,
    maxUploadBytes: 64 * 1024 * 1024,
    keepBackups: 20,
    live: {},
    ...overrides,
  };
}

export interface RawResponse { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }

// fetch는 Host 헤더를 바꿀 수 없어서 node:http로 직접 보낸다
export function raw(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: Uint8Array }): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, headers: { host: `127.0.0.1:${port}`, ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}
