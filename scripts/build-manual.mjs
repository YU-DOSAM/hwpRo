// 사용 설명서(manual/hwpRo-사용-설명서.md)를 HTML 한 장으로 만든다 → dist/web/manual.html (화면의 ⋯ 메뉴와 설치 폴더 docs 가 같은 파일을 쓴다)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mdToHtml } from './md-to-html.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const md = readFileSync(`${root}manual/hwpRo-사용-설명서.md`, 'utf8');
mkdirSync(`${root}dist/web`, { recursive: true });
writeFileSync(`${root}dist/web/manual.html`, mdToHtml(md, 'hwpRo 사용 설명서'));
console.log('사용 설명서 → dist/web/manual.html');
