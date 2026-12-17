// 설치판 hwpRo.exe 의 들머리. 서버(--serve)·창 없이 켜기(--start)·켜고 열기(--open, 기본: 주소창 없는 창)·끄기(--stop)와 관리 명령(--backup·--clean·--reset-master·--cert)을 고른다
// 설정(작업 폴더·포트)은 exe 곁의 settings.json(설치 파일이 쓴다). 환경 변수가 있으면 그것이 먼저다. install/build-package.mjs 가 묶는다
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync } from 'node:fs';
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

// 창 없이 서버를 띄운다(이 exe 를 --serve 로 따로). 기록은 작업 폴더 logs\server.log, 10MB 넘으면 .old 로 한 벌 남긴다
async function start(): Promise<boolean> {
  if (await up()) return true;
  mkdirSync(join(workDir, 'logs'), { recursive: true });
  try {
    if (statSync(logFile).size > 10 * 1024 * 1024) renameSync(logFile, `${logFile}.old`);
  } catch {
    // 기록이 아직 없다
  }
  const out = openSync(logFile, 'a');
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
  case '--start':
    if (!(await start())) { showLog(); process.exit(1); }
    break;
  case '--open':
    if (!(await start())) { showLog(); process.exit(1); }
    {
      // 크롬·엣지가 있으면 주소창 없는 창(--app)으로. 화면은 홈 화면 앱처럼 다뤄 로그인이 7일 남는다(H31). 없으면 기본 브라우저로
      const { findAppBrowser } = await import('./app-window.ts');
      const browser = findAppBrowser();
      // 처음부터 화면 가득. 크롬은 --app 창 크기를 주소마다 기억한다지만 127.0.0.1 은 남지 않아 늘 반쪽으로 열렸다(2026-12-17 사용자 보고)
      if (browser) spawn(browser, ['--start-maximized', `--app=${base}/`], { detached: true, stdio: 'ignore' }).unref();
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
    console.log('쓰는 법: hwpRo.exe [--open | --start | --stop | --serve | --backup | --clean | --reset-master | --cert]');
    process.exit(2);
}
