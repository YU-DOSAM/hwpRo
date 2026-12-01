// 저장 경합: 자동 저장이 문서를 내보낸 직후 입력이 끼어도 보는 쪽이 헛 어긋남을 감지하지 않는다 (큰 문서로 틈을 넓혀 되풀이)
import { copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';

const DOC = '저장경합.hwp';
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

test.afterAll(() => rmSync(join(E2E_DOCS, '공유', DOC), { force: true }));

test('저장하는 순간 입력이 끼어도 보는 쪽에 헛 어긋남이 없다', async ({ page: master, browser }) => {
  test.setTimeout(900_000); // 큰 문서를 CPU 8배 느리게 여러 번 저장한다. 바쁜 PC 에서는 한 번에 수십 초(2026-12-01)
  copyFileSync(new URL('../fixtures/samples/issue7333-footer-picture.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC));
  const temp = await addEditor(master, 'race', '경합회원');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC);
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 60_000 });
  const member = await memberPage(browser, 'race', temp);
  await openShared(member, false, DOC);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
  const box = (await master.locator('#editor iframe').boundingBox())!;
  await master.mouse.click(box.x + box.width / 2, box.y + 560);
  // '저장 중'은 아주 짧아 바깥에서 기다리면 놓친다. 페이지 안에서 상태 변화를 지켜본다
  await master.evaluate(() => {
    const w = window as unknown as { __saving: boolean };
    w.__saving = false;
    new MutationObserver(() => { if (document.getElementById('status')!.dataset.state === 'saving') w.__saving = true; })
      .observe(document.getElementById('status')!, { attributes: true, attributeFilter: ['data-state'] });
  });
  // 마스터 창의 CPU 를 느리게 해 '내보낸 뒤 ~ 기록 올리기 전' 틈을 넓힌다. 고치기 전 코드는 이 조건에서 15번 중 13번 헛 어긋남이 났다(2026-11-05)
  const cdp = await master.context().newCDPSession(master);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.HWPRO_RACE_CPU ?? 8) });
  const rounds = Number(process.env.HWPRO_RACE_ROUNDS ?? 8);
  for (let i = 0; i < rounds; i++) {
    await master.keyboard.type(`경합${i}`);
    // 자동 저장이 시작되는(저장 중) 순간 바로 한 글자를 더 친다 → 내보낸 뒤 기록을 올리기 전에 끼기를 노린다
    await master.evaluate(() => { (window as unknown as { __saving: boolean }).__saving = false; });
    // 지금 막 저장 중이어도 된다. 'raf' 로 지켜보면 회원 창이 앞에 있을 때 마스터 창의 화면 그리기가 멈춰 끝내 확인하지 못했다
    // (실패 때 상태는 '저장 중'이었다, 2026-12-01). 시간 간격으로 본다. 짧은 '저장 중'은 페이지 안 관찰자가 __saving 으로 남긴다
    // 큰 문서를 CPU 8배 느리게 저장하면 그동안 페이지가 바빠 확인 자체가 15초 넘게 밀렸다(바쁜 PC, 2026-12-01) → 60초
    await master.waitForFunction(() => (window as unknown as { __saving: boolean }).__saving || document.getElementById('status')!.dataset.state === 'saving', null, { polling: 50, timeout: 60_000 });
    await master.keyboard.type('x');
    await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 90_000 });
  }
  await master.waitForTimeout(3_000);
  const count = await member.locator('body').getAttribute('data-drift-count');
  console.log(`되풀이 ${rounds}번, 회원 driftCount ${count}, driftChecked ${await member.locator('body').getAttribute('data-drift-checked')}, liveRev ${await member.locator('body').getAttribute('data-live-rev')}`);
  expect(count).toBeNull();
});