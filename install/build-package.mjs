// 설치 파일에 넣을 꾸러미를 만든다 → <작업 폴더>/release/hwpRo(install/release-dir.mjs). 서버는 exe 하나(Node 단일 실행 파일, 고객 PC 에 Node 를 깔지 않는다), 곁에 화면·엔진·사용 설명서·관리 명령 (bujaRo install/build-package.mjs 방식)
//
// 원본은 파일 자리를 「그 소스 파일 곁」(import.meta.url)으로 찾는다. 묶으면 그 자리가 사라지므로 소스마다의 import.meta.url 을
// 「설치 폴더 안의 같은 상대 자리」로 바꿔 넣는다. 그래서 화면(dist/web·dist/studio)·엔진(vendor/rhwp/pkg/rhwp_bg.wasm) 자리는 저장소와 같다.
// 쓰는 법: npm run package   (--debug: 줄이지 않은 <release>/hwpRo/server/hwpro.mjs 만 만들고 exe 는 안 만든다. node 로 돌려 원인 찾기용)
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';
import { build } from 'rolldown';
import { RELEASE } from './release-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(RELEASE, 'hwpRo');
const WORK = resolve(RELEASE, 'work');
const DEBUG = process.argv.includes('--debug');

if (!existsSync(resolve(ROOT, 'dist/web/index.html')) || !existsSync(resolve(ROOT, 'dist/web/manual.html')) || !existsSync(resolve(ROOT, 'dist/studio/index.html'))) {
  throw new Error('화면을 먼저 만드십시오: npm run build');
}
rmSync(OUT, { recursive: true, force: true });
rmSync(WORK, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
mkdirSync(WORK, { recursive: true });

/** 소스 자리 → 설치 폴더 안의 자리(저장소 기준 상대) */
const placed = (file) => relative(ROOT, file).replace(/\\/g, '/');

/** 소스마다의 import.meta.url 을 설치 폴더 안의 같은 자리로 */
const metaUrl = {
  name: 'hwpro-meta-url',
  load(id) {
    if (!/\.(ts|mts|js|mjs)$/.test(id) || id.includes('node_modules')) return null;
    const src = readFileSync(id, 'utf8');
    if (!src.includes('import.meta.url')) return null;
    return { code: src.replaceAll('import.meta.url', `__hwproUrl(${JSON.stringify(placed(id))})`), moduleType: /\.m?ts$/.test(extname(id)) ? 'ts' : 'js' };
  },
};

// 설치 폴더 뿌리: exe 로 돌면 exe 가 있는 곳, 묶은 파일을 node 로 돌리면(--debug) 그 파일이 있는 server 폴더의 위
const banner = `import { dirname as __hwproDirname, join as __hwproJoin } from 'node:path';
import { fileURLToPath as __hwproToPath, pathToFileURL as __hwproToUrl } from 'node:url';
import * as __hwproSea from 'node:sea';
const __hwproRoot = __hwproSea.isSea() ? __hwproDirname(process.execPath) : __hwproJoin(__hwproDirname(__hwproToPath(import.meta.url)), '..');
function __hwproUrl(rel) { return __hwproToUrl(__hwproJoin(__hwproRoot, rel)).href; }`;

const bundle = DEBUG ? resolve(OUT, 'server/hwpro.mjs') : resolve(WORK, 'hwpro.mjs');
await build({
  input: resolve(ROOT, 'server/src/entry.ts'),
  platform: 'node',
  plugins: [metaUrl],
  logLevel: 'warn',
  output: { file: bundle, format: 'esm', minify: !DEBUG, banner, codeSplitting: false, sourcemap: false },
});

// 단일 실행 파일: 이 PC 의 node.exe 사본에 hwpRo 아이콘·이름(작업 관리자에 'Node.js' 대신 'hwpRo')을 넣고, 그 사본이 자기에 묶은 코드를 넣는다.
// 자원은 코드를 넣기 전에 바꾼다(넣은 뒤 바꾸면 들어 있는 코드 자원이 깨질 수 있다는 Node 안내). node.exe 의 서명은 어차피 깨진다
if (!DEBUG) {
  const version = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version;
  const [a, b, c] = version.split('.').map(Number);
  const exe = ResEdit.NtExecutable.from(readFileSync(process.execPath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(resolve(ROOT, 'install/icon/hwpRo.ico')));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((i) => i.data));
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const lang = { lang: 1033, codepage: 1200 };
  for (const key of info.getAllLanguagesForStringValues().flatMap((l) => Object.keys(info.getStringValues(l)))) info.removeStringValue(lang, key);
  info.setStringValues(lang, { FileDescription: 'hwpRo', ProductName: 'hwpRo', CompanyName: 'hwpRo', InternalName: 'hwpRo', OriginalFilename: 'hwpRo.exe', FileVersion: version, ProductVersion: version });
  info.setFileVersion(a, b, c, 0, 1033);
  info.setProductVersion(a, b, c, 0, 1033);
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  const base = resolve(WORK, 'hwpro-base.exe');
  writeFileSync(base, Buffer.from(exe.generate()));
  const seaConfig = resolve(WORK, 'sea.json');
  writeFileSync(seaConfig, JSON.stringify({ main: bundle, mainFormat: 'module', output: resolve(OUT, 'hwpRo.exe'), disableExperimentalSEAWarning: true }));
  execFileSync(base, ['--build-sea', seaConfig], { stdio: 'inherit' });
}

// 곁에 둘 것: 화면·편집기, 서버가 쪽 수를 세는 엔진, 사용 설명서
cpSync(resolve(ROOT, 'dist/web'), resolve(OUT, 'dist/web'), { recursive: true });
cpSync(resolve(ROOT, 'dist/studio'), resolve(OUT, 'dist/studio'), { recursive: true });
cpSync(resolve(ROOT, 'vendor/rhwp/pkg/rhwp_bg.wasm'), resolve(OUT, 'vendor/rhwp/pkg/rhwp_bg.wasm'));
mkdirSync(resolve(OUT, 'docs'), { recursive: true });
cpSync(resolve(ROOT, 'dist/web/manual.html'), resolve(OUT, 'docs/사용-설명서.html'));
if (existsSync(resolve(ROOT, 'dist/web/manual-img'))) cpSync(resolve(ROOT, 'dist/web/manual-img'), resolve(OUT, 'docs/manual-img'), { recursive: true }); // 설명서 그림
// 저작권·오픈소스 고지(docs\licenses, 시작 메뉴 '저작권과 오픈소스 고지'). 들어가는 것마다 라이선스 전문을 함께 둔다 (사용자 요청 2026-12-01)
const LIC = resolve(OUT, 'docs/licenses');
cpSync(resolve(ROOT, 'install/licenses'), LIC, { recursive: true });
const studioModules = resolve(ROOT, 'vendor/rhwp/rhwp-studio/node_modules');
for (const [from, to] of [
  [resolve(ROOT, 'vendor/rhwp/LICENSE'), 'rhwp-LICENSE.txt'],
  [resolve(ROOT, 'vendor/rhwp/THIRD_PARTY_LICENSES.md'), 'rhwp-THIRD_PARTY_LICENSES.md'],
  [resolve(studioModules, 'canvaskit-wasm/LICENSE'), 'canvaskit-LICENSE.txt'],
  [resolve(studioModules, '@noble/hashes/LICENSE'), 'noble-hashes-LICENSE.txt'],
  [resolve(ROOT, 'vendor/rhwp/rhwp-studio/public/fonts/SourceHanSerifK-OFL.txt'), 'SourceHanSerifK-OFL.txt'],
]) cpSync(from, resolve(LIC, to));
// 라이선스 전문이 없는 글꼴(카페24 써라운드·슈퍼매직, 행복고딕)은 설치판에서 뺀다. 그 글꼴을 쓴 문서는 다른 글꼴로 보인다 (사용자 결정 2026-12-01)
for (const f of readdirSync(resolve(OUT, 'dist/studio/fonts'))) {
  if (/^(Cafe24|Happiness)/i.test(f)) rmSync(resolve(OUT, 'dist/studio/fonts', f));
}

// 시작 메뉴의 관리 명령. exe 가 끝나면 창이 바로 닫히므로 글을 읽을 수 있게 멈춘다. 마스터 비밀번호를 바꾼 뒤에는 서버를 다시 켠다
mkdirSync(resolve(OUT, 'tools'), { recursive: true });
const cmd = (title, lines) => ['@echo off', 'chcp 65001 >nul', `title ${title}`, ...lines, 'echo.', 'pause', ''].join('\r\n');
writeFileSync(resolve(OUT, 'tools/backup.cmd'), cmd('hwpRo 지금 백업', ['"%~dp0..\\hwpRo.exe" --backup']));
writeFileSync(resolve(OUT, 'tools/clean.cmd'), cmd('hwpRo 작업 폴더 정리', ['"%~dp0..\\hwpRo.exe" --clean']));
writeFileSync(resolve(OUT, 'tools/reset-master.cmd'), cmd('hwpRo 마스터 비밀번호 재설정', ['"%~dp0..\\hwpRo.exe" --reset-master', 'echo.', 'echo hwpRo 를 다시 켭니다...', '"%~dp0..\\hwpRo.exe" --start']));
// 회원 출입구 HTTPS 인증서(docs/plan-https.md). 인증서를 만드는 PowerShell 스크립트는 exe 가 tools 에서 찾는다
writeFileSync(resolve(OUT, 'tools/cert.cmd'), cmd('hwpRo HTTPS 인증서', ['"%~dp0..\\hwpRo.exe" --cert']));
cpSync(resolve(ROOT, 'install/make-cert.ps1'), resolve(OUT, 'tools/make-cert.ps1'));

if (!DEBUG) rmSync(WORK, { recursive: true, force: true });
console.log(`꾸러미 → ${OUT}`);
