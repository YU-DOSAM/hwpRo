// P4b 칸 단위 잠금을 사용자의 실제 문서로 확인한다(주간업무보고서: 쪽 전체가 큰 표). 문서는 저장소에 넣지 않으므로
// HWPRO_E2E_REAL_DOC 에 그 파일 경로를 줄 때만 돈다. 사본을 시험용 공유 폴더에 두고 고치므로 원본은 그대로다
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Frame, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { loadEngine } from '../server/src/engine.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';

const SOURCE = process.env.HWPRO_E2E_REAL_DOC ?? '';
const DOC = '실제문서-표.hwp';
const TP = 34; // '3.2. 클라우드 네이티브 개발' 표가 든 본문 문단 (칸 0~12 는 8쪽, 13~23 은 9쪽)
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const studio = (page: Page): Frame => page.frames().find((f) => f.url().includes('/studio/'))!;

test.skip(!SOURCE || !existsSync(SOURCE), 'HWPRO_E2E_REAL_DOC 에 실제 문서 경로를 주면 돈다');

async function addEditor(page: Page, id: string, name: string) {
  await page.goto('/admin.html');
  await ready(page);
  const form = page.locator('#form-add');
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('성명').fill(name);
  await form.getByLabel('권한').selectOption({ label: '편집자' });
  await form.getByRole('button', { name: '추가' }).click();
  await expect(page.locator('#issued-text')).toContainText('임시 비밀번호:');
  return /임시 비밀번호: (\S+)/.exec((await page.locator('#issued-text').textContent())!)![1];
}

async function memberPage(browser: Browser, id: string, temp: string) {
  const context = await browser.newContext({ baseURL: E2E_LAN_URL, storageState: { cookies: [], origins: [] }, viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  await page.goto('/');
  const login = page.locator('#form-login');
  await login.getByLabel('아이디').fill(id);
  await login.getByLabel('비밀번호').fill(temp);
  await login.getByRole('button', { name: '로그인' }).click();
  const change = page.locator('#form-change');
  await change.getByLabel('새 비밀번호 (8자 이상)').fill(`${id}-pass-123`);
  await change.getByLabel('새 비밀번호 확인').fill(`${id}-pass-123`);
  await change.getByRole('button', { name: '바꾸기' }).click();
  await ready(page);
  return page;
}

async function openShared(page: Page, inShared: boolean) {
  if (inShared) await page.locator('#files button.open', { hasText: '공유' }).click();
  await page.locator('#files button.open', { hasText: DOC }).click();
  await expect(page.locator('#doc-name')).toHaveText(DOC);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 60_000 });
}

// 표 칸 cell 의 첫 줄 끝으로 캐럿을 옮긴다 (그 칸이 보이게 스크롤도)
async function caretToCell(page: Page, cell: number) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 300);
  await studio(page).evaluate(([p, c]) => {
    const s = (window as any).rhwpStudio;
    s.moveCaret({ sectionIndex: 0, paragraphIndex: 0, charOffset: 0, parentParaIndex: p, controlIndex: 0, cellIndex: c, cellParaIndex: 0, cellPath: [{ controlIndex: 0, cellIndex: c, cellParaIndex: 0 }] });
  }, [TP, cell]);
  await page.keyboard.press('End');
}

const fingerprint = (page: Page) => studio(page).evaluate(() => {
  const u8: Uint8Array = (window as any).rhwpStudio.exportForCheck('hwp', [0, 0, 0]);
  let h = 2166136261;
  for (const x of u8) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `${u8.length}:${h}`;
});

// 디스크 문서의 표 제목(표가 든 본문 문단의 글자)
function heading(): string {
  const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC))));
  try {
    return doc.getTextRange(0, TP, 0, doc.getParagraphLength(0, TP));
  } finally {
    doc.free();
  }
}

// 디스크 문서의 표 칸 글자 (칸의 모든 문단)
function cellText(cell: number): string {
  const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC))));
  try {
    const n = doc.getCellParagraphCount(0, TP, 0, cell);
    return Array.from({ length: n }, (_, i) => doc.getTextInCell(0, TP, 0, cell, i, 0, doc.getCellParagraphLength(0, TP, 0, cell, i))).join('\n');
  } finally {
    doc.free();
  }
}

test.beforeAll(() => { if (SOURCE && existsSync(SOURCE)) copyFileSync(SOURCE, join(E2E_DOCS, '공유', DOC)); });
test.afterAll(() => rmSync(join(E2E_DOCS, '공유', DOC), { force: true }));

test('실제 주간업무보고서: 한 표의 다른 칸을 같은 쪽·다른 쪽에서 동시에 고치고, 같은 칸은 막힌다', async ({ page: master, browser }) => {
  test.setTimeout(300_000);
  const sourceBefore = readFileSync(SOURCE);
  const temp = await addEditor(master, 'realdoc', '실제회원');
  await master.goto('/');
  await ready(master);
  await openShared(master, true);
  const member = await memberPage(browser, 'realdoc', temp);
  await openShared(member, false);

  // 1) 같은 쪽(8쪽)의 다른 칸: 마스터 칸 6, 회원 칸 7. 칸 안에서 줄도 나눈다
  await caretToCell(master, 6);
  await caretToCell(member, 7);
  await master.waitForTimeout(700);
  await Promise.all([
    (async () => { await master.keyboard.type('마스터같은쪽'); await master.keyboard.press('Enter'); await master.keyboard.type('줄나눔'); })(),
    (async () => { await member.keyboard.type('회원같은쪽'); })(),
  ]);
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 20_000 }).toBe(true);
  await expect(member.locator('#message')).not.toContainText('고치고 있는');
  await expect(master.locator('#message')).not.toContainText('고치고 있는');

  // 2) 다른 쪽(9쪽)의 칸: 회원이 칸 15로 옮겨 치는 동안 마스터는 칸 6에서 계속 친다
  await caretToCell(member, 15);
  await member.waitForTimeout(700);
  await Promise.all([master.keyboard.type('계속'), member.keyboard.type('회원다른쪽')]);
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 20_000 }).toBe(true);

  // 3) 표 제목('3.2. 클라우드 네이티브 개발')은 표와 한 문단이지만 본문 글자라 칸과 함께 고친다
  await studio(master).evaluate((p) => (window as any).rhwpStudio.moveCaret({ sectionIndex: 0, paragraphIndex: p, charOffset: 4 }), TP);
  await master.waitForTimeout(600);
  await Promise.all([master.keyboard.type('제목'), member.keyboard.type('동시')]);
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 20_000 }).toBe(true);
  await expect(member.locator('#message')).not.toContainText('고치고 있는');
  await expect(master.locator('#message')).not.toContainText('고치고 있는');
  await caretToCell(master, 6);
  await master.waitForTimeout(600);

  // 4) 같은 칸은 막힌다: 회원이 마스터가 있는 칸 6으로 가서 친다
  await caretToCell(member, 6);
  await member.waitForTimeout(500);
  await member.keyboard.type('막힘');
  await expect(member.locator('#message')).toContainText('마스터님이 고치고 있는 칸입니다');

  // 대표(마스터) 화면이 저장하면 디스크의 각 칸에 들어 있다. 원본 파일은 그대로다
  await expect.poll(() => {
    const c6 = cellText(6);
    return c6.includes('마스터같은쪽') && c6.includes('줄나눔계속') && cellText(7).includes('회원같은쪽') && cellText(15).includes('회원다른쪽동시') && heading().includes('제목');
  }, { timeout: 30_000 }).toBe(true);
  expect(cellText(6)).not.toContain('막힘');
  expect(readFileSync(SOURCE).equals(sourceBefore)).toBe(true);
  // 쪽 수는 한컴 기준 11쪽에서 크게 바뀌지 않았다(칸에 한 줄 늘었을 뿐)
  const pages = await studio(master).evaluate(() => (window as any).rhwpStudio.changeState() && document.querySelectorAll('#scroll-content canvas').length);
  console.log(`실제 문서 확인 끝: 칸 6='${cellText(6).replace(/\n/g, '⏎')}', 칸 7='${cellText(7)}', 칸 15='${cellText(15).slice(-20)}', 그려진 쪽 ${pages}`);
  await member.context().close();
});
