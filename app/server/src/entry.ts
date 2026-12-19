// 설치판 hwpRo.exe 의 들머리. 서버(--serve)·부팅 작업용 서버(--service)·창 없이 켜기(--start)·켜고 열기(--open, 기본: 주소창 없는 창)·끄기(--stop)와 관리 명령(--backup·--clean·--reset-master·--cert)을 고른다
// 설정(작업 폴더·포트)은 exe 곁의 settings.json(설치 파일이 쓴다). 환경 변수가 있으면 그것이 먼저다. install/build-package.mjs 가 묶는다
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';

declare const __hwproRoot: string; // 설치 폴더 (묶을 때 머리말이 정한다)

interface Settings { workDir?: string; port?: number; lanPort?: number | null }
const settingsFile = join(__hwproRoot, 'settings.json');
const settings: Settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {};
if (settings.workDir) process.env.HWPRO_WORK_DIR ??= settings.workDir;
if (settings.port) process.env.PORT ??= String(settings.port);
if ('lanPort' in settings) process.env.HWPRO_LAN_PORT ??= settings.lanPort ? String(settings.lanPort) : 'off';
process.env.HWPRO_CERT_SCRIPT ??= join(__hwproRoot, 'tools', 'make-cert.ps1');

const { loadConfig } = await import('./config.ts');
const config = loadConfig();
const base = `http://127.0.0.1:${config.port}`;
const workDir = config.workDir;
const logFile = join(workDir, 'logs', 'server.log');

const up = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 기록은 작업 폴더 logs\server.log, 10MB 넘으면 .old 로 한 벌 남긴다
function openLog(): number {
  mkdirSync(join(workDir, 'logs'), { recursive: true });
  try {
    if (statSync(logFile).size > 10 * 1024 * 1024) renameSync(logFile, `${logFile}.old`);
  } catch {
    // 기록이 아직 없다
  }
  return openSync(logFile, 'a');
}

// 부팅 작업(작업 스케줄러 「hwpRo」, 시스템 계정 — 설치 파일이 등록, H33)이 있으면 그것부터 깨운다. 표준 사용자는 작업을 못 돌리니 잠깐 기다려 보고 안 뜨면 아래처럼 직접 띄운다
async function wakeTask(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  if (spawnSync('schtasks.exe', ['/Query', '/TN', 'hwpRo'], { windowsHide: true, stdio: 'ignore' }).status !== 0) return false;
  spawnSync('schtasks.exe', ['/Run', '/TN', 'hwpRo'], { windowsHide: true, stdio: 'ignore' });
  for (let i = 0; i < 20; i++) {
    if (await up()) return true;
    await sleep(500);
  }
  return false;
}

// 서버를 켠다: 부팅 작업 → 안 되면 창 없이 이 exe 를 --serve 로 따로(이 사용자로, 다음 부팅 때까지)
async function start(): Promise<boolean> {
  if (await up()) return true;
  if (await wakeTask()) return true;
  const out = openLog();
  spawn(process.execPath, [...process.execArgv, ...(process.argv[1]?.endsWith('.mjs') ? [process.argv[1]] : []), '--serve'], {
    detached: true, windowsHide: true, stdio: ['ignore', out, out],
  }).unref();
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (await up()) return true;
  }
  return false;
}

async function stop(): Promise<boolean> {
  if (!(await up())) return true;
  await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'X-HwpRo': '1' } }).catch(() => {});
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (!(await up())) return true;
  }
  return false;
}

// 켜지 못하면 기록을 메모장으로 열어 원인을 보이게 한다(바로가기는 창을 최소화해 띄우므로 글만 찍으면 못 본다)
function showLog() {
  console.error(`hwpRo 를 켜지 못했습니다. 기록: ${logFile}`);
  if (existsSync(logFile)) spawn('notepad.exe', [logFile], { detached: true, stdio: 'ignore' }).unref();
}

const mode = process.argv.slice(1).find((a) => a.startsWith('--')) ?? '--open';
switch (mode) {
  case '--serve': {
    const { runServer } = await import('./main.ts');
    await runServer();
    break;
  }
  case '--service': {
    // 작업 스케줄러가 부팅 때 시스템 계정으로 부른다(H33). 화면이 없으니 글은 기록 파일로, 폴더 고르기 창은 쓰지 않는다(HWPRO_SERVICE)
    process.env.HWPRO_SERVICE = '1';
    const fd = openLog();
    const toLog = ((chunk: string | Uint8Array) => (typeof chunk === 'string' ? writeSync(fd, chunk) : writeSync(fd, chunk), true)) as typeof process.stdout.write;
    process.stdout.write = toLog;
    process.stderr.write = toLog;
    console.log(`--- ${new Date().toISOString()} 부팅 작업으로 켬`);
    const { runServer } = await import('./main.ts');
    await runServer();
    break;
  }
  case '--start':
    if (!(await start())) { showLog(); process.exit(1); }
    break;
  case '--open':
    if (!(await start())) { showLog(); process.exit(1); }
    {
      // 크롬·엣지가 있으면 주소창 없는 창(--app)으로. 화면은 홈 화면 앱처럼 다뤄 로그인이 7일 남는다(H31). 없으면 기본 브라우저로
      const { findAppBrowser } = await import('./app-window.ts');
      const browser = findAppBrowser();
      // 처음부터 화면 가득. 평소 크롬이 켜져 있으면 그 크롬이 창을 받아 --start-maximized 를 무시하므로(2026-12-19 사용자 보고, H35),
      // 회원 바탕 화면 아이콘처럼 hwpRo 전용 브라우저 프로필로 따로 띄운다(%LOCALAPPDATA%\hwpRo\browser, 처음 한 번 로그인)
      if (browser) {
        const profile = join(process.env.LOCALAPPDATA ?? join(workDir, 'logs'), 'hwpRo', 'browser');
        mkdirSync(profile, { recursive: true });
        spawn(browser, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--start-maximized', `--app=${base}/`], { detached: true, stdio: 'ignore' }).unref();
      }
      else spawn('explorer.exe', [`${base}/`], { detached: true, stdio: 'ignore' }).unref();
    }
    break;
  case '--stop':
    console.log((await stop()) ? 'hwpRo 를 껐습니다.' : 'hwpRo 가 꺼지지 않았습니다. 작업 관리자에서 hwpRo.exe 를 끝내십시오.');
    break;
  case '--backup':
    // @ts-expect-error 타입 없는 실행 글(.mjs)을 그대로 돌린다
    await import('../../scripts/backup.mjs');
    break;
  case '--clean':
    // @ts-expect-error 타입 없는 실행 글(.mjs)을 그대로 돌린다
    await import('../../scripts/clean-workdir.mjs');
    break;
  case '--reset-master':
    await import('./reset-master.ts');
    break;
  case '--cert':
  case '--cert-auto': {
    // 회원 출입구 HTTPS 인증서(시작 메뉴 › HTTPS 인증서 / 설치 때 자동). 바꿨고 서버가 켜져 있으면 다시 켜야 새 인증서를 쓴다
    const { autoCert, certTool } = await import('./cert-tool.ts');
    const script = config.certScript;
    const changed = await (mode === '--cert' ? certTool(config, script) : autoCert(config, script)).catch((e: Error) => {
      console.error(e.message);
      if (mode === '--cert-auto') process.exit(0); // 설치는 막지 않는다(그 경우 http 로 켜진다)
      process.exit(1);
    });
    if (changed && (await up())) {
      console.log('hwpRo 를 다시 켭니다...');
      if (!(await stop()) || !(await start())) { showLog(); process.exit(1); }
    }
    break;
  }
  default:
    console.log('쓰는 법: hwpRo.exe [--open | --start | --stop | --serve | --service | --backup | --clean | --reset-master | --cert]');
    process.exit(2);
}
