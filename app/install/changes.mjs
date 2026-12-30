// 판별 변경사항 — manual/변경사항/hwpRo.md 를 같은 폴더의 hwpRo-변경사항.html 로 바꾼다. 원고는 새 판이 맨 위, 한 판에 「## 1.0.28 (2026-12-24)」 하나
//
// 쓰는 법(app 폴더에서): npm run changes   (설치 파일을 만들 때도 저절로 만든다)
// 아직 설치 파일에 안 들어간 것은 맨 위 「## 다음 판」에 모으고, 판 번호를 올릴 때 그 제목을 판 번호와 날짜로 바꾼다.
// 설치 파일·시작 메뉴에는 넣지 않는다(bujaRo 와 같게).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mdToHtml } from '../scripts/md-to-html.mjs';

const MD = fileURLToPath(new URL('../../manual/변경사항/hwpRo.md', import.meta.url));
export const CHANGES_HTML = fileURLToPath(new URL('../../manual/변경사항/hwpRo-변경사항.html', import.meta.url));
export const changesMd = () => readFileSync(MD, 'utf8').replace(/\r/g, '');

// 줄 머리의 갈래를 색 딱지로
const TAGS = { 추가: '#1d4ed8', 개선: '#0f766e', 빨라짐: '#0f766e', 고침: '#b45309', 바뀜: '#6d28d9', 보안: '#b91c1c' };
const TAG = new RegExp(`<strong>(${Object.keys(TAGS).join('|')})</strong> `, 'g');

export const changesHtml = () =>
  mdToHtml(changesMd(), 'hwpRo 변경사항')
    .replace(TAG, (_, t) => `<b class="tag" style="background:${TAGS[t]}">${t}</b>`)
    .replace('</style>', 'main{word-break:keep-all;overflow-wrap:anywhere}.tag{display:inline-block;min-width:44px;margin-right:8px;padding:0 6px;border-radius:4px;color:#fff;font-size:12px;line-height:20px;text-align:center}li{margin:3px 0}\n</style>');

/** 설치 파일을 만들기 전에 — 맨 위 제목이 지금 판이 아니면 멈춘다(변경사항을 빠뜨린 채 판이 나가지 않게) */
export function assertChanges(md, version) {
  const top = /^## (.+)$/m.exec(md)?.[1] ?? '';
  if (!new RegExp(`^${version.replaceAll('.', '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`).test(top))
    throw new Error(`manual/변경사항/hwpRo.md 의 맨 위가 「## ${version} (날짜)」 이어야 합니다(지금 「${top}」). 이번 판에 바뀐 것을 적고 다시 만드십시오`);
}

export function writeChanges() {
  writeFileSync(CHANGES_HTML, changesHtml());
  return CHANGES_HTML;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`변경사항 → ${writeChanges()}`);
