// 원클릭 설치 파일을 만든다: 꾸러미(release/hwpRo)를 만들고 판 번호(package.json version)를 넘겨 Inno Setup 으로 묶는다 → release/hwpRo-setup-<판>.exe
// 쓰는 법: npm run setup   (꾸러미를 이미 만들었으면 node install/build-setup.mjs --no-package)
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ISCC = process.env.HWPRO_ISCC ?? resolve(process.env.LOCALAPPDATA ?? '', 'Programs/Inno Setup 6/ISCC.exe');

const version = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`package.json 의 version 을 판 번호로 정하십시오(지금 ${version})`);
if (!existsSync(ISCC)) throw new Error(`Inno Setup(ISCC.exe)이 없습니다: ${ISCC}`);

if (!process.argv.includes('--no-package')) execFileSync(process.execPath, [resolve(ROOT, 'install/build-package.mjs')], { stdio: 'inherit' });
execFileSync(ISCC, ['/Q', `/DAppVer=${version}`, resolve(ROOT, 'install/hwpRo.iss')], { stdio: 'inherit' });
// 옛 판 설치 파일은 지운다(헷갈려 옛 판을 깔지 않게, 사용자 요청 2026-12-01). 새 판이 만들어진 뒤에만
for (const f of readdirSync(resolve(ROOT, 'release'))) {
  if (/^hwpRo-setup-.+\.exe$/.test(f) && f !== `hwpRo-setup-${version}.exe`) {
    rmSync(resolve(ROOT, 'release', f));
    console.log(`옛 설치 파일 지움 → ${f}`);
  }
}
console.log(`설치 파일 → ${resolve(ROOT, `release/hwpRo-setup-${version}.exe`)}`);
