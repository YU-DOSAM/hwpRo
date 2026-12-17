// 사용 설명서(저장소 맨 위 manual/hwpRo-사용-설명서.md)를 HTML 한 장으로 만든다 → dist/web/manual.html (화면의 ⋯ 메뉴와 설치 폴더 docs 가 같은 파일을 쓴다)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mdToHtml } from './md-to-html.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// 설명서는 코드(app) 밖, 저장소 맨 위 manual 에 있다
const manual = fileURLToPath(new URL('../../manual/', import.meta.url));
const md = readFileSync(`${manual}hwpRo-사용-설명서.md`, 'utf8');
mkdirSync(`${root}dist/web`, { recursive: true });
writeFileSync(`${root}dist/web/manual.html`, mdToHtml(md, 'hwpRo 사용 설명서'));
// 그림(manual/images, npm run manual:shots 로 만든다)은 곁의 manual-img/ 로
rmSync(`${root}dist/web/manual-img`, { recursive: true, force: true });
if (existsSync(`${manual}images`)) cpSync(`${manual}images`, `${root}dist/web/manual-img`, { recursive: true });
console.log('사용 설명서 → dist/web/manual.html');
