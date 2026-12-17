// vendor/rhwp/rhwp-studio를 /studio/ 경로용으로 빌드해 dist/studio에 둔다 (hwpctrl 플러그인 제외, 외부 웹폰트 끔)
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const studioDir = fileURLToPath(new URL('../vendor/rhwp/rhwp-studio/', import.meta.url));
const outDir = fileURLToPath(new URL('../dist/studio/', import.meta.url));

if (!existsSync(studioDir + 'node_modules')) {
  console.error('studio 의존성이 없습니다. 먼저 `npm run studio:install`을 실행하세요.');
  process.exit(1);
}

// studio 설정은 자기 node_modules의 vite와 플러그인을 쓰므로, studio 쪽 vite로 빌드한다
const require = createRequire(studioDir + 'package.json');
const { build } = await import(pathToFileURL(require.resolve('vite')).href);

process.env.RHWP_WITHOUT_HWPCTRL = '1';
// 문서가 PC 밖으로 나가지 않는 로컬 앱이므로, 글꼴도 외부 CDN에서 받지 않고 내장 글꼴만 쓴다
process.env.RHWP_DISABLE_EXTERNAL_WEBFONTS = '1';
await build({
  root: studioDir,
  base: '/studio/',
  logLevel: 'warn',
  build: { outDir, emptyOutDir: true },
});
console.log('studio 빌드 완료 → dist/studio');
