// 체크리스트의 [수동] 확인 항목 중 크롬 자동 조작으로 확인할 수 있는 것들 (2026-11-05):
// 85 편집기 안 새 문서·끌어 놓기, 87 한글 입력 조합, 88 hwpRo 안·웹페이지 복사·붙여넣기, 89 100쪽 넘는 문서 입력 지연,
// 93 편집기 저장(Ctrl+S)과 자동 저장, 272 큰 문서를 두 창으로, 309 세 명 접속자 표시,
// 69 묶음 개체 안 글상자 편집(2026-11-09)
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { loadEngine } from '../server/src/engine.ts';
import { E2E_DOCS, E2E_LAN_URL } from './workdir.ts';

const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const status = (page: Page) => page.locator('#status');
const disk = (path: string) => new Uint8Array(readFileSync(join(E2E_DOCS, path)));
const sample = (name: string) => new URL(`../fixtures/samples/${name}`, import.meta.url);

function search(bytes: Uint8Array, text: string): number {
  const d = new (loadEngine().HwpDocument)(bytes);
  const n = JSON.parse(d.searchAllText(text, false, true)).length;
  d.free();
  return n;
}
function pages(bytes: Uint8Array): number {
  const d = new (loadEngine().HwpDocument)(bytes);
  const n = d.pageCount();
  d.free();
  return n;
}

async function openDoc(page: Page, name: string, folder?: string) {
  await page.goto('/');
  await ready(page);
  if (folder) await page.locator('#files button.open', { hasText: folder }).click();
  await page.locator('#files button.open', { hasText: name }).click();
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(status(page)).not.toHaveAttribute('data-state', 'opening', { timeout: 60_000 });
}

// 본문 문단(첫 쪽 아래쪽)을 누른다. 위쪽(약 392px)은 견본마다 제목 표 칸이다
async function clickBody(page: Page, y = 560) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + y);
}
const studio = (page: Page) => page.frames().find((f) => f.url().includes('/studio/'))!;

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

const made: string[] = [];
const place = (name: string, from: URL | Uint8Array, folder = '') => {
  const path = folder ? join(folder, name) : name;
  if (from instanceof URL) copyFileSync(from, join(E2E_DOCS, path));
  else writeFileSync(join(E2E_DOCS, path), from);
  made.push(path);
  return path;
};
test.afterAll(() => { for (const p of made) rmSync(join(E2E_DOCS, p), { force: true }); });

test('85 편집기 안의 [새로 만들기]·끌어 놓기로 문서가 바뀌어도 목록에서 연 파일에 저장하지 않는다', async ({ page }) => {
  place('수동85.hwp', sample('footnote-01.hwp'));
  await openDoc(page, '수동85.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const before = disk('수동85.hwp');
  const frame = page.frameLocator('#editor iframe');
  await frame.locator('.menu-item[data-menu="file"]').click();
  await frame.locator('.md-item[data-cmd="file:new-doc"]').click();
  await expect(page.locator('#message')).toContainText('목록에서', { timeout: 15_000 });
  await clickBody(page, 300);
  await page.keyboard.type('새문서에입력');
  await page.waitForTimeout(4_000);
  expect(disk('수동85.hwp')).toEqual(before);
  console.log('85 새로 만들기: 안내 뜸, 목록 파일 그대로');

  // 끌어 놓기: 다시 목록에서 열고, 편집기에 다른 문서 파일을 끌어 놓는다
  await openDoc(page, '수동85.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const other = [...readFileSync(sample('hwp-img-001.hwp'))];
  await studio(page).evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'hwp-img-001.hwp'));
    document.getElementById('scroll-container')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, other);
  await page.waitForTimeout(2_000);
  const replaced = ((await page.locator('#message').textContent()) ?? '').includes('목록에서');
  await clickBody(page);
  await page.keyboard.type('끌어놓기뒤');
  await page.waitForTimeout(4_000);
  // 목록의 파일은 끌어 놓은 문서(1쪽)가 되지 않는다. 바뀌지 않았으면 입력은 원래 문서에 저장된다
  expect(pages(disk('수동85.hwp'))).toBe(6);
  if (replaced) expect(disk('수동85.hwp')).toEqual(before);
  else expect(search(disk('수동85.hwp'), '끌어놓기뒤')).toBe(1);
  console.log(`85 끌어 놓기: ${replaced ? '문서가 바뀌어 안내 뜸, 목록 파일 그대로' : '편집기가 문서 끌어 놓기를 무시(hwpRo 안), 입력은 원래 문서에 저장'}`);
});

test('87 한글 입력기 조합 중 자동 저장·창 전환·커서 이동이 있어도 글자가 빠지거나 겹치지 않는다', async ({ page, browser }) => {
  place('수동87.hwp', sample('footnote-01.hwp'));
  await openDoc(page, '수동87.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await clickBody(page);
  const cdp = await page.context().newCDPSession(page);
  const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  const commit = (text: string) => cdp.send('Input.insertText', { text });
  // 한: 조합 → 확정
  for (const t of ['ㅎ', '하', '한']) await compose(t);
  await commit('한');
  // 글: 조합 중에 3초 기다려 자동 저장 주기를 지난다
  for (const t of ['ㄱ', '그', '글']) await compose(t);
  await page.waitForTimeout(3_000);
  await commit('글');
  // 입: 조합 중에 다른 창으로 갔다가 돌아온다
  for (const t of ['ㅇ', '이', '입']) await compose(t);
  const other = await browser.newPage();
  await other.bringToFront();
  await other.waitForTimeout(800);
  await page.bringToFront();
  await commit('입');
  // 력: 조합 중에 오른쪽 화살표(커서 이동) → 조합이 확정된다
  for (const t of ['ㄹ', '려', '력']) await compose(t);
  await page.keyboard.press('ArrowRight');
  await other.close();
  await expect.poll(() => search(disk('수동87.hwp'), '한글입'), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(3_000);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  const saved = disk('수동87.hwp');
  const hits = { 한글입력: search(saved, '한글입력'), 한글입: search(saved, '한글입'), 자모: search(saved, 'ㅎ') + search(saved, 'ㄹ') };
  console.log('87 결과:', JSON.stringify(hits));
  expect(hits.한글입).toBe(1);
  expect(hits.자모).toBe(0);
  expect(hits.한글입력).toBe(1);
});

test('88 hwpRo 안 복사·붙여넣기와 웹페이지에서 복사한 HTML 붙여넣기', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  place('수동88.hwp', sample('footnote-01.hwp'));
  await openDoc(page, '수동88.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await clickBody(page);
  await page.keyboard.type('복사원본');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+v');
  // 상태가 아직 앞의 '저장됨'일 수 있어, 파일에 들어올 때까지 기다린다
  await expect.poll(() => search(disk('수동88.hwp'), '복사원본'), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(3_000);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  const inner = search(disk('수동88.hwp'), '복사원본');
  console.log(`88 hwpRo 안: '복사원본' ${inner}번`);
  expect(inner).toBe(2);

  // 웹페이지에서 복사한 HTML (굵은 글·목록·표)
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await studio(page).evaluate(() => {
    const html = '<html><body><!--StartFragment--><p>웹에서 <b>굵은웹글</b> 복사</p><ul><li>목록웹1</li></ul>'
      + '<table border="1"><tr><td>칸웹가</td><td>칸웹나</td></tr></table><!--EndFragment--></body></html>';
    const data = new DataTransfer();
    data.setData('text/html', html);
    data.setData('text/plain', '웹에서 굵은웹글 복사\n목록웹1\n칸웹가\t칸웹나');
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => search(disk('수동88.hwp'), '칸웹나'), { timeout: 20_000 }).toBe(1);
  const saved = disk('수동88.hwp');
  const d = new (loadEngine().HwpDocument)(saved);
  const hit = JSON.parse(d.searchAllText('굵은웹글', false, true))[0];
  const bold = JSON.parse(d.getCharPropertiesAt(hit.sec, hit.para, hit.charOffset)).bold;
  const table = JSON.parse(d.searchAllText('칸웹가', false, true))[0]?.cellContext !== undefined;
  d.free();
  console.log(`88 웹페이지: 굵은 글 ${bold ? '굵게' : '안 굵음'}, 표 칸 ${table ? '표 안' : '표 아님'}, 목록 글 ${search(saved, '목록웹1')}번`);
  expect([bold, table, search(saved, '목록웹1')]).toEqual([true, true, 1]);
});

test('89 100쪽이 넘는 문서에서도 입력 지연이 작다', async ({ page }) => {
  // 46쪽 견본(표·그림 포함)의 본문을 두 번 더 이어 붙여 137쪽 문서를 만든다
  const E = loadEngine();
  const d = new E.HwpDocument(new Uint8Array(readFileSync(sample('SO-SUEOP.hwp'))));
  const last = d.getParagraphCount(0) - 1;
  d.copySelection(0, 0, 0, last, d.getParagraphLength(0, last));
  for (let i = 0; i < 2; i++) { const m = d.getParagraphCount(0) - 1; d.pasteInternal(0, m, d.getParagraphLength(0, m)); }
  const big = d.exportHwp();
  d.free();
  place('수동89.hwp', big);
  expect(pages(big)).toBeGreaterThan(100);
  await openDoc(page, '수동89.hwp');
  await clickBody(page);
  // 한 글자씩 쳐서 편집기가 받은 뒤 화면을 다시 그릴 때까지의 시간을 잰다 (키 → 다음 그리기)
  const times: number[] = [];
  for (const ch of '대용량문서입력지연시험abcdefghij') {
    const t0 = Date.now();
    await page.keyboard.type(ch);
    await studio(page).evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    times.push(Date.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p90 = times[Math.floor(times.length * 0.9)];
  console.log(`89 ${pages(big)}쪽: 글자당 가운데값 ${median}ms, 90% ${p90}ms, 가장 김 ${times[times.length - 1]}ms`);
  expect(median).toBeLessThan(150);
  // 다 치는 데 1초가 안 걸리면 상태가 아직 치기 전의 '저장됨'일 수 있어, 파일에 들어올 때까지 기다린다
  await expect.poll(() => search(disk('수동89.hwp'), '대용량문서입력지연시험'), { timeout: 60_000 }).toBe(1);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 60_000 });
});

test('93 편집기의 저장(Ctrl+S)을 눌러도 hwpRo 자동 저장과 부딪히지 않는다', async ({ page }) => {
  place('수동93.hwp', sample('footnote-01.hwp'));
  await openDoc(page, '수동93.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const seen: string[] = [];
  page.on('download', (d) => seen.push(`내려받기 ${d.suggestedFilename()}`));
  page.on('filechooser', () => seen.push('파일 고르기 창'));
  await clickBody(page);
  await page.keyboard.type('저장키앞');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(1_500);
  await page.keyboard.type('저장키뒤');
  await expect.poll(() => search(disk('수동93.hwp'), '저장키뒤'), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
  const saved = disk('수동93.hwp');
  console.log(`93 Ctrl+S 뒤: ${seen.join(', ') || '편집기 저장 동작 없음'} / 서버 저장본 '저장키앞' ${search(saved, '저장키앞')}번 '저장키뒤' ${search(saved, '저장키뒤')}번, 상태 '${await status(page).textContent()}'`);
  expect([search(saved, '저장키앞'), search(saved, '저장키뒤')]).toEqual([1, 1]);
});

test('69 묶음 개체 안 글상자 글자를 눌러 고치고, 화살표로 그 글상자 안에서 움직인다', async ({ page }) => {
  // 사용자 확인(2026-11-09): 한컴 제목('Ⅱ'·'시스템 현황')은 글상자들을 묶은 개체인데, hwpRo에서는 글자를 눌러도 고칠 수 없었다.
  // group-textbox.hwp: footnote-01 문단 3에 한컴 제목 모양 묶음(테두리 상자 + '시스템 현황' 글상자)을 붙여 저장한 견본
  place('수동69.hwp', sample('group-textbox.hwp'));
  await openDoc(page, '수동69.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const pageBox = (await page.frameLocator('#editor iframe').locator('#scroll-content canvas').first().boundingBox())!;
  const scale = pageBox.width / 793.7; // 쪽 너비(px)
  // '시스템 현황' 첫 글자 왼쪽 끝(엔진 글자 위치 364.1, 297.9, 높이 26.7)
  await page.mouse.click(pageBox.x + 366 * scale, pageBox.y + 311 * scale);
  await page.keyboard.type('가');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('나');
  // 찾기(searchAllText)는 묶음 안 글상자를 보지 않아, 첫 쪽에 그린 글상자 글자로 확인한다
  const groupText = (bytes: Uint8Array) => {
    const d = new (loadEngine().HwpDocument)(bytes);
    const runs = JSON.parse(d.getPageTextLayout(0)).runs as { text: string; parentParaIdx?: number }[];
    d.free();
    return runs.filter((r) => r.parentParaIdx === 2).map((r) => r.text).join(''); // 묶음이 놓인 본문 문단 3

  };
  await expect.poll(() => groupText(disk('수동69.hwp')), { timeout: 20_000 }).toBe('가시스나템 현황');
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
});

test('272 큰 문서(5MB, 50쪽)를 두 창으로 보며 고쳐도 빠르게 같게 반영된다', async ({ page: master, browser }) => {
  test.setTimeout(240_000);
  const doc = place('수동272.hwp', sample('issue7333-footer-picture.hwp'), '공유');
  void doc;
  const temp = await addEditor(master, 'big272', '큰문서회원');
  await openDoc(master, '수동272.hwp', '공유');
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 60_000 });
  const member = await memberPage(browser, 'big272', temp);
  await member.locator('#files button.open', { hasText: '수동272.hwp' }).click();
  await expect(member.locator('#doc-name')).toHaveText('수동272.hwp');
  await expect(status(member)).toHaveAttribute('data-state', 'shared', { timeout: 60_000 });
  const snap = (page: Page) => studio(page).evaluate(() => {
    const u8 = (window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0]);
    let h = 2166136261;
    for (const x of u8) h = Math.imul(h ^ x, 16777619) >>> 0;
    return `${u8.length}:${h}`;
  });
  const rev = async () => Number((await member.locator('body').getAttribute('data-live-rev')) ?? 0);
  await clickBody(master);
  const lat: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r0 = await rev();
    await master.keyboard.type(`큰문서${i}`);
    if (i % 2) await master.keyboard.press('Enter');
    const t0 = Date.now();
    await expect.poll(rev, { timeout: 15_000 }).toBeGreaterThan(r0);
    lat.push(Date.now() - t0);
  }
  await expect.poll(async () => (await snap(master)) === (await snap(member)), { timeout: 15_000 }).toBe(true);
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === String(await rev()), { timeout: 30_000 }).toBe(true);
  console.log(`272 반영(입력 멈춘 때부터) ${lat.join(', ')}ms, 두 창 바이트 일치, driftCount ${await member.locator('body').getAttribute('data-drift-count')}`);
  expect(await member.locator('body').getAttribute('data-drift-count')).toBeNull();
  expect(Math.max(...lat)).toBeLessThan(5_000);
  await member.context().close();
});

test('309 세 명이 같은 문서를 열면 모두에게 세 사람이 들어온 차례대로 보인다', async ({ page: master, browser }) => {
  place('수동309.hwp', sample('footnote-01.hwp'), '공유');
  const t1 = await addEditor(master, 'three1', '셋째하나');
  const t2 = await addEditor(master, 'three2', '셋째둘');
  await openDoc(master, '수동309.hwp', '공유');
  const a = await memberPage(browser, 'three1', t1);
  await a.locator('#files button.open', { hasText: '수동309.hwp' }).click();
  await expect(status(a)).toHaveAttribute('data-state', 'shared', { timeout: 30_000 });
  const b = await memberPage(browser, 'three2', t2);
  await b.locator('#files button.open', { hasText: '수동309.hwp' }).click();
  await expect(status(b)).toHaveAttribute('data-state', 'shared', { timeout: 30_000 });
  await clickBody(master); // 편집기를 누른 사람만 '편집'(커서를 알림). 열기만 한 사람은 '보기' (P4b 동시 편집)
  for (const p of [master, a, b]) {
    await expect(p.locator('#presence .name')).toHaveText(['마스터', '셋째하나', '셋째둘'], { timeout: 10_000 });
    await expect(p.locator('#presence .row.editing .name')).toHaveText(['마스터']);
    await expect(p.locator('#presence .state')).toHaveText(['편집', '보기', '보기']);
  }
  // 한 명이 나가면 모두에게서 빠진다
  await a.context().close();
  for (const p of [master, b]) await expect(p.locator('#presence .name')).toHaveText(['마스터', '셋째둘'], { timeout: 45_000 });
  console.log('309 세 명 접속자 표시와 나간 사람 빠짐 확인');
  await b.context().close();
});
