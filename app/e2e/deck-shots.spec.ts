// 소개서(pptx)에 넣을 실사용 화면을 찍는다. 평소 E2E 에서는 건너뛰고 HWPRO_DECK_SHOTS=1 일 때만 돈다.
// 샘플 문서는 공개 저장소에 두지 않는다: HWPRO_DECK_DOCS(문서가 든 폴더)를 공유 폴더로 복사하고, 그림은 HWPRO_DECK_OUT 에 쓴다
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';

test.skip(!process.env.HWPRO_DECK_SHOTS, '소개서 그림은 HWPRO_DECK_SHOTS=1 로만 만든다');

const SRC = process.env.HWPRO_DECK_DOCS ?? '';
const OUT = process.env.HWPRO_DECK_OUT ?? '';
const DOC = process.env.HWPRO_DECK_DOC ?? '';
const LOOK = !!process.env.HWPRO_DECK_LOOK; // 문서 쪽마다 훑어보는 그림도 찍는다
const VIEW = { width: 1440, height: 900 };
test.use({ viewport: VIEW, deviceScaleFactor: 2, actionTimeout: 20_000 });

const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};

/** 이 PC 의 IP·PC 이름·시험 포트를 예시 값으로 바꾼다(글자만) */
async function scrub(page: Page) {
  const ips = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a!.address);
  await page.evaluate(({ ips, host }) => {
    const swap = (s: string) => {
      for (const ip of ips) s = s.split(ip).join('192.168.0.10');
      return s.split(host).join('SERVER-PC').replace(/:4181\b/g, ':8788').replace(/:4180\b/g, ':8787');
    };
    const it = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = it.nextNode(); n; n = it.nextNode()) n.nodeValue = swap(n.nodeValue ?? '');
    for (const el of document.querySelectorAll<HTMLInputElement>('input')) el.value = swap(el.value);
  }, { ips, host: hostname() });
}

async function openDoc(page: Page, name: string) {
  if (!(await page.locator('#files button.open', { hasText: name }).count())) await page.locator('#files li.dir', { hasText: '공유' }).locator('button.open').click();
  await page.locator('#files button.open', { hasText: name }).click();
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

async function addMember(page: Page, id: string, name: string, role: '편집자' | '열람자', issued?: string) {
  const form = page.locator('#form-add');
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('성명').fill(name);
  await form.getByLabel('권한').selectOption({ label: role });
  await form.getByRole('button', { name: '추가' }).click();
  await expect(page.locator('#issued-text')).toContainText('임시 비밀번호:');
  const pw = /임시 비밀번호: (\S+)/.exec((await page.locator('#issued-text').textContent())!)![1];
  if (issued) {
    // 임시 비밀번호는 가리고 찍는다
    await page.evaluate(() => {
      const t = document.getElementById('issued-text')!;
      t.textContent = (t.textContent ?? '').replace(/임시 비밀번호: \S+/, '임시 비밀번호: ••••••••••');
    });
    await scrub(page);
    await page.waitForTimeout(300);
    await page.locator('#issued').screenshot({ path: join(OUT, `${issued}.png`) });
  }
  await page.locator('#btn-issued-close').click();
  return pw;
}

/** 회원으로 로그인한다(처음 로그인이면 비밀번호를 바꾼다) */
async function member(browser: Browser, id: string, pw: string) {
  const ctx = await browser.newContext({ baseURL: E2E_LAN_URL, storageState: { cookies: [], origins: [] }, viewport: VIEW, deviceScaleFactor: 2 });
  const m = await ctx.newPage();
  await m.goto('/');
  await m.locator('#form-login').getByLabel('아이디').fill(id);
  await m.locator('#form-login').getByLabel('비밀번호').fill(pw);
  await m.locator('#form-login').getByRole('button', { name: '로그인' }).click();
  await m.locator('#form-change').getByLabel('새 비밀번호 (8자 이상)').fill(`${id}-pass-123`);
  await m.locator('#form-change').getByLabel('새 비밀번호 확인').fill(`${id}-pass-123`);
  await m.locator('#form-change').getByRole('button', { name: '바꾸기' }).click();
  await ready(m);
  return m;
}

/** 표지 표의 칸(화면 좌표)을 눌러 그 칸 글을 새 글로 바꾼다 */
async function retype(page: Page, x: number, y: number, text: string) {
  await page.mouse.click(x, y);
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.type(text, { delay: 30 });
}

test('소개서 그림', async ({ page, browser }) => {
  test.setTimeout(900_000);
  mkdirSync(OUT, { recursive: true });
  // 공유 폴더에는 샘플 문서만 둔다(시험용 문서는 치운다)
  const shared = join(E2E_DOCS, '공유');
  for (const f of readdirSync(shared)) rmSync(join(shared, f), { recursive: true, force: true });
  for (const f of readdirSync(SRC)) cpSync(join(SRC, f), join(shared, f));

  if (LOOK) await test.step('문서 쪽마다 훑어보기', async () => {
    await page.goto('/');
    await ready(page);
    await openDoc(page, DOC);
    const ed = (await page.locator('#editor iframe').boundingBox())!;
    await page.mouse.move(ed.x + ed.width / 2, ed.y + ed.height / 2);
    await page.mouse.wheel(0, 2300);
    for (let i = 3; i <= 9; i++) {
      await page.mouse.wheel(0, 1150);
      await page.waitForTimeout(800);
      await shot(page, `look-p${i}`);
    }
  });

  // 회원: 편집자 둘, 열람자 하나
  let pwKim = '', pwLee = '', pwPark = '';
  await test.step('회원 관리', async () => {
    await page.goto('/admin.html');
    await ready(page);
    pwKim = await addMember(page, 'minsu', '김민수', '편집자', 'issued');
    pwLee = await addMember(page, 'jieun', '이지은', '편집자');
    pwPark = await addMember(page, 'jungho', '박정호', '열람자');
    await scrub(page);
    await shot(page, 'admin');
  });

  await test.step('회원 로그인 화면', async () => {
    const ctx = await browser.newContext({ baseURL: E2E_LAN_URL, storageState: { cookies: [], origins: [] }, viewport: VIEW, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.goto('/');
    await expect(p.locator('#form-login')).toBeVisible();
    await scrub(p);
    await shot(p, 'login');
    await ctx.close();
  });

  await test.step('처음 화면(문서 목록)', async () => {
    await page.goto('/');
    await ready(page);
    const dir = page.locator('#files li.dir', { hasText: '공유' }).locator('button.open');
    if (await dir.count()) await dir.click();
    await expect(page.locator('#files button.open', { hasText: DOC })).toBeVisible();
    await shot(page, 'start');
  });

  await test.step('함께 고치기', async () => {
    await openDoc(page, DOC);
    await shot(page, 'master-open');
    // 마스터는 보고일자, 김민수는 사업책임자를 고친다(표지 표의 다른 칸). 이름표가 글자를 가리지 않게 짧은 칸을 쓴다
    await retype(page, 1206, 654, '2025년  08월  01일');
    const kim = await member(browser, 'minsu', pwKim);
    await openDoc(kim, DOC);
    await retype(kim, 1206, 694, '김민수  PM');
    await expect(kim.locator('#presence .row')).toHaveCount(2, { timeout: 10_000 });
    await expect(kim.frameLocator('#editor iframe').locator('.hwpro-peer').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.frameLocator('#editor iframe').locator('.hwpro-peer').first()).toBeVisible({ timeout: 10_000 });
    await kim.waitForTimeout(1500);
    await shot(kim, 'coedit-member');
    await shot(page, 'coedit-master');
    // 이지은도 들어와 본다(세 사람)
    const lee = await member(browser, 'jieun', pwLee);
    await openDoc(lee, DOC);
    await expect(page.locator('#presence .row')).toHaveCount(3, { timeout: 10_000 });
    await page.waitForTimeout(1200);
    await shot(page, 'coedit-three');
    // 김민수가 마스터가 고치는 칸을 고치려 하면 막힌다
    await kim.mouse.click(1289, 654); // 글 끝을 눌러 커서가 글자 사이에 끼지 않게
    await kim.keyboard.type('가');
    await expect(kim.locator('#toasts .toast', { hasText: '고치고 있는' })).toBeVisible({ timeout: 10_000 });
    await shot(kim, 'locked');
    await lee.context().close();
    await kim.context().close();
  });

  await test.step('열람자', async () => {
    const park = await member(browser, 'jungho', pwPark);
    await openDoc(park, DOC);
    await shot(park, 'viewer');
    await park.context().close();
  });

  await test.step('끌어다 놓기', async () => {
    await page.locator('#btn-close-doc').click().catch(() => {});
    await expect(page.locator('#placeholder')).toBeVisible();
    await shot(page, 'home');
    const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'a.hwp')); return d; });
    await page.dispatchEvent('#files', 'dragenter', { dataTransfer: dt });
    await expect(page.locator('#drop-hint')).toBeVisible();
    await shot(page, 'drop');
    await page.dispatchEvent('#drop-hint', 'dragleave', { dataTransfer: dt });
  });
});
