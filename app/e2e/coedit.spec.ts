// P4b 동시 편집 [328]: 마스터 창과 회원 창이 서로 다른 문단을 동시에 고쳐도 둘 다 남고, 두 화면과 디스크 저장본이 같다.
// 남이 고치는 문단은 입력이 막히고 이름표가 보인다
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Frame, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { loadEngine } from '../server/src/engine.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';

const DOC = '함께고치기.hwp';
const DOC_T = '함께고치기표.hwp'; // 쪽 전체가 큰 표 하나인 문서처럼: 표 하나(칸 12개)를 둘이 칸마다 고친다
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const studio = (page: Page): Frame => page.frames().find((f) => f.url().includes('/studio/'))!;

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

async function openShared(page: Page, inShared: boolean, name = DOC) {
  if (inShared) await page.locator('#files button.open', { hasText: '공유' }).click();
  await page.locator('#files button.open', { hasText: name }).click();
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

// 편집기를 한 번 눌러 초점을 준 뒤, 캐럿을 본문 문단 para 의 처음으로 옮긴다
async function caretTo(page: Page, para: number) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 300);
  await studio(page).evaluate((p) => (window as any).rhwpStudio.moveCaret({ sectionIndex: 0, paragraphIndex: p, charOffset: 0 }), para);
}

// 캐럿을 표(본문 문단 tp 의 첫 개체) 칸 cell 의 처음으로 옮긴다
async function caretToCell(page: Page, tp: number, cell: number) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 300);
  await studio(page).evaluate(([p, c]) => (window as any).rhwpStudio.moveCaret({
    sectionIndex: 0, paragraphIndex: 0, charOffset: 0, parentParaIndex: p, controlIndex: 0, cellIndex: c, cellParaIndex: 0,
    cellPath: [{ controlIndex: 0, cellIndex: c, cellParaIndex: 0 }],
  }), [tp, cell]);
}

// 두 화면의 문서가 같은지: 같은 캐럿으로 내보낸 바이트의 지문 (회원 주소는 http 라 crypto.subtle 이 없어 간단한 해시)
const fingerprint = (page: Page) => studio(page).evaluate(() => {
  const u8: Uint8Array = (window as any).rhwpStudio.exportForCheck('hwp', [0, 0, 0]);
  let h = 2166136261;
  for (const x of u8) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `${u8.length}:${h}`;
});

function docTexts(bytes: Uint8Array): string[] {
  const doc = new (loadEngine().HwpDocument)(bytes);
  const out = Array.from({ length: doc.getParagraphCount(0) }, (_, i) => doc.getTextRange(0, i, 0, doc.getParagraphLength(0, i)));
  doc.free();
  return out;
}

test.beforeAll(() => {
  const doc = loadEngine().HwpDocument.createEmpty();
  doc.createBlankDocument();
  for (let i = 0; i < 12; i++) {
    doc.insertText(0, i, 0, `문단${i}`);
    doc.splitParagraph(0, i, doc.getParagraphLength(0, i));
  }
  writeFileSync(join(E2E_DOCS, '공유', DOC), doc.exportHwp());
  doc.free();
});
test.beforeAll(() => {
  const doc = loadEngine().HwpDocument.createEmpty();
  doc.createBlankDocument();
  doc.insertText(0, 0, 0, '주간 보고');
  doc.splitParagraph(0, 0, doc.getParagraphLength(0, 0));
  doc.createTable(0, 1, 0, 3, 4);
  writeFileSync(join(E2E_DOCS, '공유', DOC_T), doc.exportHwp());
  doc.free();
});
test.afterAll(() => {
  rmSync(join(E2E_DOCS, '공유', DOC), { force: true });
  rmSync(join(E2E_DOCS, '공유', DOC_T), { force: true });
});

// 표가 든 본문 문단
function tableParaOf(bytes: Uint8Array): number {
  const doc = new (loadEngine().HwpDocument)(bytes);
  try {
    for (let p = 0; p < doc.getParagraphCount(0); p++) {
      try { doc.getTableDimensions(0, p, 0); return p; } catch { /* 표 없음 */ }
    }
    return -1;
  } finally {
    doc.free();
  }
}

// 디스크 문서의 표 칸 글자들 (표가 든 본문 문단을 찾아서)
function cellTexts(bytes: Uint8Array): string[] {
  const doc = new (loadEngine().HwpDocument)(bytes);
  try {
    for (let p = 0; p < doc.getParagraphCount(0); p++) {
      let n = 0;
      try { n = JSON.parse(doc.getTableDimensions(0, p, 0)).cellCount; } catch { continue; }
      return Array.from({ length: n }, (_, c) => doc.getTextInCell(0, p, 0, c, 0, 0, doc.getCellParagraphLength(0, p, 0, c, 0)));
    }
    return [];
  } finally {
    doc.free();
  }
}

test('두 사람이 서로 다른 문단을 동시에 고쳐도 둘 다 남고, 두 화면·저장본이 같다. 남이 고치는 문단은 막힌다', async ({ page: master, browser }) => {
  test.setTimeout(180_000);
  const temp = await addEditor(master, 'coedit', '공동회원');
  await master.goto('/');
  await ready(master);
  await openShared(master, true);
  const member = await memberPage(browser, 'coedit', temp);
  await openShared(member, false);
  // 둘 다 편집자로 함께 고친다(편집권 단추 없음). 저장은 마스터 화면이 한다
  await expect(master.locator('#status')).toHaveAttribute('data-state', /saved|dirty|saving/);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
  await expect(member.locator('#btn-request')).toHaveCount(0);

  // 마스터는 문단 2, 회원은 문단 8. 커서가 알려질 때까지 잠깐
  await caretTo(master, 2);
  await caretTo(member, 8);
  await master.waitForTimeout(600);
  // 동시에 친다. 회원은 문단도 나눈다(뒤 문단 번호가 바뀜)
  await Promise.all([
    (async () => { await master.keyboard.type('마스터글'); await master.keyboard.press('Enter'); await master.keyboard.type('마스터둘'); })(),
    (async () => { await member.keyboard.type('회원글'); await member.keyboard.press('Enter'); await member.keyboard.type('회원둘'); })(),
  ]);
  // 둘 다 같은 번호까지 반영되고 같은 문서가 된다
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 15_000 }).toBe(true);
  // 마스터 화면이 저장하면 디스크에도 둘 다 있다
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  await expect.poll(() => {
    const t = docTexts(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC)))).join('|');
    return t.includes('마스터글') && t.includes('마스터둘') && t.includes('회원글') && t.includes('회원둘');
  }, { timeout: 20_000 }).toBe(true);
  const onDisk = docTexts(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC))));
  expect(onDisk.indexOf('마스터글문단2')).toBeLessThan(onDisk.findIndex((t) => t.startsWith('회원글')));

  // 회원 화면에 마스터 이름표가 보인다
  await expect(studio(member).locator('.hwpro-peer', { hasText: '마스터' })).toBeVisible();

  // 회원이 마스터가 있는 문단으로 가서 치면 막히고 알림이 보인다
  const masterPara = await studio(master).evaluate(() => (window as any).rhwpStudio.caret().lo);
  await caretTo(member, masterPara);
  await member.waitForTimeout(400);
  await member.keyboard.type('막힘');
  await expect(member.locator('#message')).toContainText('님이 고치고 있는 문단입니다');
  await member.waitForTimeout(800);
  expect((await fingerprint(master)) === (await fingerprint(member))).toBe(true);
  const after = docTexts(await studio(member).evaluate(() => Array.from((window as any).rhwpStudio.exportForCheck('hwp', [0, 0, 0]) as Uint8Array)).then((a) => new Uint8Array(a)));
  expect(after.join('|')).not.toContain('막힘');
  await member.context().close();
});

test('같은 표의 서로 다른 칸은 동시에 고치고, 같은 칸은 막히며 이름표가 그 칸에 보인다 (사용자 보고 2026-11-25)', async ({ page: master, browser }) => {
  test.setTimeout(180_000);
  const temp = await addEditor(master, 'coedit2', '표회원');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC_T);
  const member = await memberPage(browser, 'coedit2', temp);
  await openShared(member, false, DOC_T);
  const tp = tableParaOf(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC_T))));
  // 마스터는 칸 1, 회원은 칸 6 (같은 표, 같은 본문 문단)
  await caretToCell(master, tp, 1);
  await caretToCell(member, tp, 6);
  await master.waitForTimeout(600);
  expect(await studio(master).evaluate(() => (window as any).rhwpStudio.caret())).toEqual({ sec: 0, lo: tp, hi: tp, cell: { ctrl: 0, cell: 1 } });
  await Promise.all([
    (async () => { await master.keyboard.type('마스터칸'); await master.keyboard.press('Enter'); await master.keyboard.type('둘째줄'); })(),
    (async () => { await member.keyboard.type('회원칸'); })(),
  ]);
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 15_000 }).toBe(true);
  await expect(member.locator('#message')).not.toContainText('고치고 있는');
  // 두 화면 모두 접속자 줄에서 둘 다 '편집'이다 (자기 줄 포함)
  for (const pg of [master, member]) await expect(pg.locator('#presence .state')).toHaveText(['편집', '편집'], { timeout: 5_000 });
  // 표가 든 문단의 본문 글자(표 제목 자리)는 그 표 칸과 함께 고친다: 마스터가 표 앞 본문에 치는 동안 회원은 칸 6에서 계속
  await caretTo(master, tp);
  await master.waitForTimeout(600);
  await Promise.all([master.keyboard.type('표제목'), member.keyboard.type('계속')]);
  await expect.poll(async () => (await fingerprint(master)) === (await fingerprint(member)), { timeout: 15_000 }).toBe(true);
  await expect(member.locator('#message')).not.toContainText('고치고 있는');
  await expect(master.locator('#message')).not.toContainText('고치고 있는');
  expect(docTexts(await studio(member).evaluate(() => Array.from((window as any).rhwpStudio.exportForCheck('hwp', [0, 0, 0]) as Uint8Array)).then((a) => new Uint8Array(a)))[tp]).toContain('표제목');
  await caretToCell(master, tp, 1);
  // 대표(마스터) 화면이 저장하면 디스크의 두 칸에 각각 들어 있다
  await expect.poll(() => {
    const cells = cellTexts(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC_T))));
    return cells[1]?.includes('마스터칸') && cells[6]?.includes('회원칸계속');
  }, { timeout: 20_000 }).toBe(true);
  // 회원 화면에 마스터 이름표가 마스터가 있는 칸에 보인다
  await expect(studio(member).locator('.hwpro-peer', { hasText: '마스터' })).toBeVisible();
  // 회원이 마스터가 있는 칸으로 가서 치면 막히고 '칸' 안내가 보인다
  await caretToCell(member, tp, 1);
  await member.waitForTimeout(400);
  await member.keyboard.type('막힘');
  await expect(member.locator('#message')).toContainText('마스터님이 고치고 있는 칸입니다');
  await member.waitForTimeout(800);
  expect((await fingerprint(master)) === (await fingerprint(member))).toBe(true);
  // 표 구조(줄 넣기)는 그 표에 남이 있으면 거절되고 되돌려진다: 회원이 칸에 있는 동안 마스터가 줄을 넣는다
  await caretToCell(member, tp, 6);
  await member.waitForTimeout(600);
  const before = await fingerprint(member);
  await studio(master).evaluate((p) => (window as any).rhwpStudio.applyOps([{ m: 'insertTableRow', a: [0, p, 0, 0, true] }]), tp);
  await expect(master.locator('#message')).toContainText('표회원님이 고치고 있는', { timeout: 5_000 });
  await expect.poll(async () => (await fingerprint(master)) === before, { timeout: 5_000 }).toBe(true); // 마스터 화면도 되돌아갔다
  await member.context().close();
});

