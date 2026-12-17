// 협업(P4b 동시 편집): 두 브라우저(마스터 PC와 회원 PC 역할)로 함께 고치기와 실시간 반영을 확인한다.
// 2초 안 반영, 같은 문단 막힘, 어긋나면 스스로 맞춤, 연결이 끊겼다 이어지면 따라잡기, 대표가 나가면 이어받기, 열람자 읽기 전용
import { copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { loadEngine } from '../server/src/engine.ts';
import { E2E_DOCS, E2E_LAN_URL, E2E_PORT } from './workdir.ts';
import { createRelay } from './relay.ts';

// 첫 시험의 마스터 창은 중계를 거쳐 들어와, '연결이 끊긴 사이' 부분에서 연결을 실제로 끊는다 (setOffline 은 열린 알림 연결을 못 끊는다)
const masterRelay = createRelay(`http://127.0.0.1:${E2E_PORT}`, 4191);
test.beforeAll(() => masterRelay.start());
test.afterAll(() => masterRelay.close());

const DOC = '협업.hwp';
const DOC2 = '요청.hwp';
const DOC3 = '그림보기.hwp';
const DOC4 = '그림끌기.hwp';
const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const status = (page: Page) => page.locator('#status');
const disk = () => new Uint8Array(readFileSync(join(E2E_DOCS, '공유', DOC)));

function contains(bytes: Uint8Array, text: string): boolean {
  const doc = new (loadEngine().HwpDocument)(bytes);
  const hits = JSON.parse(doc.searchAllText(text, false, true));
  doc.free();
  return hits.length > 0;
}

// 첫 쪽 본문 위쪽을 눌러 커서를 둔 뒤 입력한다 (shell.spec.ts와 같은 자리)
async function type(page: Page, text: string) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 392);
  await page.keyboard.type(text);
}

async function addEditor(page: Page, id: string, name: string, role: '편집자' | '열람자' = '편집자') {
  await page.goto('/admin.html');
  await ready(page);
  const form = page.locator('#form-add');
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('성명').fill(name);
  await form.getByLabel('권한').selectOption({ label: role });
  await form.getByRole('button', { name: '추가' }).click();
  await expect(page.locator('#issued-text')).toContainText('임시 비밀번호:');
  return /임시 비밀번호: (\S+)/.exec((await page.locator('#issued-text').textContent())!)![1];
}

// 회원 출입구로 들어와 첫 비밀번호를 바꾼다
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
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 }); // 다 열릴 때까지
}

// 다른 시험이 보는 공유 폴더 목록이 바뀌지 않도록 만든 문서를 지운다
test.afterAll(() => {
  for (const name of [DOC, DOC2, DOC3, DOC4]) rmSync(join(E2E_DOCS, '공유', name), { force: true });
});

const liveRev = async (page: Page) => Number((await page.locator('body').getAttribute('data-live-rev')) ?? 0);

// 편집기 엔진에서 내보낸 문서(같은 캐럿)에 글자가 있는가 / 두 화면이 같은 문서인가
const exported = (page: Page) => page.frames().find((f) => f.url().includes('/studio/'))!
  .evaluate(() => Array.from((window as unknown as { rhwpStudio: { exportForCheck(f: string, c: number[]): Uint8Array } }).rhwpStudio.exportForCheck('hwp', [0, 0, 0])))
  .then((a) => new Uint8Array(a));
const has = async (page: Page, text: string) => contains(await exported(page), text);
const caretPara = (page: Page) => page.frames().find((f) => f.url().includes('/studio/'))!
  .evaluate(() => (window as unknown as { rhwpStudio: { caret(): { lo: number } | null } }).rhwpStudio.caret()?.lo ?? -1);
// 편집기에 초점을 주고 캐럿을 본문 문단 para 처음으로
async function caretTo(page: Page, para: number) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 300);
  await page.frames().find((f) => f.url().includes('/studio/'))!
    .evaluate((p) => (window as unknown as { rhwpStudio: { moveCaret(pos: unknown): void } }).rhwpStudio.moveCaret({ sectionIndex: 0, paragraphIndex: p, charOffset: 0 }), para);
}

test('함께 편집: 2초 안 반영·깜빡임 없음·기록만 오감·저장본과 같음·어긋나면 스스로 맞춤·같은 문단 막힘·끊겼다 이어지면 따라잡기·대표가 나가면 이어받기', async ({ page: master, browser }) => {
  test.setTimeout(180_000);
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC));
  const temp = await addEditor(master, 'lim', '임협업');

  // 마스터가 먼저 연다 (중계를 거쳐). 마스터 화면이 저장 대표다
  await master.goto(`${masterRelay.url}/`);
  await ready(master);
  await openShared(master, true);
  await expect(status(master)).toHaveAttribute('data-state', 'saved');

  // 회원도 열면 바로 함께 고친다 (편집권 단추 없음). 저장은 마스터 화면이 한다
  const member = await memberPage(browser, 'lim', temp);
  await openShared(member, false);
  await expect(status(member)).toHaveAttribute('data-state', 'shared');
  await expect(status(member)).toHaveText('함께 편집 중');
  await expect(member.locator('#btn-request')).toHaveCount(0);
  // 접속자는 들어온 순서대로 한 사람 한 줄(이름 · 권한 · 상태). 아직 아무도 누르지 않아 둘 다 '보기'
  await expect(member.locator('#presence .name')).toHaveText(['마스터', '임협업']);
  await expect(member.locator('#presence .role')).toHaveText(['마스터', '편집자']);
  await expect(member.locator('#presence .state')).toHaveText(['보기', '보기']);

  // 마스터가 고친 내용이 2초 안에 회원 화면에 반영된다. 고치는 사람은 '편집'
  const before = await liveRev(member);
  await type(master, 'P3실시간');
  const t0 = Date.now();
  await expect.poll(() => liveRev(member), { timeout: 2_000 }).toBeGreaterThan(before);
  console.log(`실시간 반영: ${Date.now() - t0}ms`);
  await expect.poll(() => has(member, 'P3실시간'), { timeout: 2_000 }).toBe(true);
  await expect(member.locator('#presence .name')).toHaveText(['마스터', '임협업']);
  await expect(member.locator('#presence .row.editing .name')).toHaveText(['마스터']); // 고치는 사람은 얼굴에 초록 점(.editing)
  await expect(member.locator('#presence .state')).toHaveText(['편집', '보기']);
  await expect(member.locator('#presence .row.editing .where')).toHaveText(/^\d+쪽$/); // 편집 위치(쪽)
  // 문서 목록에도 고치고 있는 사람 얼굴이 바로 보인다 (화면 현대화 2026-11-26)
  await expect(member.locator('#files li', { hasText: DOC }).locator('.editors .av')).toHaveText(['마']);

  // 깜빡이지 않는다(사용자 보고 2026-11-03): 갱신하는 동안 매 화면(프레임)마다 쪽 그림이 있고, 보던 자리가 그대로다
  const studio = member.frames().find((f) => f.url().includes('/studio/'))!;
  await studio.evaluate(() => {
    const area = document.getElementById('scroll-container')!;
    area.scrollTop = 300;
    const w = window as unknown as { __frames: { pages: number; top: number; loading: boolean }[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const tick = () => {
      w.__frames.push({
        pages: document.querySelectorAll('#scroll-content canvas, #scroll-content img, #scroll-content svg').length,
        top: area.scrollTop,
        loading: /파일 로딩|문서 파싱|페이지 렌더 준비/.test(document.getElementById('sb-message')?.textContent ?? ''),
      });
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const revBefore = await liveRev(member);
  await master.keyboard.type('깜빡임');
  await expect.poll(() => liveRev(member), { timeout: 5_000 }).toBeGreaterThan(revBefore);
  await member.waitForTimeout(300);
  const frames = await studio.evaluate(() => {
    const w = window as unknown as { __frames: { pages: number; top: number; loading: boolean }[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });
  expect(frames.length).toBeGreaterThan(10);
  expect(frames.filter((f) => f.pages === 0)).toEqual([]); // 쪽 그림이 사라진 프레임 없음
  expect(frames.filter((f) => f.loading)).toEqual([]);     // '파일 로딩' 진행 표시 없음
  expect(new Set(frames.map((f) => f.top))).toEqual(new Set([300])); // 스크롤 그대로

  // 고친 내용만 보낸다: 이어서 치면 문서 전체가 아니라 편집 기록만 오간다
  const fullPushes: string[] = [];
  const opsPushes: string[] = [];
  let opsBytes = 0;
  const watchPushes = (r: { method(): string; url(): string; postDataBuffer(): Buffer | null }) => {
    if (r.method() !== 'POST') return;
    if (r.url().includes('/api/live/doc')) fullPushes.push(r.url());
    if (r.url().includes('/api/live/ops')) {
      opsPushes.push(r.url());
      opsBytes += r.postDataBuffer()?.length ?? 0;
    }
  };
  master.on('request', watchPushes);
  const revOps = await liveRev(member);
  await master.keyboard.type('기록만');
  await expect.poll(() => liveRev(member), { timeout: 2_000 }).toBeGreaterThan(revOps);
  console.log(`편집 기록 보낸 양 ${opsBytes}바이트 (문서 전체 ${disk().length}바이트)`);
  expect(fullPushes).toEqual([]);
  expect(opsPushes.length).toBeGreaterThan(0);
  master.off('request', watchPushes);

  // 저장한 뒤 회원의 문서는 디스크 저장본과 바이트까지 같다(회원 화면이 저장마다 지문을 비교하고 맞으면 그 번호를 남긴다)
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === String(await liveRev(member)), { timeout: 5_000 }).toBe(true);
  expect(await member.locator('body').getAttribute('data-drift-count')).toBeNull();

  // 일부러 어긋나게 해도(회원 쪽에만 기록 없이 글자를 넣음) 다음 저장 때 알아채고 사본을 다시 받아 맞춘다
  await studio.evaluate(() => {
    const s = (window as unknown as { rhwpStudio: { setOpRecording(on: boolean): void; applyOps(o: unknown[]): boolean } }).rhwpStudio;
    s.setOpRecording(false);
    s.applyOps([{ m: 'insertText', a: [0, 0, 0, '틀림'] }]);
    s.setOpRecording(true);
  });
  await master.keyboard.type('맞춤');
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(member.locator('body')).toHaveAttribute('data-drift-count', '1', { timeout: 10_000 });
  await expect.poll(() => has(member, '틀림'), { timeout: 10_000 }).toBe(false); // 대표의 사본을 다시 받았다
  await master.keyboard.type('다시');
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === String(await liveRev(member)), { timeout: 10_000 }).toBe(true);
  expect(await member.locator('body').getAttribute('data-drift-count')).toBe('1'); // 바로잡은 뒤에는 다시 어긋나지 않는다

  // 회원이 마스터가 고치는 자리(이 문서는 그 자리가 표 칸)에서 치면 막히고 알림이 보인다
  const masterPara = await caretPara(master);
  const masterPos = await master.frames().find((f) => f.url().includes('/studio/'))!
    .evaluate(() => (window as unknown as { rhwpStudio: { position(): unknown } }).rhwpStudio.position());
  await caretTo(member, masterPara);
  await member.frames().find((f) => f.url().includes('/studio/'))!
    .evaluate((pos) => (window as unknown as { rhwpStudio: { moveCaret(p: unknown): void } }).rhwpStudio.moveCaret(pos), masterPos);
  await member.waitForTimeout(400);
  await member.keyboard.type('막힘');
  await expect(member.locator('#message')).toContainText(/마스터님이 고치고 있는 (칸|문단)입니다/);
  await member.waitForTimeout(800);
  expect(await has(member, '막힘')).toBe(false);

  // 다른 문단에서는 회원도 고치고, 마스터 화면이 저장한다
  await caretTo(member, masterPara === 0 ? 1 : 0);
  await member.keyboard.type('LIM고침');
  await expect.poll(() => has(master, 'LIM고침'), { timeout: 5_000 }).toBe(true);
  await expect.poll(() => contains(disk(), 'LIM고침'), { timeout: 20_000 }).toBe(true);
  expect(contains(disk(), 'P3실시간')).toBe(true);

  // 마스터의 연결이 끊긴 사이 회원이 고쳐도, 다시 이어지면 놓친 변경을 따라잡는다
  const cutRev = await liveRev(master);
  masterRelay.cut();
  await member.keyboard.type('끊긴사이');
  await member.waitForTimeout(1_500);
  expect(await liveRev(master)).toBe(cutRev); // 끊긴 동안에는 정말 받지 못했다
  masterRelay.restore();
  await expect.poll(() => liveRev(master), { timeout: 10_000 }).toBeGreaterThan(cutRev);
  await expect.poll(async () => Buffer.from(await exported(master)).equals(Buffer.from(await exported(member))), { timeout: 10_000 }).toBe(true);

  // 대표(마스터)가 나가면 회원 화면이 이어받아 저장한다
  await master.goto('about:blank');
  await expect(status(member)).toHaveAttribute('data-state', /saved|dirty|saving/, { timeout: 10_000 });
  await expect(member.locator('#presence .name')).toHaveText(['임협업']);
  await member.keyboard.type('이어받음');
  await expect.poll(() => contains(disk(), '이어받음'), { timeout: 20_000 }).toBe(true);
  expect(contains(disk(), '끊긴사이')).toBe(true);
  await member.context().close();
});

test('열람자는 읽기 전용: 메뉴가 숨고, 쳐도 올라가지도 저장되지도 않으며, 편집자가 고친 것은 받는다', async ({ page: master, browser }) => {
  test.setTimeout(90_000);
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC2));
  const temp = await addEditor(master, 'yoon', '윤열람', '열람자');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC2);
  await expect(status(master)).toHaveAttribute('data-state', 'saved');

  const viewer = await memberPage(browser, 'yoon', temp);
  // 목록만 보고 있는 사람에게도, 다른 사람이 문서를 고치기 시작하면 목록 얼굴이 바로 생긴다(서버 알림, 화면 현대화 2026-11-26)
  await expect(viewer.locator('#files li', { hasText: DOC2 }).locator('.editors .av')).toHaveCount(0);
  await type(master, '목록얼굴');
  await expect(viewer.locator('#files li', { hasText: DOC2 }).locator('.editors .av')).toHaveText(['마'], { timeout: 5_000 });
  await openShared(viewer, false, DOC2);
  await expect(status(viewer)).toHaveText('읽기 전용');
  await expect(viewer.frameLocator('#editor iframe').locator('#menu-bar, .menu-bar').first()).toBeHidden();
  const pushes: string[] = [];
  viewer.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/(live\/(doc|ops|checkpoint)|file)/.test(r.url())) pushes.push(r.url()); });
  await type(viewer, '몰래');
  await viewer.waitForTimeout(1_500);
  expect(pushes).toEqual([]);
  const before = await liveRev(viewer);
  await type(master, '열람자에게');
  await expect.poll(() => liveRev(viewer), { timeout: 3_000 }).toBeGreaterThan(before);
  await expect.poll(() => has(viewer, '열람자에게'), { timeout: 3_000 }).toBe(true);
  expect(await has(viewer, '몰래')).toBe(false);
  await viewer.context().close();
});

test('열람자: 그림을 마우스로 끌어도 움직이지 않고, 캐럿이 보이지 않는다', async ({ page: master, browser }) => {
  // 사용자와 정한 다듬기(2026-11-03): 보는 사람이 그림을 끌면 자기 화면에서만 움직이고, 캐럿이 깜빡였다
  test.setTimeout(90_000);
  // 첫 쪽에 위아래 어울림으로 떠 있는 그림이 있는 문서(편집 모드에서는 끌면 움직인다). 글자처럼 놓인 그림·글 뒤 그림은 원래 끌리지 않는다
  copyFileSync(new URL('../fixtures/samples/test-image.hwp', import.meta.url), join(E2E_DOCS, '공유', DOC3));
  const temp = await addEditor(master, 'pic', '박그림', '열람자');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC3);
  await expect(status(master)).toHaveAttribute('data-state', 'saved');

  const member = await memberPage(browser, 'pic', temp);
  await openShared(member, false, DOC3);
  await expect(status(member)).toHaveText('읽기 전용');
  const frame = member.frameLocator('#editor iframe');
  const studio = member.frames().find((f) => f.url().includes('/studio/'))!;
  const pageBox = (await frame.locator('#scroll-content canvas').first().boundingBox())!;
  const scale = pageBox.width / 793.7; // 쪽 너비(px)
  // 첫 쪽 그림(113~325, 132~334)의 가운데
  const x = pageBox.x + 219 * scale;
  const y = pageBox.y + 233 * scale;
  // 그림 자리와 끌어 놓을 자리만 비교한다 (끌기가 글자 선택으로 바뀌어 다른 곳에 선택 표시가 생기는 것은 괜찮다)
  const clip = { x: x - 60 * scale, y: y - 60 * scale, width: 260 * scale, height: 180 * scale };

  await member.mouse.click(x, y); // 눌러서 고르기만
  await member.waitForTimeout(300);
  const clicked = await member.screenshot({ clip });
  await member.mouse.move(x, y);
  await member.mouse.down();
  await member.mouse.move(x + 150, y + 80, { steps: 10 });
  await member.mouse.up();
  await member.waitForTimeout(300);
  const dragged = await member.screenshot({ clip });
  expect(dragged.equals(clicked)).toBe(true); // 끌어도 그림이 그 자리 그대로

  // 본문 글자를 눌러도 캐럿이 보이지 않는다 (편집 중인 사람은 보인다)
  await member.mouse.click(pageBox.x + 400 * scale, pageBox.y + 300 * scale);
  const caretShown = await studio.evaluate(() =>
    [...document.querySelectorAll('.caret')].some((el) => getComputedStyle(el).display !== 'none'));
  expect(caretShown).toBe(false);
  await member.context().close();
});

test('마스터가 떠 있는 그림을 끌어 옮기면 저장되고, 함께 고치는 회원 쪽에도 같은 자리로 옮겨진다', async ({ page: master, browser }) => {
  // 사용자 보고(2026-11-04): '글자처럼 취급'을 끈 그림을 마우스로 옮겼는데 보는 쪽에 반영되지 않았다.
  // 편집기가 끌기 끝의 사후 기록에서 '문서가 바뀌었다'를 알리지 않아, 저장도 보내기도 되지 않았다
  test.setTimeout(120_000);
  const file = join(E2E_DOCS, '공유', DOC4);
  copyFileSync(new URL('../fixtures/samples/test-image.hwp', import.meta.url), file);
  const original = readFileSync(file);
  const temp = await addEditor(master, 'drag', '최끌기');
  await master.goto('/');
  await ready(master);
  await openShared(master, true, DOC4);
  await expect(status(master)).toHaveAttribute('data-state', 'saved');
  const member = await memberPage(browser, 'drag', temp);
  await openShared(member, false, DOC4);
  await expect(status(member)).toHaveText('함께 편집 중');

  await master.bringToFront();
  const box = (await master.frameLocator('#editor iframe').locator('#scroll-content canvas').first().boundingBox())!;
  const scale = box.width / 793.7;
  const x = box.x + 219 * scale; // 첫 쪽 그림(위아래 어울림)의 가운데
  const y = box.y + 233 * scale;
  await master.mouse.click(x, y);
  const before = await liveRev(member);
  await master.mouse.move(x, y);
  await master.mouse.down();
  await master.mouse.move(x + 150, y + 120, { steps: 10 });
  await master.mouse.up();

  await expect.poll(() => liveRev(member), { timeout: 5_000 }).toBeGreaterThan(before); // 보는 쪽에 갔다
  await expect.poll(() => readFileSync(file).equals(original), { timeout: 15_000 }).toBe(false); // 저장됐다
  await expect(status(master)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  // 보는 쪽 문서가 저장본과 바이트까지 같다 (그림 자리 포함)
  await expect.poll(async () => (await member.locator('body').getAttribute('data-drift-checked')) === String(await liveRev(member)), { timeout: 10_000 }).toBe(true);
  expect(await member.locator('body').getAttribute('data-drift-count')).toBeNull();
  await member.context().close();
});

test('목록 바로 고치기: 공유 폴더 문서가 생기거나(탐색기로 복사) 마스터가 지우면 회원 목록이 새로 고치지 않아도 바뀐다', async ({ page: master, browser }) => {
  // 사용자 보고(2026-12-01): 마스터가 공유 폴더 문서를 지워도 회원 화면은 브라우저를 새로 고칠 때까지 그대로였다
  const temp = await addEditor(master, 'listy', '목록보기', '열람자');
  const member = await memberPage(browser, 'listy', temp);
  const doc = '목록바뀜.hwp';
  rmSync(join(E2E_DOCS, '공유', doc), { force: true });
  await expect(member.locator('#files li', { hasText: doc })).toHaveCount(0);
  copyFileSync(join(E2E_DOCS, 'footnote-01.hwp'), join(E2E_DOCS, '공유', doc)); // 탐색기로 복사한 것처럼
  await expect(member.locator('#files li', { hasText: doc })).toHaveCount(1, { timeout: 5_000 });
  // 마스터가 목록에서 지운다(휴지통으로)
  await master.goto('/');
  await ready(master);
  await master.locator('#files li.dir', { hasText: '공유' }).locator('button.open').click();
  master.once('dialog', (d) => d.accept());
  await master.locator('#files li', { hasText: doc }).locator('.del').click();
  await expect(member.locator('#files li', { hasText: doc })).toHaveCount(0, { timeout: 5_000 });
  await member.context().close();
});
