// 작업 폴더(D:\work_hwpRo) 백업과 정리. backup.bat·clean.bat이 부른다 (사용자 요청 2026-11-04, deepRFP backup.bat 방식)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';

// 개발 PC 의 작업 폴더: data(서버 자료)·dist(설치 파일)·src(엔진 소스)·tools·ref(시험 자료·받은 견본)·deck·backup (2026-12-30, bujaRo 와 같은 구조)
export const DEV_DIR = process.platform === 'win32' ? 'D:\\work_hwpRo' : join(homedir(), 'work_hwpRo');
// data 폴더가 없는 PC 는 예전처럼 DEV_DIR 바로 아래에 서버 자료가 있다(server/src/config.ts 와 같은 규칙)
export const workDirOf = (env = process.env) =>
  env.HWPRO_WORK_DIR || (existsSync(join(DEV_DIR, 'data')) ? join(DEV_DIR, 'data') : DEV_DIR);

// 서버가 쓰는 것(server/src/config.ts)과 백업 폴더, 설치판 서버 기록(logs). 이 밖의 것은 hwpRo가 만든 것이 아니다
export const KNOWN = ['hwpRo-docs', 'backups', 'trash', 'hwpRoBackup', 'state.json', 'users.json', 'sessions.json', 'audit.log',
  // 마스터 화면 '설정'이 쓰는 문서 폴더 설정(server/src/config.ts)과 인증서(cert)
  'config.json', 'cert',
  'logs',
  // 개발 PC 의 폴더(DEV_DIR). 서버 자료와 한 폴더에 섞여 있어도 치우지 않는다. deck 은 사내 소개서(회사 샘플 문서가 있어 저장소 밖에 둔다)
  'data', 'dist', 'src', 'tools', 'ref', 'deck', 'backup', 'clean-work.bat',
  // 2026-12-30 에 나누기 전의 개발 폴더 이름
  'release', 'engine-src', 'fixtures-private', 'ms-playwright'];
// 공개 전환 때 뜬 옛 저장소 전체 이력 백업(GitHub 에는 더 없다). 남긴다
const isKnown = (name) => KNOWN.includes(name) || /^hwpRo-full-history-\d{8}\.bundle$/.test(name);
// 백업에 담는 것: 문서와 회원·기록. 로그인 세션·저장 전 백업·휴지통은 담지 않는다
const BACKUP_ITEMS = ['hwpRo-docs', 'users.json', 'audit.log', 'state.json', 'config.json'];

/** 문서 폴더: 마스터 화면 '설정'에서 고른 곳(작업 폴더 config.json 의 docsDir), 없으면 작업 폴더\hwpRo-docs */
export function docsDirOf(work) {
  try {
    const c = JSON.parse(readFileSync(join(work, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (typeof c.docsDir === 'string' && c.docsDir) return c.docsDir;
  } catch {
    // 설정이 없다
  }
  return join(work, 'hwpRo-docs');
}
export const KEEP_DAYS = 3;
export const KEEP_MIN = 3; // 아무리 오래돼도 최근 세 벌은 남긴다 (deepRFP와 같은 규칙)
export const TRASH_DAYS = 30;
const DAY = 86_400_000;

// 쓰다가 멈춰 남은 임시 파일: state.json.tmp, users.json.xxxx.tmp, 문서 폴더의 .이름.hwpro-xxxx.tmp
const isTemp = (name) => /^(state|users|sessions)\.json(\.[0-9a-f]+)?\.tmp$/.test(name) || /^\..+\.hwpro-[0-9a-f]+\.tmp$/.test(name);
const stamp = (now) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
};

export function sizeOf(path) {
  const st = statSync(path);
  if (!st.isDirectory()) return st.size;
  return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
}

function walk(dir, visit) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, visit);
    else visit(full, e.name);
  }
}

/** 문서·회원 자료를 hwpRoBackup\hwpRo-날짜-시각 폴더로 한 벌 복사하고, 3일 넘은 것을 지운다(최근 세 벌은 남김) */
export function backupWorkDir(work, now = new Date()) {
  const root = join(work, 'hwpRoBackup');
  const out = join(root, `hwpRo-${stamp(now)}`);
  mkdirSync(out, { recursive: true });
  for (const item of BACKUP_ITEMS) {
    // 문서 폴더가 작업 폴더 밖이어도 백업 안에는 늘 hwpRo-docs 로 담는다
    const from = item === 'hwpRo-docs' ? docsDirOf(work) : join(work, item);
    // 문서는 다른 이름으로 다 쓴 뒤 바꿔 넣으므로(원자적 쓰기) 서버가 켜져 있어도 반쯤 쓰인 문서는 복사되지 않는다
    if (existsSync(from)) cpSync(from, join(out, item), { recursive: true, filter: (src) => !isTemp(basename(src)) });
  }
  const all = readdirSync(root).filter((n) => /^hwpRo-\d{8}-\d{6}$/.test(n)).sort();
  const pruned = [];
  for (const name of all.slice(0, Math.max(0, all.length - KEEP_MIN))) {
    if (statSync(join(root, name)).mtimeMs < now.getTime() - KEEP_DAYS * DAY) {
      rmSync(join(root, name), { recursive: true, force: true });
      pruned.push(name);
    }
  }
  return { out, size: sizeOf(out), pruned };
}

/** 정리할 것을 종류별로 찾는다. 아무것도 바꾸지 않는다 */
export function planClean(work, now = new Date()) {
  const docs = join(work, 'hwpRo-docs');
  const groups = [];
  // 임시 파일은 서버가 쓰는 곳(작업 폴더 바로 아래 파일·문서 폴더)에만 생긴다. 엔진 소스(2GB 넘음)까지 뒤지면 오래 걸렸다
  const temp = readdirSync(work).filter(isTemp).map((n) => join(work, n));
  if (existsSync(docs)) walk(docs, (full, name) => { if (isTemp(name)) temp.push(full); });
  groups.push({ key: 'temp', title: '쓰다가 남은 임시 파일 (.tmp)', action: 'delete', paths: temp });

  const unknown = readdirSync(work).filter((n) => !isKnown(n) && !isTemp(n)).map((n) => join(work, n));
  groups.push({ key: 'unknown', title: 'hwpRo가 쓰지 않는 파일·폴더 (작업 폴더 바로 아래)', action: 'trash', paths: unknown });

  const samples = join(docs, 'samples');
  groups.push({ key: 'samples', title: 'run.bat이 넣은 시험용 샘플 폴더 (hwpRo-docs\\samples)', action: 'trash', paths: existsSync(samples) ? [samples] : [] });

  // 저장 전 백업 중 원래 문서가 없어진 것 (지우거나 이름을 바꾼 문서). backups\<문서 경로>\<시각>.hwp 구조
  const orphans = [];
  const backups = join(work, 'backups');
  const scan = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    if (entries.some((e) => e.isFile())) {
      if (!existsSync(join(docs, relative(backups, dir)))) orphans.push(dir);
      return;
    }
    for (const e of entries) if (e.isDirectory()) scan(join(dir, e.name));
  };
  if (existsSync(backups)) scan(backups);
  groups.push({ key: 'orphans', title: '지우거나 이름을 바꾼 문서의 저장 전 백업 (backups)', action: 'trash', paths: orphans });

  const trash = join(work, 'trash');
  const old = existsSync(trash)
    ? readdirSync(trash).map((n) => join(trash, n)).filter((p) => statSync(p).mtimeMs < now.getTime() - TRASH_DAYS * DAY)
    : [];
  groups.push({ key: 'oldTrash', title: `휴지통에서 ${TRASH_DAYS}일 넘은 것 (영구 삭제)`, action: 'delete', paths: old });

  // 엔진 빌드 캐시: 다시 만들 수 있다. 지우면 다음 엔진 빌드(scripts/build-engine-pc.sh)가 약 5분에서 11분으로 늘어난다
  const cache = join(basename(work) === 'data' ? dirname(work) : work, 'src', 'engine', 'target');
  groups.push({ key: 'buildCache', title: '엔진 빌드 캐시 src\\engine\\target (지우면 다음 엔진 빌드가 약 5분 → 11분, 영구 삭제)', action: 'delete', paths: existsSync(cache) ? [cache] : [] });
  return groups.filter((g) => g.paths.length > 0);
}

/** 한 종류를 정리한다. trash는 trash\정리 날짜-시각\ 아래로 옮겨 되살릴 수 있게, delete는 지운다 */
export function applyClean(work, group, now = new Date()) {
  const dest = join(work, 'trash', `정리 ${stamp(now)}`);
  for (const path of group.paths) {
    if (group.action === 'delete') rmSync(path, { recursive: true, force: true });
    else {
      const target = join(dest, relative(work, path));
      mkdirSync(dirname(target), { recursive: true });
      renameSync(path, target);
    }
  }
  return group.action === 'trash' ? dest : null;
}

export const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
