// 화면 빌드(npm run build)에 들어가는 파일이 지난번 빌드 이후 바뀌었을 때만 빌드한다 (run.bat이 부른다)
// 들어가는 파일 내용의 해시를 dist/.build-stamp에 남겨 두고 비교한다. --force 또는 HWPRO_FORCE_BUILD=1이면 무조건 빌드한다
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const stampFile = join(root, 'dist', '.build-stamp');
// 웹 셸·studio·엔진·SDK, 그리고 빌드 방법을 정하는 파일
const INPUTS = ['web', '../manual', 'scripts/md-to-html.mjs', 'scripts/build-manual.mjs', 'vendor/rhwp/rhwp-studio', 'vendor/rhwp/pkg', 'vendor/rhwp/npm', 'scripts/build-studio.mjs', 'package.json', 'package-lock.json', 'tsconfig.json'];
const SKIP = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);

function files(path) {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  const out = [];
  const walk = (dir) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(d.name) || d.name.startsWith('.')) continue;
      const p = join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (d.isFile()) out.push(p);
    }
  };
  if (statSync(full).isDirectory()) walk(full);
  else out.push(full);
  return out;
}

function inputHash() {
  const hash = createHash('sha256');
  const all = INPUTS.flatMap(files).map((f) => [relative(root, f).replace(/\\/g, '/'), f]).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [name, f] of all) {
    hash.update(name).update('\0').update(readFileSync(f)).update('\0');
  }
  return hash.digest('hex');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes('--force') || process.env.HWPRO_FORCE_BUILD === '1';
  const now = inputHash();
  const built = existsSync(join(root, 'dist', 'web', 'index.html')) && existsSync(join(root, 'dist', 'studio', 'index.html'));
  const last = existsSync(stampFile) ? readFileSync(stampFile, 'utf8').trim() : '';
  if (!force && built && last === now) {
    console.log('     바뀐 소스가 없어 빌드를 건너뜁니다. (다시 빌드하려면 HWPRO_FORCE_BUILD=1)');
    process.exit(0);
  }
  console.log(built ? '     바뀐 소스가 있어 다시 빌드합니다...' : '     처음이라 빌드합니다...');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const run = spawnSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (run.status !== 0) process.exit(run.status ?? 1);
  writeFileSync(stampFile, `${now}\n`);
}
