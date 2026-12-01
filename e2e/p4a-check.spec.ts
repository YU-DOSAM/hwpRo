// P4a 수동 확인 항목(1 글자·2 문단·3 표·4 서식·7 되돌리기·8 그림 넣기·11 HML)을 두 창(마스터 편집·회원 보기)으로 사람처럼 조작해 확인한다.
// 단계마다 회원 창에 반영됐는지, 두 창의 문서가 바이트까지 같은지 본다. 5 그림 끌기·9 편집권 넘기기는 collab.spec.ts, 10 연결 끊김은 reconnect.spec.ts
import { copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';
import { loadEngine } from '../server/src/engine.ts';

const DOC = 'P4a확인.hwp';
const HML = 'P4a확인HML.hwp'; // 내용은 HML (실제 법제처 고시처럼 이름만 .hwp)
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP8z8Dwn4EIwDiqkL4KAQB5Ch/h1V1T2gAAAABJRU5ErkJggg==', 'base64');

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

async function openShared(page: Page, inShared: boolean, name: string) {
  if (inShared && !(await page.locator('#files button.open', { hasText: name }).count())) await page.locator('#files button.open', { hasText: '공유' }).click();
  await page.locator('#files button.open', { hasText: name }).click();
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

const studioOf = (page: Page) => page.frames().find((f) => f.url().includes('/studio/'))!;
// 같은 캐럿을 찍어 내보낸 바이트의 지문 (캐럿은 내보낼 때 문서에 찍힌다)
const snap = (page: Page) => studioOf(page).evaluate(() => {
  const u8 = (window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0]);
  let h = 2166136261;
  for (const x of u8) h = Math.imul(h ^ x, 16777619) >>> 0;
  return `${u8.length}:${h}`;
});
const liveRev = async (page: Page) => Number((await page.locator('body').getAttribute('data-live-rev')) ?? 0);

test.afterAll(() => {
  for (const n of [DOC, HML]) rmSync(join(E2E_DOCS, '공유', n), { force: true });
});

test('P4a 수동 확인 1·2·3·4·7·8·11: 마스터가 고치면 회원 창에 같게 반영되고 저장 뒤 어긋남 검사를 통과한다', async ({ page: master, browser }) => {
  test.setTimeout(300_000);
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC));
  copyFileSync(new URL('../fixtures/samples/hml-law-center-like.hml', import.meta.url), join(E2E_DOCS, '공유', HML));
  const temp = await addEditor(master, 'p4a', '확인회원');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC);
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved');
  const member = await memberPage(browser, 'p4a', temp);
  await openShared(member, false, DOC);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
  const warns: string[] = [];
  member.on('console', (m) => { if (/어긋|적용하지 못했/.test(m.text())) warns.push(m.text()); });

  const box = (await master.locator('#editor iframe').boundingBox())!;
  const body = () => master.mouse.click(box.x + box.width / 2, box.y + 560); // 본문 문단
  const titleCell = () => master.mouse.click(box.x + box.width / 2, box.y + 392); // 첫머리 표 칸
  const frame = master.frameLocator('#editor iframe');
  const results: string[] = [];
  // 고친 뒤 회원 창이 따라올 때까지 기다리고, 두 창의 문서가 같은지 본다
  const synced = async (label: string, from: number) => {
    const t0 = Date.now();
    await expect.poll(() => liveRev(member), { timeout: 10_000 }).not.toBe(from); // 문서를 바꿔 열면 번호가 1부터 다시 시작한다
    await expect.poll(async () => (await snap(master)) === (await snap(member)), { timeout: 10_000 }).toBe(true);
    results.push(`${label}: 반영·일치 (${Date.now() - t0}ms 안, liveRev ${await liveRev(member)})`);
  };

  await test.step('1 글자', async () => {
    const r = await liveRev(member);
    await body();
    await master.keyboard.type('글자확인 abc 123');
    await synced('1 글자', r);
  });
  await test.step('2 문단 나누기·합치기', async () => {
    let r = await liveRev(member);
    await master.keyboard.press('End');
    await master.keyboard.press('Enter');
    await master.keyboard.type('새문단');
    await synced('2 문단 나누기', r);
    r = await liveRev(member);
    await master.keyboard.press('Home');
    await master.keyboard.press('Backspace');
    await synced('2 문단 합치기', r);
  });
  await test.step('3 표: 기존 표 칸에 입력, 새 표 만들기와 칸 입력', async () => {
    let r = await liveRev(member);
    await titleCell();
    await master.keyboard.type('표칸입력');
    await synced('3 표 칸 입력', r);
    r = await liveRev(member);
    await body();
    await master.keyboard.press('End');
    await master.keyboard.press('Enter');
    await frame.locator('.menu-item[data-menu="table"]').click();
    await frame.locator('.md-item[data-cmd="table:create"]').click();
    await frame.getByText('표 만들기...').click(); // 격자 판 아래 → 상세 대화상자
    await frame.locator('.dialog-btn-primary', { hasText: '만들기' }).click();
    await master.keyboard.type('새표칸');
    await master.keyboard.press('Tab');
    await master.keyboard.type('둘째칸');
    await synced('3 새 표 만들기·칸 입력', r);
  });
  await test.step('4 서식: 진하게·기울임', async () => {
    const r = await liveRev(member);
    await titleCell();
    await master.keyboard.press('End');
    await master.keyboard.type('서식글');
    for (let i = 0; i < 3; i++) await master.keyboard.press('Shift+ArrowLeft');
    await master.keyboard.press('Control+b');
    await master.keyboard.press('Control+i');
    await synced('4 서식', r);
  });
  await test.step('7 되돌리기·다시 하기', async () => {
    let r = await liveRev(member);
    await body();
    await master.keyboard.press('End');
    await master.keyboard.type('되돌릴글');
    await synced('7 입력', r);
    r = await liveRev(member);
    await master.keyboard.press('Control+z');
    await synced('7 되돌리기', r);
    r = await liveRev(member);
    await master.keyboard.press('Control+y');
    await synced('7 다시 하기', r);
  });
  await test.step('8 그림 넣기 (입력 › 그림)', async () => {
    const r = await liveRev(member);
    await body();
    await frame.locator('.menu-item[data-menu="insert"]').click();
    const chooser = master.waitForEvent('filechooser');
    await frame.locator('.md-item[data-cmd="insert:image"]').click();
    await (await chooser).setFiles({ name: '점.png', mimeType: 'image/png', buffer: PNG });
    await master.waitForTimeout(500);
    await master.mouse.click(box.x + box.width / 2, box.y + 620); // 넣을 자리
    await synced('8 그림 넣기', r);
  });
  await test.step('저장 뒤 어긋남 검사', async () => {
    await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
    await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === String(await liveRev(member)), { timeout: 15_000 }).toBe(true);
    // 어긋났으면 그 전에 적용한 편집 종류를 함께 남긴다(CI 에서만 가끔 나는 경우 원인을 보려고)
    const ops = await member.locator('body').getAttribute('data-drift-ops');
    expect(await member.locator('body').getAttribute('data-drift-count'), `어긋남 직전 편집: ${ops}`).toBeNull();
    // 새 표 1개와 그림 1개가 저장 파일에 들어갔다 (본문 문단의 개체 수)
    const objects = (u8: Uint8Array) => {
      const d = new (loadEngine().HwpDocument)(u8);
      let n = 0;
      for (let q = 0; q < d.getParagraphCount(0); q++) n += JSON.parse(d.getControlTextPositions(0, q)).length;
      d.free();
      return n;
    };
    const added = objects(new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC)))) - objects(new Uint8Array(readFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url))));
    expect(added).toBe(2);
    results.push(`저장 파일에 새 표·그림 들어감 (개체 +${added})`);
    results.push(`저장 뒤 어긋남 검사 통과 (driftChecked ${await member.locator('body').getAttribute('data-drift-checked')}, driftCount 없음)`);
  });
  await test.step('11 HML', async () => {
    await openShared(master, true, HML);
    await expect(master.locator('#status')).not.toHaveAttribute('data-state', 'opening');
    await openShared(member, false, HML);
    // HML 원본은 같은 편집 기록도 결과가 달라 함께 고치지 않는다: 대표(마스터)만 고치고 회원은 보기 전용
    await expect(member.locator('#status')).toHaveAttribute('data-state', 'watching');
    const r = await liveRev(member);
    await body();
    await master.keyboard.type('HML입력');
    // HML 은 문서 전체로 보내고, 원본으로 연 쪽과 사본으로 연 쪽의 줄 배치가 달라 바이트는 비교하지 않는다(결정 노트 2026-11-03). 문단·글자가 같은지 본다
    const text = async (page: Page) => {
      const u8 = new Uint8Array(await studioOf(page).evaluate(() => [...(window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0])]));
      const d = new (loadEngine().HwpDocument)(u8);
      const out: string[] = [];
      for (let s = 0; s < d.getSectionCount(); s++) for (let q = 0; q < d.getParagraphCount(s); q++) out.push(d.getTextRange(s, q, 0, d.getParagraphLength(s, q)));
      d.free();
      return out.join('\n');
    };
    const t0 = Date.now();
    await expect.poll(() => liveRev(member), { timeout: 10_000 }).not.toBe(r);
    await expect.poll(async () => (await text(master)) === (await text(member)) && (await text(member)).includes('HML입력'), { timeout: 10_000 }).toBe(true);
    results.push(`11 HML 입력: 반영·문단과 글자 일치 (${Date.now() - t0}ms 안, 바이트 비교는 하지 않음)`);
    await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
    results.push(`11 HML 저장됨 (상태 '${await master.locator('#status').textContent()}')`);
  });
  console.log(results.join('\n'));
  console.log(`회원 창 경고: ${warns.join(' | ') || '없음'}`);
  expect(warns).toEqual([]);
});
