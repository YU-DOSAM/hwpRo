import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// 판 번호는 package.json 에서 읽어 화면에 넣는다(계정 메뉴·로그인 화면). 설치 파일과 같은 번호다 (사용자 요청 2026-12-14)
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  define: { __HWPRO_VERSION__: JSON.stringify(version) },
  server: {
    // vendor/의 SDK가 web/ 바깥에 있어서 개발 서버가 상위 폴더를 읽도록 허용한다
    fs: { allow: ['..'] },
    // 개발 중에는 파일 API와 빌드된 studio를 로컬 서버(npm run server)에서 받는다
    proxy: { '/api': 'http://127.0.0.1:8787', '/studio': 'http://127.0.0.1:8787' },
  },
  build: {
    target: 'es2022',
    outDir: '../dist/web',
    emptyOutDir: true,
    // 웹 셸(index.html), 회원 관리(admin.html) 두 화면을 빌드한다. 사용 설명서(manual.html)는 빌드 뒤 scripts/build-manual.mjs 가 만든다. 진단 페이지는 지웠다(사용자 요청 2026-11-27)
    rolldownOptions: { input: { main: 'index.html', admin: 'admin.html' } },
  },
});
