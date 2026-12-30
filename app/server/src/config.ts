// 로컬 서버 설정. 작업 폴더 하나(HWPRO_WORK_DIR)에서 문서·백업·상태 파일 위치를 정한다. 문서 폴더는 작업 폴더 config.json 으로 바꿀 수 있다
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LiveTimings } from './live.ts';

export interface Config {
  workDir: string;      // 작업 폴더 (문서 폴더 말고는 모두 이 안)
  configFile: string;   // 마스터 화면 '설정'이 쓰는 작업 폴더 config.json ({ docsDir })
  defaultDocsRoot: string; // 기본 문서 폴더 (작업 폴더\hwpRo-docs)
  docsCustom: boolean;  // 문서 폴더를 설정에서 따로 골랐는지
  certScript: string;   // 인증서를 만드는 PowerShell 글 (설치판은 tools\make-cert.ps1)
  port: number;
  lanPort: number | null; // 회원 출입구(같은 네트워크의 다른 PC). null이면 열지 않는다 (사용자 결정 2026-10-28)
  docsRoot: string;     // 문서를 열고 저장하는 폴더
  backupDir: string;    // 덮어쓰기 전 원본 백업
  trashDir: string;     // 목록에서 지운 문서를 옮겨 두는 곳 (되살릴 수 있게)
  stateFile: string;    // 파일별 마지막 크기·쪽 수 (잘린 파일 감지용)
  ownersFile: string;   // 편집자가 올리거나 새로 만든 문서와 그 사람 아이디 (그 문서는 그 편집자도 지울 수 있다, H34)
  usersFile: string;    // 회원 (비밀번호는 해시로만)
  sessionsFile: string; // 로그인 세션 (세션 ID는 해시로만)
  auditFile: string;    // 로그인·회원 관리 기록 (한 줄에 한 사건)
  certDir: string;      // 회원 출입구 HTTPS 인증서(cert.json·server.pfx). cert.json 이 없으면 http (docs/plan-https.md)
  sharedDir: string;    // 회원에게 보이는 문서 폴더 이름 (문서 폴더 안, 사용자 결정 2026-10-27)
  staticDir: string;    // 빌드된 웹 셸(web/)과 studio(studio/)
  maxUploadBytes: number;
  keepBackups: number;  // 파일마다 남길 백업 개수
  live: Partial<LiveTimings>; // 편집권 시간 규칙 (기본 30초·30초·5초, 사용자 결정 2026-11-03). 시험에서만 줄인다
}

// 사용자 결정(2026-10-26): Windows에서는 D:\work_hwpRo 아래에 문서와 백업을 둔다
// 개발 PC 는 그 안의 data 를 쓴다(2026-12-30, scripts/workdir.mjs 와 같은 규칙). 설치판은 settings.json 에 적힌 폴더를 쓴다
const devDir = process.platform === 'win32' ? 'D:\\work_hwpRo' : join(homedir(), 'work_hwpRo');
const defaultWorkDir = existsSync(join(devDir, 'data')) ? join(devDir, 'data') : devDir;

/** 작업 폴더 config.json 의 문서 폴더. 없거나 못 읽거나 절대 경로가 아니면 null (기본 폴더를 쓴다) */
export function readDocsDir(configFile: string): string | null {
  try {
    const c = JSON.parse(readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '')) as { docsDir?: unknown };
    return typeof c.docsDir === 'string' && isAbsolute(c.docsDir) ? c.docsDir : null;
  } catch {
    return null;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const workDir = env.HWPRO_WORK_DIR || defaultWorkDir;
  const configFile = join(workDir, 'config.json');
  const defaultDocsRoot = join(workDir, 'hwpRo-docs');
  const docsDir = readDocsDir(configFile);
  return {
    workDir,
    configFile,
    defaultDocsRoot,
    docsCustom: docsDir !== null,
    certScript: env.HWPRO_CERT_SCRIPT || fileURLToPath(new URL('../../install/make-cert.ps1', import.meta.url)),
    port: Number(env.PORT || 8787),
    lanPort: env.HWPRO_LAN_PORT && env.HWPRO_LAN_PORT !== 'off' ? Number(env.HWPRO_LAN_PORT) : null,
    docsRoot: docsDir ?? defaultDocsRoot,
    backupDir: join(workDir, 'backups'),
    trashDir: join(workDir, 'trash'),
    stateFile: join(workDir, 'state.json'),
    ownersFile: join(workDir, 'owners.json'),
    usersFile: join(workDir, 'users.json'),
    sessionsFile: join(workDir, 'sessions.json'),
    auditFile: join(workDir, 'audit.log'),
    certDir: join(workDir, 'cert'),
    sharedDir: '공유',
    staticDir: fileURLToPath(new URL('../../dist/', import.meta.url)),
    maxUploadBytes: 64 * 1024 * 1024,
    keepBackups: 20,
    live: {
      ...(env.HWPRO_LIVE_GRACE_MS ? { graceMs: Number(env.HWPRO_LIVE_GRACE_MS) } : {}),
    },
  };
}
