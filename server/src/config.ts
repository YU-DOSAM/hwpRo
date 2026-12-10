// 로컬 서버 설정. 작업 폴더 하나(HWPRO_WORK_DIR)에서 문서·백업·상태 파일 위치를 정한다
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LiveTimings } from './live.ts';

export interface Config {
  port: number;
  lanPort: number | null; // 회원 출입구(같은 네트워크의 다른 PC). null이면 열지 않는다 (사용자 결정 2026-10-28)
  docsRoot: string;     // 문서를 열고 저장하는 폴더
  backupDir: string;    // 덮어쓰기 전 원본 백업
  trashDir: string;     // 목록에서 지운 문서를 옮겨 두는 곳 (되살릴 수 있게)
  stateFile: string;    // 파일별 마지막 크기·쪽 수 (잘린 파일 감지용)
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
const defaultWorkDir = process.platform === 'win32' ? 'D:\\work_hwpRo' : join(homedir(), 'work_hwpRo');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const workDir = env.HWPRO_WORK_DIR || defaultWorkDir;
  return {
    port: Number(env.PORT || 8787),
    lanPort: env.HWPRO_LAN_PORT && env.HWPRO_LAN_PORT !== 'off' ? Number(env.HWPRO_LAN_PORT) : null,
    docsRoot: join(workDir, 'hwpRo-docs'),
    backupDir: join(workDir, 'backups'),
    trashDir: join(workDir, 'trash'),
    stateFile: join(workDir, 'state.json'),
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
