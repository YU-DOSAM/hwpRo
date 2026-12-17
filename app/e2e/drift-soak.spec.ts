// 섞어 편집하는 동안 보는 쪽이 어긋나는지(driftCount) 오래 돌려 본다. HWPRO_SOAK_MIN(분)을 줄 때만 돈다.
// HWPRO_SOAK_STEP=1 이면 동작마다 두 창의 문서를 비교해 처음 갈라진 편집 기록과 두 문서를 임시 폴더에 남긴다
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';
import { loadEngine } from '../server/src/engine.ts';

const DOC = '섞어편집.hwp';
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
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

test.afterAll(() => rmSync(join(E2E_DOCS, '공유', DOC), { force: true }));

// 같은 순서가 다시 나오도록 정해진 씨앗의 난수
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

test('섞어 편집 soak: 보는 쪽 어긋남', async ({ page: master, browser }) => {
  test.skip(!process.env.HWPRO_SOAK_MIN, '오래 걸려 HWPRO_SOAK_MIN 을 줄 때만 돈다');
  const minutes = Number(process.env.HWPRO_SOAK_MIN);
  test.setTimeout((minutes * 60 + 120) * 1000);
  copyFileSync(new URL(`../fixtures/samples/${process.env.HWPRO_SOAK_DOC ?? 'biz_plan.hwp'}`, import.meta.url), join(E2E_DOCS, '공유', DOC));
  const temp = await addEditor(master, 'soak', '섞어보기');
  await master.goto('/');
  await ready(master);
  await openShared(master, true);
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved');
  const member = await memberPage(browser, 'soak', temp);
  await openShared(member, false);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'shared');
  const warns: string[] = [];
  member.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') warns.push(m.text()); });
  master.on('console', (m) => { if (m.type() === 'error') warns.push(`[master] ${m.text()}`); });

  const step = process.env.HWPRO_SOAK_STEP === '1';
  const sent: string[] = [];
  let goodSent = 0;
  master.on('request', (q) => {
    if (q.method() !== 'POST' || !/\/api\/live\/(ops|doc)/.test(q.url())) return;
    if (!q.url().includes('/ops')) writeFileSync(join(tmpdir(), `hwpro-drift-full-${sent.length}.hwp`), q.postDataBuffer() ?? Buffer.alloc(0));
    sent.push(q.url().includes('/ops') ? (q.postData() ?? '') : '[문서 전체]');
  });
  const studioOf = (page: Page) => page.frames().find((f) => f.url().includes('/studio/'))!;
  const snap = (page: Page) => studioOf(page).evaluate(() => {
    const u8 = (window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0]);
    let h = 2166136261;
    for (const x of u8) h = Math.imul(h ^ x, 16777619) >>> 0;
    return `${u8.length}:${h}`;
  });
  const bytes = async (page: Page) => new Uint8Array(await studioOf(page).evaluate(() => [...(window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0])]));
  // HWPRO_SOAK_ACTIONS=type,enter,… 로 동작을 고를 수 있다 (원인을 좁힐 때)
  const actions = process.env.HWPRO_SOAK_ACTIONS?.split(',') ?? ['type', 'type', 'type', 'enter', 'back', 'del', 'move', 'click', 'bold', 'undo', 'redo', 'select-del', 'pause'];
  const r = rng(Number(process.env.HWPRO_SOAK_SEED ?? 7));
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const box = (await master.locator('#editor iframe').boundingBox())!;
  const log: string[] = [];
  const end = Date.now() + minutes * 60_000;
  let lastDrift = '';
  while (Date.now() < end) {
    const action = pick(actions);
    log.push(action);
    switch (action) {
      case 'type': await master.keyboard.type(pick(['가나다', 'abc ', '협업 시험 ', '1234', '한글입력'])); break;
      case 'enter': await master.keyboard.press('Enter'); break;
      case 'back': await master.keyboard.press('Backspace'); break;
      case 'del': await master.keyboard.press('Delete'); break;
      case 'move': await master.keyboard.press(pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])); break;
      case 'click': await master.mouse.click(box.x + box.width * (0.3 + r() * 0.4), box.y + 200 + r() * 500); break;
      case 'bold': await master.keyboard.press('Control+b'); await master.keyboard.type('굵게'); await master.keyboard.press('Control+b'); break;
      case 'undo': await master.keyboard.press('Control+z'); break;
      case 'redo': await master.keyboard.press('Control+y'); break;
      case 'select-del': await master.keyboard.press('Shift+ArrowLeft'); await master.keyboard.press('Shift+ArrowLeft'); await master.keyboard.press('Backspace'); break;
      case 'pause': await master.waitForTimeout(500 + r() * 2500); break;
    }
    await master.waitForTimeout(50 + r() * 400);
    if (await master.locator('#btn-confirm').isVisible()) await master.locator('#btn-confirm').click();
    if (step) {
      // 동작마다: 보낸 기록이 다 도착할 때까지 기다렸다가 두 창의 문서를 같은 캐럿으로 내보내 비교한다
      await master.waitForTimeout(1_200);
      let prev = -1;
      for (let i = 0; i < 20; i++) {
        const rev = Number(await member.locator('body').getAttribute('data-live-rev'));
        if (rev === prev) break;
        prev = rev;
        await master.waitForTimeout(400);
      }
      const [a, b] = await Promise.all([snap(master), snap(member)]);
      if (a !== b) {
        console.log(`처음 갈라짐: 동작 ${log.length}번째 (${log.slice(-6).join(' ')}), liveRev ${prev}`);
        console.log(`그 사이 보낸 기록:\n${sent.slice(goodSent).map((s) => s.slice(0, 1500)).join('\n')}`);
        const [ba, bb] = await Promise.all([bytes(master), bytes(member)]);
        const E = loadEngine();
        const dump = (u8: Uint8Array) => {
          const d = new E.HwpDocument(u8);
          const out: string[] = [];
          for (let s = 0; s < d.getSectionCount(); s++) for (let p = 0; p < d.getParagraphCount(s); p++) {
            const len = d.getParagraphLength(s, p);
            out.push(`[${s}:${p}] len=${len} ctrls=${d.getControlTextPositions(s, p)} ${len ? d.getTextRange(s, p, 0, len) : ''}`);
          }
          d.free();
          return out;
        };
        const da = dump(ba);
        const db = dump(bb);
        for (let i = 0; i < Math.max(da.length, db.length); i++) if (da[i] !== db[i]) console.log(`문단 차이 ${i}\n 편집: ${da[i]}\n 보기: ${db[i]}`);
        writeFileSync(join(tmpdir(), 'hwpro-drift-master.hwp'), ba);
        writeFileSync(join(tmpdir(), 'hwpro-drift-member.hwp'), bb);
        writeFileSync(join(tmpdir(), 'hwpro-drift-ops.json'), JSON.stringify(sent));
        expect(a).toBe(b);
      }
      goodSent = sent.length;
    }
    const drift = await member.locator('body').getAttribute('data-drift-ops');
    if (drift && drift !== lastDrift) {
      lastDrift = drift;
      console.log(`[${new Date().toISOString().slice(14, 23)}] 어긋남 ${await member.locator('body').getAttribute('data-drift-count')}: 마지막 동작 ${log.slice(-15).join(' ')} | driftOps ${drift}`);
    }
  }
  await expect(master.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  await master.waitForTimeout(3_000);
  const count = await member.locator('body').getAttribute('data-drift-count');
  console.log(`동작 ${log.length}개, driftCount ${count}, driftChecked ${await member.locator('body').getAttribute('data-drift-checked')}, liveRev ${await member.locator('body').getAttribute('data-live-rev')}`);
  console.log(`경고: ${warns.slice(0, 20).join('\n')}`);
  expect(count).toBeNull();
});
