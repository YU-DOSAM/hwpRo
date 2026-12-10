// 회원 출입구 HTTPS 인증서: 작업 폴더\cert 를 읽고, 새로 만들고(make-cert.ps1), 같은 PC 의 bujaRo 인증서를 찾아 복사한다 (계획 docs/plan-https.md)
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { connect, createServer, type TLSSocket } from 'node:tls';

/** cert.json: 파일 이름은 cert 폴더 안 기준. passphrase 는 server.pfx 를 여는 비밀번호(사람이 알 필요 없다) */
interface CertJson { pfx: string; ca: string; passphrase: string; from: 'hwpRo' | 'bujaRo'; createdAt: string }

export interface Tls { pfx: Buffer; passphrase: string; caFile: string | null; from: CertJson['from'] }

/** cert 폴더의 인증서. cert.json 이 없으면 null(HTTPS 를 켜지 않는다). 있는데 못 읽으면 까닭을 밝혀 던진다 */
export function loadTls(dir: string): Tls | null {
  const meta = join(dir, 'cert.json');
  if (!existsSync(meta)) return null;
  try {
    const c = JSON.parse(readFileSync(meta, 'utf8').replace(/^\uFEFF/, '')) as CertJson;
    const caFile = join(dir, c.ca);
    return { pfx: readFileSync(join(dir, c.pfx)), passphrase: c.passphrase, caFile: existsSync(caFile) ? caFile : null, from: c.from };
  } catch (e) {
    throw new Error(`HTTPS 인증서(${dir})를 읽지 못했습니다: ${(e as Error).message}. 시작 메뉴 › hwpRo › HTTPS 인증서로 다시 만들거나, cert 폴더 이름을 바꿔 http 로 켜세요.`);
  }
}

/**
 * 인증서에 든 이름·IP. pfx 를 이 PC 안에서만 잠깐 띄워(127.0.0.1, 임의 포트) 제 인증서를 받아 읽는다(bujaRo certNames 방식). 못 읽으면 null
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

/** 이전 인증서는 지우지 않고 「이전-<시각>」 폴더로 옮긴다 */
function moveOld(dir: string) {
  const old = ['cert.json', 'server.pfx', 'hwpRo-root.cer', 'bujaRo-root.cer'].filter((f) => existsSync(join(dir, f)));
  if (!old.length) return;
  const to = join(dir, `이전-${stamp()}`);
  mkdirSync(to, { recursive: true });
  for (const f of old) renameSync(join(dir, f), join(to, f));
}

const writeMeta = (dir: string, c: Omit<CertJson, 'createdAt'>) =>
  writeFileSync(join(dir, 'cert.json'), `${JSON.stringify({ ...c, createdAt: new Date().toISOString() }, null, 2)}\n`);

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** hwpRo 인증서를 새로 만든다(사내 인증 기관 hwpRo-root.cer + 서버 server.pfx). script 는 make-cert.ps1 */
export async function makeCert(o: { script: string; dir: string; names: string[] }): Promise<void> {
  const bad = checkNames(o.names);
  if (bad) throw new Error(bad);
  mkdirSync(o.dir, { recursive: true });
  const work = join(o.dir, `만드는-중-${stamp()}`);
  const passphrase = randomBytes(18).toString('base64url');
  // -File 로는 이름 목록이 배열로 넘어가지 않아 -Command 로 부른다(이름은 checkNames 로 걸렀다). 비밀번호는 명령 줄에 남지 않게 환경 변수로
  const cmd = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${psq(o.script)} -Names ${o.names.map(psq).join(',')} -Out ${psq(work)}`;
  // PowerShell 7 안에서 띄웠으면 PSModulePath 가 7 의 것이라 Windows PowerShell 이 제 모듈을 못 올린다(bujaRo 에서 겪음). 빼고 넘긴다
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
  try {
    await new Promise<void>((done, fail) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { windowsHide: true, env: { ...env, HWPRO_PFX_PASS: passphrase } });
      let err = '';
      p.stderr.on('data', (b) => (err += b));
      p.stdout.resume();
      p.on('error', () => fail(new Error('PowerShell 을 찾지 못했습니다.')));
      p.on('exit', (code) => (code === 0 && existsSync(join(work, 'server.pfx')) ? done() : fail(new Error(`인증서를 만들지 못했습니다: ${err.trim().slice(0, 400) || `끝 번호 ${code}`}`))));
    });
    moveOld(o.dir);
    renameSync(join(work, 'server.pfx'), join(o.dir, 'server.pfx'));
    renameSync(join(work, 'hwpRo-root.cer'), join(o.dir, 'hwpRo-root.cer'));
    writeMeta(o.dir, { pfx: 'server.pfx', ca: 'hwpRo-root.cer', passphrase, from: 'hwpRo' });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface BujaroCert { pfx: string; ca: string; passphrase: string }

const BUJARO_APPID = '{8F3C2A51-6B7E-4E0C-9C55-3A1F0B2D7E61}_is1';

/** 이 PC 의 bujaRo 설치 폴더(등록 정보, 없으면 C:\bujaRo). HWPRO_BUJARO_DIR 이 있으면 그것(시험용) */
function bujaroDir(): string | null {
  if (process.env.HWPRO_BUJARO_DIR) return process.env.HWPRO_BUJARO_DIR;
  if (process.platform !== 'win32') return null;
  for (const view of ['/reg:64', '/reg:32']) {
    try {
      const out = execFileSync('reg.exe', ['query', `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${BUJARO_APPID}`, '/v', 'InstallLocation', view], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = /InstallLocation\s+REG_SZ\s+(.+)/.exec(out);
      if (m) return m[1].trim().replace(/\\$/, '');
    } catch {
      // 이 보기에는 없다
    }
  }
  return existsSync('C:\\bujaRo') ? 'C:\\bujaRo' : null;
}

/** 같은 PC 의 bujaRo HTTPS 인증서(설정 server\config.json 의 https.pfx·passphrase, 곁의 bujaRo-root.cer). 없거나 못 읽으면 null */
export function findBujaroCert(): BujaroCert | null {
  const dir = bujaroDir();
  if (!dir) return null;
  try {
    const c = JSON.parse(readFileSync(join(dir, 'server', 'config.json'), 'utf8').replace(/^\uFEFF/, '')) as { https?: { pfx?: string; passphrase?: string } };
    const pfx = c.https?.pfx;
    if (!pfx || pfx.startsWith('<') || !existsSync(pfx)) return null;
    const ca = join(dirname(pfx), 'bujaRo-root.cer');
    return existsSync(ca) ? { pfx, ca, passphrase: c.https?.passphrase ?? '' } : null;
  } catch {
    return null;
  }
}

/** bujaRo 인증서를 cert 폴더로 복사한다(참조하지 않는다: bujaRo 를 지워도 hwpRo 가 멈추지 않게) */
export function useBujaroCert(dir: string, src: BujaroCert): void {
  mkdirSync(dir, { recursive: true });
  moveOld(dir);
  copyFileSync(src.pfx, join(dir, 'server.pfx'));
  copyFileSync(src.ca, join(dir, 'bujaRo-root.cer'));
  writeMeta(dir, { pfx: 'server.pfx', ca: 'bujaRo-root.cer', passphrase: src.passphrase, from: 'bujaRo' });
}
