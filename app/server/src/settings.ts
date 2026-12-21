// 마스터 화면 '설정'의 서버 쪽: 문서 폴더 점검·저장, 마스터 PC 의 폴더 고르기 창, HTTPS 인증서 정보
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { connect, createServer, type TLSSocket } from 'node:tls';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';
import { certNames as _certNames, certSpanDays, hasRootKey, loadTls } from './cert.ts';
import type { Config } from './config.ts';
import { HttpError } from './paths.ts';

const bad = (message: string) => new HttpError(400, 'BAD_DOCS_DIR', message);
/** a 가 b 와 같거나 b 안에 있는지 (대소문자 무시, Windows) */
const within = (a: string, b: string) => {
  const r = relative(b.toLowerCase(), a.toLowerCase());
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/**
 * 문서 폴더로 쓸 수 있는지 보고 실제 경로를 돌려준다. 틀리면 까닭을 담아 던진다.
 * 드라이브 맨 위(디스크 전체가 목록에 나온다)와 작업 폴더 안(회원 정보·백업 곁)은 막는다. 기본 문서 폴더는 된다
 */
export async function checkDocsDir(config: Config, input: string): Promise<string> {
  const path = input.trim().replace(/^"(.*)"$/, '$1');
  if (!path) throw bad('폴더 경로를 적으세요.');
  if (!isAbsolute(path)) throw bad('C:\\… 처럼 드라이브부터 적은 전체 경로를 적으세요.');
  let real: string;
  try {
    real = await realpath(path);
    if (!(await stat(real)).isDirectory()) throw new Error('not dir');
  } catch {
    throw bad(`「${path}」 폴더가 없습니다. 탐색기에서 먼저 만들거나 드라이브가 연결됐는지 확인하세요.`);
  }
  const p = parse(resolve(real));
  if (resolve(real) === p.root) throw bad('드라이브 맨 위는 고를 수 없습니다. 그 안의 폴더를 고르세요.');
  const work = resolve(config.workDir);
  if (within(work, real)) throw bad('작업 폴더를 품은 폴더는 고를 수 없습니다(회원 정보·백업이 문서와 섞입니다).');
  if (within(real, work) && resolve(real).toLowerCase() !== resolve(config.defaultDocsRoot).toLowerCase()) {
    throw bad('작업 폴더 안의 다른 폴더는 고를 수 없습니다. 기본 문서 폴더를 쓰거나 작업 폴더 밖의 폴더를 고르세요.');
  }
  const probe = join(real, `.hwpro-check-${process.pid}`);
  try {
    await writeFile(probe, '');
    await rm(probe, { force: true });
  } catch {
    throw bad(`「${real}」 폴더에 쓸 수 없습니다. 권한이나 읽기 전용 여부를 확인하세요.`);
  }
  return real;
}

/**
 * 문서 폴더를 작업 폴더 config.json 에 적는다(null 이면 기본 폴더로). 공유 폴더를 만들고,
 * 옛 폴더 기준의 상태 파일(state.json, 잘린 파일 감지용)과 올린 사람 기록(owners.json)은 .old 로 옮겨 비운다
 */
export async function saveDocsDir(config: Config, docsDir: string | null): Promise<void> {
  const target = docsDir ?? config.defaultDocsRoot;
  await mkdir(join(target, config.sharedDir), { recursive: true });
  let current: Record<string, unknown> = {};
  try {
    current = JSON.parse((await readFile(config.configFile, 'utf8')).replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch {
    // 아직 없다
  }
  const next = { ...current };
  if (docsDir === null || resolve(docsDir).toLowerCase() === resolve(config.defaultDocsRoot).toLowerCase()) delete next.docsDir;
  else next.docsDir = docsDir;
  const tmp = `${config.configFile}.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`);
  await rename(tmp, config.configFile);
  if (resolve(target).toLowerCase() !== resolve(config.docsRoot).toLowerCase()) {
    await rename(config.stateFile, `${config.stateFile}.old`).catch(() => {});
    await rename(config.ownersFile, `${config.ownersFile}.old`).catch(() => {});
  }
}

/** 고른 문서 폴더가 지금 있는지 (늦게 붙는 드라이브는 켤 때 아직 없을 수 있다) */
export const docsDirReady = (config: Config) => access(config.docsRoot, constants.W_OK).then(() => true, () => false);

/**
 * 마스터 PC 화면에 Windows 폴더 고르기 창을 띄운다(마스터 출입구에서만 부른다). 고른 경로, 그만두면 null.
 * 경로는 환경 변수로 넘겨 따옴표 문제를 피하고, 한글 경로가 깨지지 않게 UTF-8 로 받는다
 */
export function pickFolder(initial: string): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.reject(new HttpError(501, 'NOT_WINDOWS', '폴더 고르기 창은 Windows 에서만 됩니다. 경로를 직접 적으세요.'));
  // 부팅 작업(시스템 계정)은 화면이 없어 창이 보이지 않은 채 걸린다(H33)
  if (process.env.HWPRO_SERVICE) return Promise.reject(new HttpError(501, 'NO_DESKTOP', '서버가 부팅 작업으로 돌고 있어 폴더 고르기 창을 띄울 수 없습니다. 탐색기 주소 표시줄의 경로를 복사해 적으세요.'));
  const ps = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = 'hwpRo 문서 폴더를 고르세요'",
    '$d.ShowNewFolderButton = $true',
    'if ($env:HWPRO_PICK_INITIAL) { $d.SelectedPath = $env:HWPRO_PICK_INITIAL }',
    "if ($d.ShowDialog($o) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
  ].join('; ');
  return new Promise((done, fail) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { env: { ...process.env, HWPRO_PICK_INITIAL: initial }, windowsHide: false, encoding: 'utf8', timeout: 10 * 60_000 },
      (err, out) => (err ? fail(new HttpError(500, 'PICK_FAILED', `폴더 고르기 창을 띄우지 못했습니다: ${err.message}`)) : done(out.trim() || null)));
  });
}

/** spanDays: 서버 인증서가 덮는 날 수(아이폰은 825일 넘으면 거부, H36). rootKey: 기관 열쇠가 남아 다시 만들어도 회원 기기가 그대로인지 */
export interface CertInfo { names: string[]; validTo: string | null; spanDays: number | null; rootKey: boolean }

/** 회원 출입구 인증서에 든 이름과 만료일. 인증서가 없으면 null */
export async function certInfo(config: Config): Promise<CertInfo | null> {
  const tls = loadTls(config.certDir);
  if (!tls) return null;
  let srv: ReturnType<typeof createServer> | undefined;
  try {
    srv = createServer({ pfx: tls.pfx, passphrase: tls.passphrase }, (s) => s.end());
    await new Promise<void>((done, fail) => srv!.once('error', fail).listen(0, '127.0.0.1', done));
    const port = (srv.address() as { port: number }).port;
    const validTo = await new Promise<string>((done, fail) => {
      const s: TLSSocket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        done(s.getPeerCertificate().valid_to ?? '');
        s.end();
      });
      s.once('error', fail);
    });
    return { names: (await _certNames(tls.pfx, tls.passphrase)) ?? [], validTo: validTo ? new Date(validTo).toISOString() : null, spanDays: await certSpanDays(tls.pfx, tls.passphrase), rootKey: hasRootKey(config.certDir) };
  } catch {
    return { names: [], validTo: null, spanDays: null, rootKey: hasRootKey(config.certDir) };
  } finally {
    srv?.close();
  }
}
