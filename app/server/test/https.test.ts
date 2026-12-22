// 회원 출입구 HTTPS: 인증서 읽기·만들기, 같은 포트 평문 → https·/ca, 인증서 이름 허용, Secure 쿠키, IP별 로그인 제한 (docs/plan-https.md)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { certNames, certSpanDays, hasRootKey, loadTls, makeCert } from '../src/cert.ts';
import { windowsCmd } from '../src/https-gate.ts';
import { startServer } from '../src/main.ts';
import type { Config } from '../src/config.ts';
import { raw, tempConfig, type RawResponse } from './helpers.ts';

const HAS_OPENSSL = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const PASS = 'test-pass';
const NAMES = ['localhost', '127.0.0.1', 'hwpro.example.test', '203.0.113.5'];

/** 시험용 자체 서명 인증서(server.pfx + 그 인증서를 인증 기관 파일로) */
function makeTestPfx(dir: string): { pfx: string; cer: string } {
  mkdirSync(dir, { recursive: true });
  const san = NAMES.map((n) => (/^\d/.test(n) ? `IP:${n}` : `DNS:${n}`)).join(',');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', `subjectAltName=${san}`], { stdio: 'ignore' });
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', join(dir, 'k.pem'), '-in', join(dir, 'c.pem'), '-out', join(dir, 'server.pfx'), '-passout', `pass:${PASS}`], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-in', join(dir, 'c.pem'), '-outform', 'der', '-out', join(dir, 'root.cer')], { stdio: 'ignore' });
  return { pfx: join(dir, 'server.pfx'), cer: join(dir, 'root.cer') };
}

/** Host·Origin 을 직접 정하는 https 요청(사설 인증서라 검증은 끈다) */
function sraw(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, rejectUnauthorized: false, headers: { host: `127.0.0.1:${port}`, ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}

describe('인증서 파일', () => {
  it('cert.json 이 없으면 null(http), 있는데 pfx 가 없으면 까닭을 밝혀 던진다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hwpro-cert-'));
    expect(loadTls(dir)).toBeNull();
    writeFileSync(join(dir, 'cert.json'), JSON.stringify({ pfx: 'server.pfx', ca: 'x.cer', passphrase: 'p' }));
    expect(() => loadTls(dir)).toThrow(/HTTPS 인증서.*읽지 못했습니다.*cert 폴더 이름을 바꿔/);
  });

  it.skipIf(process.platform !== 'win32')('make-cert.ps1 로 인증서를 만들면 적은 이름이 모두 들어가고(800일, 아이폰 825일 안), 다시 만들면 기관은 그대로·이전 것은 「이전-…」 폴더로 옮긴다', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'hwpro-mk-')), 'cert');
    const script = fileURLToPath(new URL('../../install/make-cert.ps1', import.meta.url));
    expect((await makeCert({ script, dir, names: ['localhost', '127.0.0.1', '203.0.113.9'] })).rootKept).toBe(false);
    const tls = loadTls(dir)!;
    expect(existsSync(join(dir, 'hwpRo-root.cer'))).toBe(true);
    expect(hasRootKey(dir)).toBe(true);
    const span = (await certSpanDays(tls.pfx, tls.passphrase))!;
    expect(span).toBeGreaterThanOrEqual(799);
    expect(span).toBeLessThanOrEqual(825);
    const root = readFileSync(join(dir, 'hwpRo-root.cer'));
    expect((await certNames(tls.pfx, tls.passphrase))?.sort()).toEqual(['127.0.0.1', '203.0.113.9', 'localhost']);
    expect(readdirSync(dir).some((f) => f.startsWith('만드는-중'))).toBe(false);
    await expect(makeCert({ script, dir, names: ['bad name'] })).rejects.toThrow(/쓸 수 없습니다/);
    const first = readFileSync(join(dir, 'server.pfx'));
    // 기관 열쇠가 있으면 같은 기관으로 서버 인증서만 — 회원 기기는 다시 넣지 않아도 된다
    expect((await makeCert({ script, dir, names: ['localhost'] })).rootKept).toBe(true);
    const old = readdirSync(dir).filter((f) => f.startsWith('이전-'));
    expect(old).toHaveLength(1);
    expect(readFileSync(join(dir, old[0], 'server.pfx')).equals(first)).toBe(true);
    expect(readFileSync(join(dir, 'hwpRo-root.cer')).equals(root)).toBe(true);
    expect(hasRootKey(dir)).toBe(true);
    expect(await certNames(loadTls(dir)!.pfx, loadTls(dir)!.passphrase)).toEqual(['localhost']);
    // 기관 열쇠가 없으면(1.0.24 까지 만든 인증서) 새 기관 — 그때 옛 기관 열쇠는 이전 폴더로
    rmSync(join(dir, 'hwpRo-root.key'));
    expect((await makeCert({ script, dir, names: ['localhost'] })).rootKept).toBe(false);
    expect(readFileSync(join(dir, 'hwpRo-root.cer')).equals(root)).toBe(false);
    expect(hasRootKey(dir)).toBe(true);
  }, 60_000);
});

describe.skipIf(!HAS_OPENSSL)('HTTPS 회원 출입구', () => {
  let config: Config;
  let server: Awaited<ReturnType<typeof startServer>>;
  let local = 0;
  let lan = 0;
  const H = { 'x-hwpro': '1', 'content-type': 'application/json' };
  const login = (id: string, password: string, headers: Record<string, string> = {}) =>
    sraw(lan, { method: 'POST', path: '/api/auth/login', headers: { ...H, ...headers }, body: JSON.stringify({ id, password }) });

  beforeAll(async () => {
    config = tempConfig({ lanPort: 0 });
    const t = makeTestPfx(join(config.certDir, 'src'));
    writeFileSync(join(config.certDir, 'cert.json'), JSON.stringify({ pfx: 'src/server.pfx', ca: 'src/root.cer', passphrase: PASS }));
    expect(existsSync(t.pfx)).toBe(true);
    server = await startServer(config);
    local = (server.address() as AddressInfo).port;
    lan = (server.lan!.address() as AddressInfo).port;
    // 마스터와 회원 하나
    const setup = await raw(local, { method: 'POST', path: '/api/auth/setup', headers: H, body: new TextEncoder().encode(JSON.stringify({ password: 'master-pass-1' })) });
    const cookie = String((setup.headers['set-cookie'] as string[])[0]).split(';')[0];
    const add = await raw(local, { method: 'POST', path: '/api/users', headers: { ...H, cookie }, body: new TextEncoder().encode(JSON.stringify({ id: 'kim', name: '김', role: 'editor' })) });
    expect(add.status).toBe(201);
    const temp = JSON.parse(add.body.toString()).tempPassword as string;
    const first = await login('kim', temp);
    expect(first.status).toBe(200);
    const kc = String((first.headers['set-cookie'] as string[])[0]).split(';')[0];
    const ch = await sraw(lan, { method: 'POST', path: '/api/auth/password', headers: { ...H, cookie: kc }, body: JSON.stringify({ current: temp, next: 'kim-pass-12' }) });
    expect(ch.status).toBe(200);
    // 회원 안내문: http 주소 하나(첫 쪽이 인증서를 확인해 https 로 넘긴다)
    const info = JSON.parse((await raw(local, { path: '/api/server-info', headers: { ...H, cookie } })).body.toString());
    expect(info.lanUrls.every((u: string) => u.startsWith('http://'))).toBe(true);
    expect(info.certGuide).toBe(true);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('https 로 받고, 로그인 쿠키에 Secure 가 붙는다(마스터 출입구 http 는 그대로)', async () => {
    const res = await login('kim', 'kim-pass-12');
    expect(res.status).toBe(200);
    expect(String((res.headers['set-cookie'] as string[])[0])).toMatch(/; Secure$/);
    const m = await raw(local, { method: 'POST', path: '/api/auth/login', headers: H, body: new TextEncoder().encode(JSON.stringify({ id: 'Master', password: 'master-pass-1' })) });
    expect(String((m.headers['set-cookie'] as string[])[0])).not.toMatch(/Secure/);
  });

  it('인증서에 든 바깥 이름으로 온 요청은 받고, 다른 이름은 BAD_HOST', async () => {
    const ok = await sraw(lan, { path: '/api/auth/status', headers: { 'x-hwpro': '1', host: `hwpro.example.test:${lan}` } });
    expect(ok.status).toBe(200);
    const ip = await sraw(lan, { path: '/api/auth/status', headers: { 'x-hwpro': '1', host: `203.0.113.5:${lan}` } });
    expect(ip.status).toBe(200);
    const bad = await sraw(lan, { path: '/api/auth/status', headers: { 'x-hwpro': '1', host: `evil.test:${lan}` } });
    expect(bad.status).toBe(403);
    expect(JSON.parse(bad.body.toString()).error).toBe('BAD_HOST');
  });

  it('Origin 은 https 로 비교한다', async () => {
    expect((await sraw(lan, { path: '/api/auth/status', headers: { 'x-hwpro': '1', origin: `https://127.0.0.1:${lan}` } })).status).toBe(200);
    const http = await sraw(lan, { path: '/api/auth/status', headers: { 'x-hwpro': '1', origin: `http://127.0.0.1:${lan}` } });
    expect(JSON.parse(http.body.toString()).error).toBe('BAD_ORIGIN');
  });

  it('같은 포트로 온 평문 http: 쪽을 열면 인증서 확인 첫 쪽, API·파일은 https 로 돌려보내고, /ca 는 안내와 인증 기관 파일을 내준다', async () => {
    const first = await raw(lan, { path: '/open?path=a.hwp', headers: { accept: 'text/html,application/xhtml+xml' } });
    expect(first.status).toBe(200);
    expect(first.body.toString()).toContain('"https://127.0.0.1:' + lan + '/open?path=a.hwp"');
    expect(first.body.toString()).toContain("MODE = \"auto\"");
    const r = await raw(lan, { path: '/open?path=a.hwp' });
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe(`https://127.0.0.1:${lan}/open?path=a.hwp`);
    const page = await raw(lan, { path: '/ca' });
    expect(page.status).toBe(200);
    expect(page.body.toString()).toContain('사내 인증서');
    expect(page.body.toString()).toContain("MODE = \"ca\"");
    expect((await raw(lan, { path: '/api/auth/status', headers: { accept: 'text/html' } })).status).toBe(301);
    const cer = await raw(lan, { path: '/ca.cer' });
    expect(cer.headers['content-type']).toBe('application/x-x509-ca-cert');
    expect(cer.body.equals(readFileSync(join(config.certDir, 'src', 'root.cer')))).toBe(true);
    // server.pfx 는 평문으로도 https 로도 내주지 않는다
    expect((await raw(lan, { path: '/src/server.pfx' })).status).toBe(301);
    expect((await sraw(lan, { path: '/src/server.pfx' })).body.includes(readFileSync(join(config.certDir, 'src', 'server.pfx')))).toBe(false);
  });

  it('Windows 「인증서 넣기」 파일: 인증 기관을 그대로 담는다', async () => {
    const res = await raw(lan, { path: '/ca/windows.cmd' });
    expect(res.status).toBe(200);
    expect(String(res.headers['content-disposition'])).toBe('attachment; filename="hwpRo-root.cmd"');
    const cmd = res.body.toString();
    const der = readFileSync(join(config.certDir, 'src', 'root.cer'));
    const b64 = [...cmd.matchAll(/^>> "%F%" echo ([A-Za-z0-9+/=]+)\r$/gm)].map((m) => m[1]).join('');
    expect(Buffer.from(b64, 'base64').equals(der)).toBe(true);
  });

  it('한 IP 가 10번 틀리면 그 IP 를 막는다(맞는 비밀번호도). 계정 잠금은 늘지 않고, 마스터 출입구는 그대로', async () => {
    for (let i = 0; i < 10; i++) expect((await login(`nobody${i}`, 'wrong')).status).toBe(401);
    const blocked = await login('kim', 'kim-pass-12');
    expect(blocked.status).toBe(429);
    expect(JSON.parse(blocked.body.toString()).error).toBe('IP_LOCKED');
    const m = await raw(local, { method: 'POST', path: '/api/auth/login', headers: H, body: new TextEncoder().encode(JSON.stringify({ id: 'Master', password: 'master-pass-1' })) });
    expect(m.status).toBe(200);
  });
});

// 진짜로 설치하지 않는다: 넣는 줄을 복사로 바꿔 성공을, 없는 파일을 넣게 해 실패(certutil 의 실패 코드는 음수다)를 본다
describe.runIf(process.platform === 'win32')('PC 인증서 넣기 파일(hwpRo-root.cmd)', () => {
  it('넣었을 때만 넣었다고 하고, 실패하면 넣지 못했다고 한다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hwpro-cmd-'));
    try {
      const der = Buffer.from(Array.from({ length: 200 }, (_, i) => i));
      const text = windowsCmd(der);
      const add = 'certutil -user -addstore Root "%F%"';
      expect(text).toContain(`${add} >nul`);
      const run = (to: string) => {
        const file = join(dir, 'hwpRo-root.cmd');
        writeFileSync(file, text.replace(add, () => to).replace('\r\npause\r\n', '\r\n'));
        return spawnSync('cmd.exe', ['/d', '/c', file], { encoding: 'utf8', timeout: 30_000 }).stdout;
      };
      const out = join(dir, 'made.cer');
      expect(run(`copy /y "%F%" "${out}"`)).toContain('넣었습니다. 브라우저를');
      expect(Buffer.from(readFileSync(out, 'latin1').replace(/-----[^-]+-----|\s/g, ''), 'base64').equals(der)).toBe(true);
      const failed = run('certutil -user -addstore Root "%F%.none"');
      expect(failed).toContain('넣지 못했습니다');
      expect(failed).not.toContain('넣었습니다. 브라우저를');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
