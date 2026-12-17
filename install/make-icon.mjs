// install/icon/hwpRo.svg 를 여러 크기 PNG 로 그려 Windows 아이콘(install/icon/hwpRo.ico)으로 묶는다. 로고를 바꿨을 때만 다시 돌린다: node install/make-icon.mjs
// PNG 를 그대로 담은 ICO(Windows Vista 이후 표준). 그리기는 E2E 에 쓰는 크롬(Playwright)으로 한다
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('./icon/', import.meta.url));
const svg = readFileSync(`${dir}hwpRo.svg`, 'utf8');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const browser = await chromium.launch({ channel: process.env.HWPRO_E2E_CHANNEL || undefined });
const page = await browser.newPage();
const pngs = [];
for (const s of SIZES) {
  await page.setViewportSize({ width: s, height: s });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body></html>`);
  pngs.push(await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: s, height: s } }));
}
await browser.close();

// ICO: 머리(6) + 항목(16 × n) + PNG 들
const head = Buffer.alloc(6 + 16 * pngs.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pngs.length, 4);
let offset = head.length;
pngs.forEach((png, i) => {
  const s = SIZES[i];
  const at = 6 + 16 * i;
  head.writeUInt8(s >= 256 ? 0 : s, at);
  head.writeUInt8(s >= 256 ? 0 : s, at + 1);
  head.writeUInt16LE(1, at + 4); // 면
  head.writeUInt16LE(32, at + 6); // 색 깊이
  head.writeUInt32LE(png.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += png.length;
});
writeFileSync(`${dir}hwpRo.ico`, Buffer.concat([head, ...pngs]));
// 회원 PC 바탕 화면 아이콘(/hwpRo-shortcut.cmd)이 서버에서 읽어 담는다
writeFileSync(fileURLToPath(new URL('../web/public/app/hwpRo.ico', import.meta.url)), Buffer.concat([head, ...pngs]));
console.log(`아이콘 → ${dir}hwpRo.ico (${SIZES.join('·')}px)`);
