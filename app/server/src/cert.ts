// 회원 출입구 HTTPS 인증서: 작업 폴더\cert 를 읽고 새로 만든다(make-cert.ps1) (계획 docs/plan-https.md)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, createServer, type TLSSocket } from 'node:tls';

/** cert.json: 파일 이름은 cert 폴더 안 기준. passphrase 는 server.pfx 를 여는 비밀번호(사람이 알 필요 없다) */
interface CertJson { pfx: string; ca: string; passphrase: string; createdAt: string }

export interface Tls { pfx: Buffer; passphrase: string; caFile: string | null }

/** cert 폴더의 인증서. cert.json 이 없으면 null(HTTPS 를 켜지 않는다). 있는데 못 읽으면 까닭을 밝혀 던진다 */
export function loadTls(dir: string): Tls | null {
  const meta = join(dir, 'cert.json');
  if (!existsSync(meta)) return null;
  try {
    const c = JSON.parse(readFileSync(meta, 'utf8').replace(/^\uFEFF/, '')) as CertJson;
    const caFile = join(dir, c.ca);
    return { pfx: readFileSync(join(dir, c.pfx)), passphrase: c.passphrase, caFile: existsSync(caFile) ? caFile : null };
  } catch (e) {
    throw new Error(`HTTPS 인증서(${dir})를 읽지 못했습니다: ${(e as Error).message}. 시작 메뉴 › hwpRo › HTTPS 인증서로 다시 만들거나, cert 폴더 이름을 바꿔 http 로 켜세요.`);
  }
}

/**
 * 인증서에 든 이름·IP. pfx 를 이 PC 안에서만 잠깐 띄워(127.0.0.1, 임의 포트) 제 인증서를 받아 읽는다. 못 읽으면 null
 */
export async function certNames(pfx: Buffer, passphrase: string): Promise<string[] | null> {
  let srv: ReturnType<typeof createServer> | undefined;
  try {
    srv = createServer({ pfx, passphrase }, (s) => s.end());
    await new Promise<void>((done, fail) => srv!.once('error', fail).listen(0, '127.0.0.1', done));
    const port = (srv.address() as { port: number }).port;
    const san = await new Promise<string>((done, fail) => {
      const s: TLSSocket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        done(s.getPeerCertificate().subjectaltname ?? '');
        s.end();
      });
      s.once('error', fail);
    });
    // 「DNS:PC-1, IP Address:1.2.3.4」
    const names = san.split(',').map((x) => x.trim().replace(/^(DNS|IP Address):/, '')).filter(Boolean);
    return names.length ? names : null;
  } catch {
    return null;
  } finally {
    srv?.close();
  }
}

/** 이름·IP 점검. 틀리면 까닭 */
export function checkNames(names: string[]): string | null {
  if (!names.length) return '서버를 부르는 이름이나 IP 를 하나 이상 적으세요.';
  const bad = names.find((n) => !/^[A-Za-z0-9.-]+$/.test(n) || (/^\d{1,3}(\.\d{1,3}){3}$/.test(n) && n.split('.').some((x) => Number(x) > 255)));
  return bad ? `「${bad}」는 이름이나 IP 로 쓸 수 없습니다(영문·숫자·점·- 만).` : null;
}

const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

const ROOT_KEY = ['hwpRo-root.pfx', 'hwpRo-root.key'];

/** 이전 인증서는 지우지 않고 「이전-<시각>」 폴더로 옮긴다. 기관을 그대로 썼으면 기관 열쇠는 그 자리에 둔다(다음에 또 쓴다) */
function moveOld(dir: string, rootKept: boolean) {
  const old = ['cert.json', 'server.pfx', 'hwpRo-root.cer', ...(rootKept ? [] : ROOT_KEY)].filter((f) => existsSync(join(dir, f)));
  if (!old.length) return;
  const to = join(dir, `이전-${stamp()}`);
  mkdirSync(to, { recursive: true });
  for (const f of old) renameSync(join(dir, f), join(to, f));
}

const writeMeta = (dir: string, c: Omit<CertJson, 'createdAt'>) =>
  writeFileSync(join(dir, 'cert.json'), `${JSON.stringify({ ...c, createdAt: new Date().toISOString() }, null, 2)}\n`);

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** 인증서가 덮는 날 수(시작~끝). 아이폰은 825일을 넘으면 믿지 않는다(H36). 못 읽으면 null */
export async function certSpanDays(pfx: Buffer, passphrase: string): Promise<number | null> {
  let srv: ReturnType<typeof createServer> | undefined;
  try {
    srv = createServer({ pfx, passphrase }, (s) => s.end());
    await new Promise<void>((done, fail) => srv!.once('error', fail).listen(0, '127.0.0.1', done));
    const port = (srv.address() as { port: number }).port;
    const c = await new Promise<{ valid_from: string; valid_to: string }>((done, fail) => {
      const s: TLSSocket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        done(s.getPeerCertificate());
        s.end();
      });
      s.once('error', fail);
    });
    return Math.round((Date.parse(c.valid_to) - Date.parse(c.valid_from)) / 86_400_000);
  } catch {
    return null;
  } finally {
    srv?.close();
  }
}

/** 기관 비밀 열쇠가 남아 있나(있으면 다시 만들어도 회원 기기는 그대로) */
export const hasRootKey = (dir: string) => ROOT_KEY.every((f) => existsSync(join(dir, f)));

/**
 * hwpRo 인증서를 새로 만든다(사내 인증 기관 hwpRo-root.cer + 서버 server.pfx 800일). script 는 make-cert.ps1.
 * 기관 열쇠(hwpRo-root.pfx·.key)가 있으면 그 기관으로 서버 인증서만 — rootKept: true(회원 기기는 다시 넣지 않아도 된다)
 */
export async function makeCert(o: { script: string; dir: string; names: string[] }): Promise<{ rootKept: boolean }> {
  const bad = checkNames(o.names);
  if (bad) throw new Error(bad);
  mkdirSync(o.dir, { recursive: true });
  const work = join(o.dir, `만드는-중-${stamp()}`);
  const passphrase = randomBytes(18).toString('base64url');
  // -File 로는 이름 목록이 배열로 넘어가지 않아 -Command 로 부른다(이름은 checkNames 로 걸렀다). 비밀번호는 명령 줄에 남지 않게 환경 변수로
  const cmd = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${psq(o.script)} -Names ${o.names.map(psq).join(',')} -Out ${psq(work)} -RootDir ${psq(o.dir)}`;
  // PowerShell 7 안에서 띄웠으면 PSModulePath 가 7 의 것이라 Windows PowerShell 이 제 모듈을 못 올린다. 빼고 넘긴다
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
  try {
    let out = '';
    await new Promise<void>((done, fail) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { windowsHide: true, env: { ...env, HWPRO_PFX_PASS: passphrase } });
      let err = '';
      p.stderr.on('data', (b) => (err += b));
      p.stdout.on('data', (b) => (out += b));
      p.on('error', () => fail(new Error('PowerShell 을 찾지 못했습니다.')));
      p.on('exit', (code) => (code === 0 && existsSync(join(work, 'server.pfx')) ? done() : fail(new Error(`인증서를 만들지 못했습니다: ${err.trim().slice(0, 400) || `끝 번호 ${code}`}`))));
    });
    const rootKept = /ROOT=KEPT/.test(out);
    moveOld(o.dir, rootKept);
    renameSync(join(work, 'server.pfx'), join(o.dir, 'server.pfx'));
    renameSync(join(work, 'hwpRo-root.cer'), join(o.dir, 'hwpRo-root.cer'));
    if (!rootKept) for (const f of ROOT_KEY) renameSync(join(work, f), join(o.dir, f));
    writeMeta(o.dir, { pfx: 'server.pfx', ca: 'hwpRo-root.cer', passphrase });
    return { rootKept };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
