// 회원 PC의 연결이 실제로 10초 끊겼다가 돌아오면 놓친 편집을 따라잡고 저장본과 지문이 맞는다 (P4a 수동 확인 10번).
// 브라우저 오프라인 흉내(setOffline)는 이미 열린 알림 연결을 끊지 못해, 회원과 서버 사이에 중계(e2e/relay.ts)를 두고 연결을 끊는다
import { copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';
import { createRelay } from './relay.ts';

// 회원과 서버 사이의 중계 (e2e/relay.ts)
const relay = createRelay(E2E_LAN_URL, 4190);
const RELAY_URL = relay.url;

const DOC = '오프라인.hwp';
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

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
  const context = await browser.newContext({ baseURL: RELAY_URL, storageState: { cookies: [], origins: [] }, viewport: { width: 1400, height: 900 } });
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
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

test.beforeAll(() => relay.start());
test.afterAll(() => { relay.close(); rmSync(join(E2E_DOCS, '공유', DOC), { force: true }); });

test('회원 연결이 10초 끊겼다가 돌아오면 놓친 편집을 따라잡고 저장본과 지문이 맞는다', async ({ page: master, browser }) => {
  test.setTimeout(180_000);
  copyFileSync(new URL('../fixtures/samples/biz_plan.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC));
  const temp = await addEditor(master, 'off10', '끊김시험');
  await master.goto('/');
  await ready(master);
  await openShared(master, true);
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved');
  const member = await memberPage(browser, 'off10', temp);
  await openShared(member, false);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
  const box = (await master.locator('#editor iframe').boundingBox())!;
  await master.mouse.click(box.x + box.width / 2, box.y + 392);
  await master.keyboard.type('끊기전');
  await master.waitForTimeout(1_500); // 느린 PC 에서는 글자가 두 번에 나뉘어 간다. 다 간 뒤에 끊는다
  await expect.poll(async () => Number(await member.locator('body').getAttribute('data-live-rev')), { timeout: 5_000 }).toBeGreaterThan(0);
  const revBefore = Number(await member.locator('body').getAttribute('data-live-rev'));
  relay.cut();
  const t0 = Date.now();
  for (const w of ['끊긴동안하나', ' 둘', ' 셋']) { await master.keyboard.type(w); await master.keyboard.press('Enter'); await master.waitForTimeout(2_500); }
  await master.waitForTimeout(Math.max(0, 10_000 - (Date.now() - t0)));
  expect(Number(await member.locator('body').getAttribute('data-live-rev'))).toBe(revBefore); // 끊긴 동안에는 받지 못했다
  relay.restore();
  const t1 = Date.now();
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  await expect.poll(async () => Number(await member.locator('body').getAttribute('data-live-rev')), { timeout: 30_000 }).toBeGreaterThan(revBefore);
  await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === (await member.locator('body').getAttribute('data-live-rev')), { timeout: 30_000 }).toBe(true);
  console.log(`다시 연결 후 따라잡아 지문 일치까지 ${Date.now() - t1}ms, liveRev ${await member.locator('body').getAttribute('data-live-rev')}, driftCount ${await member.locator('body').getAttribute('data-drift-count')}`);
  expect(await member.locator('body').getAttribute('data-drift-count')).toBeNull();
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
});