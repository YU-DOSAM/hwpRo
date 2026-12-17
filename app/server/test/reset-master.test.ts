// 마스터 비밀번호 재설정 명령을 실제 프로세스로 실행해 본다: 회원 유지, 입력 실수 다시 받기, 켜져 있는 서버 끄기
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Auth } from '../src/auth.ts';
import type { Config } from '../src/config.ts';
import { startServer } from '../src/main.ts';
import { tempConfig } from './helpers.ts';

const SCRIPT = fileURLToPath(new URL('../src/reset-master.ts', import.meta.url));

function run(config: Config, port: number, input: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: { ...process.env, HWPRO_WORK_DIR: dirname(config.docsRoot), PORT: String(port) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out }));
    child.stdin.end(input);
  });
}

// 아무것도 듣지 않는 포트 (서버가 꺼져 있는 경우)
async function freePort() {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

async function withMasterAndMember(config: Config) {
  const auth = new Auth(config);
  await auth.init();
  await auth.setupMaster('old-master-pass');
  await auth.create('Master', { id: 'kim', name: '김철수', role: 'editor' });
}

async function loginWith(config: Config, id: string, password: string) {
  const auth = new Auth(config);
  await auth.init();
  return auth.login(id, password).then((r) => r.user.id, (e) => e.code as string);
}

describe('reset-master 명령', () => {
  it('마스터가 없으면 처음 설정을 안내하고 끝낸다', async () => {
    const { code, out } = await run(tempConfig(), await freePort(), '');
    expect(code).toBe(1);
    expect(out).toContain('마스터가 아직 없습니다');
  });

  it('두 비밀번호가 다르거나 짧으면 다시 받고, 바꾼 뒤에도 회원은 그대로다', async () => {
    const config = tempConfig();
    await withMasterAndMember(config);
    const { code, out } = await run(config, await freePort(), 'new-pass-123\nnew-pass-124\nshort\nshort\nnew-pass-123\nnew-pass-123\n');
    expect(out).toContain('두 비밀번호가 서로 다릅니다');
    expect(out).toContain('8자 이상');
    expect(out).toContain('마스터 비밀번호를 바꿨습니다');
    expect(out).not.toContain('new-pass-123');
    expect(code).toBe(0);
    expect(await loginWith(config, 'Master', 'old-master-pass')).toBe('INVALID_LOGIN');
    expect(await loginWith(config, 'Master', 'new-pass-123')).toBe('Master');
    const auth = new Auth(config);
    await auth.init();
    expect(auth.list().map((u) => u.id)).toContain('kim');
  });

  it('세 번 모두 틀리면 바꾸지 않고 끝낸다', async () => {
    const config = tempConfig();
    await withMasterAndMember(config);
    const { code, out } = await run(config, await freePort(), 'aaaaaaaa\nbbbbbbbb\n'.repeat(3));
    expect(code).toBe(1);
    expect(out).toContain('비밀번호는 바뀌지 않았습니다');
    expect(await loginWith(config, 'Master', 'old-master-pass')).toBe('Master');
  });

  it('서버가 켜져 있으면 먼저 끈 뒤 바꾼다 (켜진 서버가 옛 회원 목록으로 덮어쓰지 않게)', async () => {
    const config = tempConfig();
    await withMasterAndMember(config);
    let server: Server | undefined;
    let stopped = false;
    server = await startServer(config, undefined, () => {
      stopped = true;
      server!.close();
      server!.closeAllConnections();
    });
    const { port } = server.address() as AddressInfo;
    const { code, out } = await run(config, port, 'new-pass-123\nnew-pass-123\n');
    expect(out).toContain('켜져 있는 hwpRo 서버를 끕니다');
    expect(code).toBe(0);
    expect(stopped).toBe(true);
    expect(await loginWith(config, 'Master', 'new-pass-123')).toBe('Master');
  });
});
