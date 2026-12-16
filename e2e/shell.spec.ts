// 실제 로컬 서버 + 웹 셸 + studio 편집기로 열기·입력·자동 저장·충돌·잘린 파일 흐름을 확인한다
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { loadEngine } from '../server/src/engine.ts';
import { E2E_DOCS, E2E_WORK_DIR } from './workdir.ts';

const disk = (name: string) => new Uint8Array(readFileSync(join(E2E_DOCS, name)));
const backups = (name: string) => {
  try { return readdirSync(join(E2E_WORK_DIR, 'backups', name)); } catch { return []; }
};

// 표 안의 글자까지 포함해 문서에서 글자를 찾는다
function contains(bytes: Uint8Array, text: string): boolean {
  const doc = new (loadEngine().HwpDocument)(bytes);
  const hits = JSON.parse(doc.searchAllText(text, false, true));
  doc.free();
  return hits.length > 0;
}

// 문서 이름은 누르자마자 바뀌고 저장 상태 자리에 '여는 중…'이 보인다. 다 열릴 때까지 기다린다
async function opened(page: Page, name: string) {
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

async function open(page: Page, name: string) {
  await page.locator('#files button.open', { hasText: name }).click();
  await opened(page, name);
}

// 첫 쪽 본문 위쪽(편집기 위에서 약 390px)을 눌러 커서를 둔 뒤 입력한다. 테스트 문서들은 이 자리에 글이나 표가 있다
async function type(page: Page, text: string) {
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 392);
  await page.keyboard.type(text);
}

const status = (page: Page) => page.locator('#status');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
});

test('업데이트 뒤 옛 캐시로 엔진을 한 번 못 불러오면, 캐시를 비우고 스스로 다시 불러와 정상으로 연다', async ({ page }) => {
  // 사용자 PC에서 Ctrl+Shift+R로 풀리던 상황: 첫 시도만 실패하게 한다
  let failed = 0;
  await page.route('**/studio/assets/rhwp_bg-*.wasm', (route) => (failed++ === 0 ? route.abort() : route.continue()));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  expect(failed).toBeGreaterThanOrEqual(2);
  await expect(page.locator('#placeholder')).toContainText('왼쪽 목록에서 문서를 고르거나');
  await page.locator('#files button.open', { hasText: 'footnote-01.hwp' }).click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'saved');
});

test('왼쪽 패널: 편집 화면이 창 높이를 다 쓰고, 경계를 끌어 너비를 바꾸고, 숨겼다 펼치며, 새로 고쳐도 유지한다', async ({ page }) => {
  // 사용자 요청(2026-10-30): 머리말은 왼쪽 영역만 쓰고 편집 화면이 세로 전체를 쓴다
  const viewport = page.viewportSize()!;
  const side = page.locator('#side');
  const editorBox = async () => (await page.locator('main').boundingBox())!;
  expect(await editorBox()).toMatchObject({ y: 0, height: viewport.height });
  await expect(side.locator('header')).toContainText('hwpRo');

  const before = (await side.boundingBox())!.width;
  const bar = (await page.locator('#splitter').boundingBox())!;
  await page.mouse.move(bar.x + bar.width / 2, bar.y + 300);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2 + 120, bar.y + 300, { steps: 6 });
  await page.mouse.up();
  const wider = (await side.boundingBox())!.width;
  expect(wider).toBeGreaterThan(before + 100);
  expect((await editorBox()).x).toBeGreaterThan(wider);

  await page.locator('#btn-hide-side').click();
  await expect(side).toBeHidden();
  expect((await editorBox()).x).toBeLessThan(50); // 숨기면 좁은 띠(44px)만 남는다

  // 새로 고쳐도 숨김과 너비를 기억한다
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(side).toBeHidden();
  await page.locator('#btn-show-side').click();
  await expect(side).toBeVisible();
  expect(Math.abs((await side.boundingBox())!.width - wider)).toBeLessThanOrEqual(1);

  // 숨긴 사이에 저장에 손쓸 일이 생기면(충돌 등) 해결 버튼이 있는 패널을 저절로 펼친다
  await page.locator('#btn-hide-side').click();
  await page.evaluate(() => {
    const status = document.getElementById('status')!;
    status.hidden = false;
    status.dataset.state = 'conflict';
  });
  await expect(side).toBeVisible();
});

test('찾아가기(Alt+G): 문서에 표시된 쪽 번호로 찾아가고, 끄면 앞에서부터 센 순서로 찾아간다(설정은 기억)', async ({ page }) => {
  // 사용자 요청(2026-11-03, deepRFP 방식): biz_plan.hwp는 표지 2쪽 뒤 본문을 1쪽부터 다시 매긴다 (표시 번호 1,2,1,2,3,4).
  // 상태 표시줄은 원래부터 표시 번호를 보인다(rhwp #5749). 찾아가기만 앞에서부터 센 순서를 썼다
  await open(page, 'biz_plan.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const frame = page.frameLocator('#editor iframe');
  const input = frame.locator('.goto-dialog-body input[type=number]');
  const mode = frame.locator('.goto-page-mode input');
  const goTo = async (n: string) => {
    await frame.locator('#sb-page').click(); // 상태 표시줄의 쪽 표시를 누르면 찾아가기가 열린다(Alt+G와 같음)
    await input.fill(n);
    await input.press('Enter');
    await expect(input).toBeHidden();
  };
  await goTo('3');
  await expect(frame.locator('#sb-page')).toHaveText('3 / 6 쪽'); // 다섯째 쪽 (표시 번호 3)
  await goTo('1');
  await expect(frame.locator('#sb-page')).toHaveText('1 / 6 쪽');
  // 표지의 1쪽이 아니라 본문 1쪽(셋째 쪽)인지: 옵션을 끄면 입력 칸이 앞에서부터 센 순서로 바뀐다
  await frame.locator('#sb-page').click();
  await mode.uncheck();
  await expect(input).toHaveValue('3');

  // 옵션을 끄면 원래 rhwp처럼 n번째 쪽: 3 → 셋째 쪽(표시 번호 1)
  await input.fill('3');
  await input.press('Enter');
  await expect(frame.locator('#sb-page')).toHaveText('1 / 6 쪽');
  // 설정은 기억한다
  await frame.locator('#sb-page').click();
  await expect(mode).not.toBeChecked();
  await mode.check(); // 다음 시험을 위해 되돌려 둔다
  await expect(input).toHaveValue('1');
  await input.press('Escape');
});

test('회원 관리에 다녀오거나 새로 고쳐도, 보던 문서·폴더·스크롤 위치로 돌아온다', async ({ page }) => {
  // 사용자 보고(2026-11-03): 문서를 고치다 회원 관리 → '문서로 돌아가기'를 누르면 처음 화면이 나왔다
  await page.locator('#files button.open', { hasText: '하위 폴더' }).click();
  await open(page, '안내문.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const frame = page.frames().find((f) => f.url().includes('/studio/'))!;
  await frame.evaluate(() => { document.getElementById('scroll-container')!.scrollTop = 2400; });
  await page.locator('#admin-link').click();
  await expect(page).toHaveURL(/admin\.html/);
  await page.getByRole('link', { name: '문서로 돌아가기' }).first().click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await opened(page, '안내문.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('#crumbs')).toContainText('하위 폴더');
  const back = page.frames().find((f) => f.url().includes('/studio/'))!;
  await expect.poll(() => back.evaluate(() => document.getElementById('scroll-container')!.scrollTop)).toBeGreaterThan(2000);
  // 새로 고쳐도 같다
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await opened(page, '안내문.hwp');
});

test('편집기 엔진(WASM)을 불러오지 못하면 원인과 해결 방법을 보여 준다', async ({ page }) => {
  // 사용자 PC에서 'Cannot read properties of undefined (reading __wbindgen_malloc)'로만 보이던 상황을 흉내 낸다
  await page.route('**/studio/assets/rhwp_bg-*.wasm', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#placeholder')).toContainText('편집기 엔진을 불러오지 못했습니다');
  await expect(page.locator('#placeholder')).toContainText('WASM 초기화 실패');
  await page.locator('#files button.open', { hasText: 'footnote-01.hwp' }).click();
  await expect(page.locator('#message')).toContainText('편집기 엔진을 불러오지 못했습니다');
});

test('편집기에 옛한글 글꼴이 등록되어 ᄒᆞᆫ글 같은 옛한글이 자모 조각으로 흩어지지 않는다', async ({ page }) => {
  const studio = page.frame({ url: /\/studio\// })!;
  const faces = await studio.evaluate(() => [...document.fonts].filter((f) => f.family.includes('Old Hangul')).map((f) => f.status));
  expect(faces).toEqual(['loaded']);
});

test('인쇄 미리보기는 편집기와 같은 글꼴로 그린다 (따옴표·하이픈이 겹치지 않게)', async ({ page, context }) => {
  await open(page, 'hwp-img-001.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 400);
  const [preview] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('Control+p')]);
  await preview.waitForSelector('.page svg', { timeout: 60_000 });
  const info = await preview.evaluate(() => {
    const quote = [...document.querySelectorAll('svg text')].find((t) => t.textContent === '“');
    // "(국무회의 개회 시)"는 '진하게'가 아니라 무거운 글꼴(HY견고딕)이다. 편집기처럼 굵게 그리지 않아야 한다
    const heavyFace = [...document.querySelectorAll('svg text')].filter((t) => t.textContent === '무' && t.getAttribute('font-family')?.includes('HY견고딕'));
    return {
      faces: !!document.getElementById('rhwp-web-font-faces'),
      quoteFont: quote?.getAttribute('font-family') ?? '',
      heavyFaceCount: heavyFace.length,
      heavyFaceBold: heavyFace.filter((t) => t.hasAttribute('font-weight')).length,
    };
  });
  expect(info.faces).toBe(true);
  expect(info.heavyFaceCount).toBeGreaterThan(0);
  expect(info.heavyFaceBold).toBe(0);
  // 엔진 SVG의 원래 목록('HY헤드라인M','HYHeadLine',…)이 아니라 편집기의 대체 글꼴 목록이어야 한다
  expect(info.quoteFont).toContain('HY헤드라인M');
  expect(info.quoteFont).not.toContain('HYHeadLine');
  await preview.close();
});

test('목록에는 폴더가 먼저, 그다음 한국어 정렬(한글 이름 먼저)로 HWP·HWPX 문서만 보인다', async ({ page }) => {
  await expect(page.locator('#files button.open')).toHaveText(['공유', '빈 폴더', '하위 폴더', '안내문.hwpx', 'biz_plan.hwp', 'footnote-01.hwp', 'hwp-img-001.hwp']);
  await expect(page.locator('#files li.dir')).toHaveCount(3); // 폴더 셋이 먼저 (폴더 아이콘)
  await page.locator('#files button.open', { hasText: '하위 폴더' }).click();
  await expect(page.locator('#files button.open')).toHaveText(['안내문.hwp']);
  await page.locator('#crumbs button', { hasText: '문서 폴더' }).click();
  await expect(page.locator('#files button.open')).toHaveCount(7);
});

test('빈 폴더에서는 폴더 위치와 가져오는 방법을 안내한다', async ({ page }) => {
  await page.locator('#files button.open', { hasText: '빈 폴더' }).click();
  await expect(page.locator('#files .empty')).toContainText('hwpRo-docs');
  await expect(page.locator('#files .empty')).toContainText('[가져오기]');
});

test('내 PC의 문서 가져오기: 문서 폴더에 복사되어 바로 열리고, 원본 파일은 그대로다', async ({ page }) => {
  const source = new URL('../fixtures/samples/footnote-01.hwp', import.meta.url);
  const original = new Uint8Array(readFileSync(source));
  await page.locator('#import-file').setInputFiles({ name: '가져온 각주.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from(original) });
  await opened(page, '가져온 각주.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  expect(disk('가져온 각주.hwp')).toEqual(original);
  await expect(page.locator('#files button.open', { hasText: '가져온 각주.hwp' })).toHaveAttribute('aria-current', 'true');
  expect(new Uint8Array(readFileSync(source))).toEqual(original);
});

test('목록에서 지우면 휴지통 폴더로 옮겨지고, 열려 있던 문서면 편집 화면도 닫힌다', async ({ page }) => {
  const source = new URL('../fixtures/samples/hwp-img-001.hwp', import.meta.url);
  const bytes = new Uint8Array(readFileSync(source));
  const trash = () => { try { return readdirSync(join(E2E_WORK_DIR, 'trash')); } catch { return []; } };
  const trashedBefore = trash().length;

  // 1) 열려 있지 않은 문서
  await page.locator('#import-file').setInputFiles({ name: '지울 문서.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await opened(page, '지울 문서.hwp');
  await page.locator('#files button.open', { hasText: 'footnote-01.hwp' }).click();
  await opened(page, 'footnote-01.hwp');
  page.once('dialog', (d) => d.accept());
  await page.locator('#files li', { hasText: '지울 문서.hwp' }).hover();
  await page.getByRole('button', { name: '지울 문서.hwp 목록에서 지우기' }).click();
  await expect(page.locator('#files button.open', { hasText: '지울 문서.hwp' })).toHaveCount(0);
  await expect(page.locator('#message')).toContainText('휴지통 폴더로 옮겼습니다');
  await expect(page.locator('#doc-name')).toHaveText('footnote-01.hwp');
  expect(trash().length).toBe(trashedBefore + 1);
  expect(trash().some((n) => n.endsWith(' 지울 문서.hwp'))).toBe(true);

  // 2) 열려 있는 문서: 편집 화면을 닫고 자동 저장도 멈춘다
  await page.locator('#import-file').setInputFiles({ name: '지울 문서 2.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await opened(page, '지울 문서 2.hwp');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '지울 문서 2.hwp 목록에서 지우기' }).click();
  await expect(page.locator('#files button.open', { hasText: '지울 문서 2.hwp' })).toHaveCount(0);
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#doc-name')).toHaveText('');
  expect(readdirSync(E2E_DOCS).includes('지울 문서 2.hwp')).toBe(false);

  // 3) 취소하면 그대로 둔다
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'hwp-img-001.hwp 목록에서 지우기' }).click();
  await expect(page.locator('#files button.open', { hasText: 'hwp-img-001.hwp' })).toHaveCount(1);
});

test('[새 문서]: 이름을 받아 문서 폴더에 빈 문서를 만들고 바로 열며, 입력하면 자동 저장된다', async ({ page }) => {
  // 사용자 요청(2026-11-10): 새 문서를 시작하는 기능
  const name = '새 시험 문서.hwp';
  page.once('dialog', (d) => d.accept('새 시험 문서'));
  await page.locator('#btn-new').click();
  await opened(page, name);
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('#files button.open', { hasText: name })).toHaveAttribute('aria-current', 'true');
  // 빈 문서는 첫 줄이 쪽 위쪽 여백 바로 아래에 있다(쪽 너비 793.7px 기준 약 113px)
  const pageBox = (await page.frameLocator('#editor iframe').locator('#scroll-content canvas').first().boundingBox())!;
  const scale = pageBox.width / 793.7;
  await page.mouse.click(pageBox.x + 200 * scale, pageBox.y + 120 * scale);
  await page.keyboard.type('새문서입력');
  await expect(status(page)).toHaveAttribute('data-state', /dirty|saving/);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  expect(contains(disk(name), '새문서입력')).toBe(true);
  // 이름 묻기를 취소하면 아무것도 만들지 않는다
  const before = readdirSync(E2E_DOCS).length;
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#btn-new').click();
  await page.waitForTimeout(300);
  expect(readdirSync(E2E_DOCS).length).toBe(before);
  rmSync(join(E2E_DOCS, name), { force: true });
});

test('문서 이름 옆 ✕로 닫으면 고친 내용을 먼저 저장하고 처음 화면으로 돌아가며, 새로 고쳐도 다시 열지 않는다', async ({ page }) => {
  // 사용자 요청(2026-11-10): 문서를 연 뒤 닫는 기능이 없었다 (체크리스트 [312]·[313])
  const name = '닫을 문서.hwp';
  const bytes = new Uint8Array(readFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url)));
  await expect(page.locator('#btn-close-doc')).toBeHidden(); // 연 문서가 없으면 보이지 않는다
  await page.locator('#import-file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await opened(page, name);
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await type(page, '닫기전입력');
  await page.locator('#btn-close-doc').click(); // 자동 저장보다 먼저 닫아도 저장한다
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#placeholder')).toContainText('왼쪽 목록에서 문서를 고르거나');
  await expect(page.locator('#doc-name')).toHaveText('');
  await expect(page.locator('#btn-close-doc')).toBeHidden();
  await expect(status(page)).toBeHidden();
  await expect(page.locator('#files button.open[aria-current]')).toHaveCount(0);
  expect(contains(disk(name), '닫기전입력')).toBe(true);
  // 새로 고쳐도 닫은 문서를 다시 열지 않는다
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#doc-name')).toHaveText('');
  rmSync(join(E2E_DOCS, name), { force: true });
});

test('가져오기에 HWP가 아닌 파일을 고르면 오류를 보여 주고 아무것도 만들지 않는다', async ({ page }) => {
  await page.locator('#import-file').setInputFiles({ name: '가짜.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from('not a hwp') });
  await expect(page.locator('#message')).toContainText('가져오지 못했습니다');
  await expect(page.locator('#files button.open', { hasText: '가짜.hwp' })).toHaveCount(0);
});

test('열기 → 입력 → 변경됨 → 저장됨, 디스크에 반영되고 원본은 백업된다', async ({ page }) => {
  const before = disk('footnote-01.hwp');
  await open(page, 'footnote-01.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await type(page, '자동저장확인');
  await expect(status(page)).toHaveAttribute('data-state', /dirty|saving/);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  expect(contains(disk('footnote-01.hwp'), '자동저장확인')).toBe(true);
  const saved = backups('footnote-01.hwp');
  expect(saved.length).toBeGreaterThan(0);
  expect(new Uint8Array(readFileSync(join(E2E_WORK_DIR, 'backups', 'footnote-01.hwp', saved.sort()[0])))).toEqual(before);
});

test('HWPX는 HWPX로 저장된다', async ({ page }) => {
  await open(page, '안내문.hwpx');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await type(page, 'HWPX저장');
  await expect(status(page)).toHaveAttribute('data-state', /dirty|saving/);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  const bytes = disk('안내문.hwpx');
  expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
  expect(contains(bytes, 'HWPX저장')).toBe(true);
});

test('이름은 .hwp인데 내용이 HML인 문서도 열리고, 고치면 HML 그대로 저장된다', async ({ page }) => {
  // 사용자 보고(2026-10-28): "document agent는 HWP/HWPX만 지원합니다: hml"로 열리지 않았다
  const name = join('공유', '고시 HML.hwp');
  const before = disk(name);
  await page.locator('#files button.open', { hasText: '공유' }).click();
  await open(page, '고시 HML.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await type(page, 'HML저장');
  await expect(status(page)).toHaveAttribute('data-state', /dirty|saving/);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  const bytes = disk(name);
  const doc = new (loadEngine().HwpDocument)(bytes);
  expect(doc.getSourceFormat()).toBe('hml');
  doc.free();
  expect(contains(bytes, 'HML저장')).toBe(true);
  expect(backups(name).length).toBeGreaterThan(0);
  expect(Buffer.from(bytes).equals(Buffer.from(before))).toBe(false);
});

test('HML로 다시 저장할 수 없는 문서(머리말·꼬리말·그림)는 고치면 HWP로 저장하고 원본은 백업한다', async ({ page }) => {
  // 사용자 결정(2026-10-28, 선택 A): 법제처 HML 고시 문서는 읽기 전용 대신 HWP로 바꿔 저장한다
  const name = join('공유', '고시 그림.hwp');
  await page.locator('#files button.open', { hasText: '공유' }).click();
  await open(page, '고시 그림.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('#message')).toContainText('HWP 형식으로 저장합니다');
  // 편집기 알림은 알림줄과 어긋나는 저장 지시나, 읽어 쓰는 그림 데이터를 '건너뛰었다'는 말을 하지 않는다
  const toast = page.frameLocator('#editor iframe').locator('#rhwp-toast-container');
  await expect(toast).toContainText('HML로는 저장할 수 없습니다');
  await expect(toast).not.toContainText('저장하세요');
  await expect(toast).not.toContainText('BINDATASTORAGE');
  await type(page, 'HWP변환');
  await expect(status(page)).toHaveAttribute('data-state', /dirty|saving/);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  const bytes = disk(name);
  expect([...bytes.slice(0, 4)]).toEqual([0xd0, 0xcf, 0x11, 0xe0]);
  const doc = new (loadEngine().HwpDocument)(bytes);
  expect(doc.getSourceFormat()).toBe('hwp');
  // 저장한 HWP를 다시 열어도 본문 쪽(2쪽)에 머리말 글자와 그림(QR·로고)이 그대로 있다
  const bodyPage = doc.renderPageSvg(1);
  expect(bodyPage).toContain('<image');
  expect(bodyPage).toContain('머');
  doc.free();
  expect(contains(bytes, 'HWP변환')).toBe(true);
  const kept = backups(name);
  expect(kept.length).toBeGreaterThan(0);
  expect(readFileSync(join(E2E_WORK_DIR, 'backups', name, kept[0]), 'utf8')).toContain('<HWPML');
});

test('입력 직후 다른 문서를 열면 먼저 저장한다', async ({ page }) => {
  await open(page, 'hwp-img-001.hwp');
  await type(page, '전환전저장');
  await open(page, 'footnote-01.hwp');
  expect(contains(disk('hwp-img-001.hwp'), '전환전저장')).toBe(true);
});

test('편집기 안의 [열기]로 다른 문서를 열면, 먼저 연 파일에 그 내용을 저장하지 않는다', async ({ page }) => {
  await open(page, 'footnote-01.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const before = disk('footnote-01.hwp');
  // 사용자가 편집기 메뉴의 [열기]나 끌어 놓기로 다른 문서를 연 상황
  const other = readFileSync(new URL('../fixtures/samples/hwp-img-001.hwp', import.meta.url));
  await page.frameLocator('#editor iframe').locator('#file-input')
    .setInputFiles({ name: 'hwp-img-001.hwp', mimeType: 'application/octet-stream', buffer: other });
  await expect(page.locator('#message')).toContainText('목록에서', { timeout: 15_000 });
  await type(page, '엉뚱한저장');
  await page.waitForTimeout(5_000);
  expect(disk('footnote-01.hwp')).toEqual(before);
  await expect(page.locator('#doc-name')).not.toHaveText('footnote-01.hwp');
});

test('다른 곳에서 파일이 바뀌면 충돌을 알리고, 덮어쓰기를 고르면 그쪽 내용을 백업한 뒤 저장한다', async ({ page }) => {
  await open(page, 'footnote-01.hwp');
  // 다른 프로그램이 저장한 것처럼 디스크 파일을 바꾼다
  const doc = new (loadEngine().HwpDocument)(disk('footnote-01.hwp'));
  doc.insertText(0, 2, 0, '외부수정 ');
  const external = doc.exportHwp();
  doc.free();
  writeFileSync(join(E2E_DOCS, 'footnote-01.hwp'), external);

  await type(page, '내수정');
  await expect(status(page)).toHaveAttribute('data-state', 'conflict', { timeout: 15_000 });
  await expect(page.locator('#btn-overwrite')).toBeVisible();
  expect(disk('footnote-01.hwp')).toEqual(external);

  await page.locator('#btn-overwrite').click();
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  expect(contains(disk('footnote-01.hwp'), '내수정')).toBe(true);
  const newest = backups('footnote-01.hwp').sort().pop()!;
  expect(new Uint8Array(readFileSync(join(E2E_WORK_DIR, 'backups', 'footnote-01.hwp', newest)))).toEqual(external);
});

test('잘린 파일로 의심되면 확인 전에는 저장하지 않는다', async ({ page }) => {
  const rel = join('하위 폴더', '안내문.hwp');
  // 한 번 열어 크기와 쪽 수를 기록하게 한 뒤, 다른 문서로 옮겨 간다
  await page.locator('#files button.open', { hasText: '하위 폴더' }).click();
  await open(page, '안내문.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await page.locator('#crumbs button', { hasText: '문서 폴더' }).click();
  await open(page, 'hwp-img-001.hwp');

  // OneDrive가 반쯤 받은 것처럼 파일을 자른다 (24쪽 → 1쪽으로 열린다)
  const full = disk(rel);
  const cut = full.slice(0, Math.floor(full.length * 0.9));
  writeFileSync(join(E2E_DOCS, rel), cut);

  await page.locator('#files button.open', { hasText: '하위 폴더' }).click();
  await open(page, '안내문.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'confirm');
  await expect(page.locator('#message')).toContainText('잘린 파일');
  await expect(page.locator('#btn-confirm')).toBeVisible();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('막혀야함');
  await page.waitForTimeout(4000);
  expect(disk(rel)).toEqual(cut);

  await page.locator('#btn-confirm').click();
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
});

test('처음 여는 파일도 끝이 잘렸으면 확인 전에는 저장하지 않는다', async ({ page }) => {
  // 지난번 기록이 없어도 HWP 안 목차가 가리키는 자리보다 파일이 짧으면 잡는다 (체크리스트 [75])
  const name = '반쪽.hwp';
  const full = new Uint8Array(readFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url)));
  const cut = full.slice(0, full.length / 2);
  writeFileSync(join(E2E_DOCS, name), cut);
  try {
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'confirm');
    await expect(page.locator('#message')).toContainText('파일 끝이 잘린');
    await page.keyboard.type('막혀야함');
    await page.waitForTimeout(4000);
    expect(disk(name)).toEqual(cut);
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

test('큰 문서에서 글자처럼 취급한 그림 앞에 글자를 넣으면 편집 화면에서도 그림이 밀린다', async ({ page }) => {
  // 사용자 보고(2026-11-03): 표 아래 그림 앞에서 한 칸 밀었더니 보는 쪽은 밀렸는데 편집 화면은 그대로였다.
  // 30쪽이 넘는 문서는 글자 입력 때 그 쪽만 다시 그리면서 그림 층을 다시 쓰는데, 그림 자리가 바뀐 것을 보지 않았다
  const name = '표아래그림.hwp';
  copyFileSync(new URL('../fixtures/samples/tac-under-table.hwp', import.meta.url), join(E2E_DOCS, name));
  try {
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    const frame = page.frameLocator('#editor iframe');
    const studio = page.frames().find((f) => f.url().includes('/studio/'))!;
    await studio.addStyleTag({ content: '.caret { visibility: hidden !important; }' }); // 깜빡이는 캐럿은 비교에서 뺀다
    const box = (await frame.locator('#scroll-content canvas').first().boundingBox())!;
    const scale = box.width / 793.7;
    const picture = { x: box.x + 110 * scale, y: box.y + 190 * scale, width: 240 * scale, height: 170 * scale };
    await page.mouse.click(box.x + 364 * scale, box.y + 328 * scale); // 그림 뒤 글자
    await page.keyboard.press('Home'); // 그림 앞
    await page.waitForTimeout(300);
    const before = await page.screenshot({ clip: picture });
    await page.keyboard.press('Space');
    await page.waitForTimeout(1_000);
    const shown = await page.screenshot({ clip: picture });
    expect(shown.equals(before)).toBe(false); // 그림이 한 칸 밀렸다
    await studio.evaluate(() => (window as { rhwpStudio?: { applyOps(ops: unknown[]): boolean } }).rhwpStudio!.applyOps([])); // 쪽 전체를 다시 그린다
    await page.waitForTimeout(1_000);
    expect(shown.equals(await page.screenshot({ clip: picture }))).toBe(true); // 다시 그려도 같다 = 편집 화면이 맞게 그렸다
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

test('창을 반으로 나눠도(좁은 편집기) 편집기 안에도, 화면 맨 오른쪽에도 스크롤바가 더 생기지 않는다', async ({ page }) => {
  // 사용자 보고(2026-11-03): 두 창을 나란히 띄우면 편집기가 모바일 배치가 되는데, 상태 표시줄 단추가 1px 넘쳐
  // 편집기 전체에 스크롤바가 하나 더 생기고 화면이 1px 밀렸다
  await open(page, 'biz_plan.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  const studio = page.frames().find((f) => f.url().includes('/studio/'))!;
  const overflow = () => studio.evaluate(() => document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight);
  for (const width of [945, 1400]) { // 945: 편집기 폭이 768px 미만이라 모바일 배치
    await page.setViewportSize({ width, height: 955 });
    await page.waitForTimeout(300);
    expect(await overflow()).toBe(0);
    // hwpRo 화면 자체도 넘치지 않는다 (편집기 iframe 아래 글자 기준선 여백, 사용자 보고 2026-11-04)
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight)).toBe(0);
    // 보기 전용처럼 메뉴·도구 상자를 숨겨도
    await studio.evaluate(() => document.documentElement.classList.add('rhwp-chrome-no-menu', 'rhwp-chrome-no-toolbar'));
    expect(await overflow()).toBe(0);
    await studio.evaluate(() => document.documentElement.classList.remove('rhwp-chrome-no-menu', 'rhwp-chrome-no-toolbar'));
  }
});

test('왼쪽 패널: 문서를 바꿔 열어도 목록이 움직이지 않고, 누른 문서는 바로 음영, 아래 링크는 한 줄에 있다', async ({ page }) => {
  // 사용자 요청(2026-11-04): 문서를 누르면 목록 위 칸의 높이가 바뀌어 '문서 폴더' 아래 목록이 출렁였다 → 위 칸 높이 고정(사용자 결정).
  // 누른 문서는 다 열리기 전부터 음영. 비밀번호 변경·로그아웃은 회원 관리처럼 글자 링크로 (단추가 커서 로그아웃이 다음 줄로 밀렸다)
  const crumbsTop = async () => Math.round((await page.locator('#crumbs').boundingBox())!.y);
  // 문서를 열지 않았을 때는 빈 카드가 작아 목록이 위에 있다가, 처음 열 때 한 번 내려간다 (사용자 결정 2026-11-26). 문서를 바꿔 열 때는 움직이지 않는다
  const none = await crumbsTop();
  await open(page, 'footnote-01.hwp');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('#presence .row.me')).toHaveText(/마스터.*마스터.*보기/); // P4b: 편집기를 누르기 전에는 '보기'(누르면 '● 편집')
  const empty = await crumbsTop();
  expect(empty).toBeGreaterThan(none);
  // 다른 문서를 여는 동안 목록 위치를 매 프레임 잰다. 여는 시간이 보이도록 파일 받기를 늦춘다
  await page.evaluate(() => {
    const crumbs = document.getElementById('crumbs')!;
    const tops: number[] = [];
    (window as unknown as { __tops: number[] }).__tops = tops;
    const tick = () => { tops.push(crumbs.getBoundingClientRect().top); if (tops.length < 600) requestAnimationFrame(tick); };
    tick();
  });
  await page.route('**/api/file?path=biz_plan.hwp', async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.continue(); });
  await page.locator('#files button.open', { hasText: 'biz_plan.hwp' }).click();
  await expect(status(page)).toHaveAttribute('data-state', 'opening');
  await expect(page.locator('#files button.open[aria-current="true"]')).toHaveText(/biz_plan\.hwp/); // 여는 중에도 누른 문서에 음영
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await page.waitForTimeout(300);
  const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
  expect(tops.length).toBeGreaterThan(5);
  expect(new Set(tops.map((t) => Math.round(t)))).toEqual(new Set([empty]));

  // 계정 카드는 한 줄(얼굴 · 이름 · 회원 관리 · ⋯). 비밀번호 변경·사용 설명서·로그아웃은 ⋯ 메뉴에 (화면 현대화 2026-11-26, 사용자 결정. 진단은 2026-11-27 지움)
  const mid = async (sel: string) => { const b = (await page.locator(sel).boundingBox())!; return Math.round(b.y + b.height / 2); };
  const y = await mid('#who-av');
  expect(Math.abs((await mid('#admin-link')) - y)).toBeLessThanOrEqual(1);
  expect(Math.abs((await mid('#btn-menu')) - y)).toBeLessThanOrEqual(1);
  await expect(page.locator('#btn-logout')).toBeHidden();
  await page.locator('#btn-menu').click();
  await expect(page.locator('#btn-password')).toBeVisible();
  await expect(page.locator('#manual-link')).toBeVisible();
  await expect(page.locator('#btn-logout')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#account-menu')).toBeHidden();
});

test('화면 현대화: 문서 찾기(거르기·Ctrl+K·Enter로 열기)와 화면 색 고르기(자동·밝게·어둡게, 새로 고쳐도 유지)', async ({ page }) => {
  // 사용자 결정(2026-11-26): 문서 찾기, 색은 Windows 설정을 따르되 사람마다 밝게·어둡게 고름
  await page.keyboard.press('Control+k');
  await expect(page.locator('#file-search')).toBeFocused();
  await page.keyboard.type('foot');
  await expect(page.locator('#files li[data-name]:not([hidden])')).toHaveCount(1);
  await expect(page.locator('#files li[data-name]:not([hidden])')).toContainText('footnote-01.hwp');
  await page.keyboard.press('Enter'); // 하나뿐이면 바로 연다
  await expect(page.locator('#doc-name')).toHaveText('footnote-01.hwp');
  await expect(page.locator('#doc-type')).toHaveText('HWP');
  await page.locator('#file-search').fill('없는이름');
  await expect(page.locator('#files .nomatch')).toBeVisible();
  await page.locator('#file-search').press('Escape');
  await expect(page.locator('#files .nomatch')).toHaveCount(0);
  expect(await page.locator('#files li[data-name]:not([hidden])').count()).toBeGreaterThan(3);

  const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? 'auto');
  const side = () => page.evaluate(() => getComputedStyle(document.getElementById('side')!).backgroundColor);
  expect(await theme()).toBe('auto');
  await page.locator('#btn-menu').click();
  await page.locator('[data-theme-choice="dark"]').click();
  expect(await theme()).toBe('dark');
  expect(await side()).toBe('rgb(15, 22, 41)'); // 시안 B 패널 색
  await expect(page.locator('[data-theme-choice="dark"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  expect(await theme()).toBe('dark'); // 새로 고쳐도 유지
  await page.locator('#btn-menu').click();
  await page.locator('[data-theme-choice="light"]').click();
  expect(await side()).toBe('rgb(248, 249, 251)'); // 시안 A
  await page.locator('[data-theme-choice="auto"]').click();
  expect(await theme()).toBe('auto');
});

test('화면 현대화 2차: 목록에 고친 때, 첫 화면에 최근 문서, 알림은 편집 화면 위 가운데 토스트', async ({ page }) => {
  // 사용자 요청(2026-11-26): 고친 때·최근 문서·토스트. 토스트는 오른쪽 아래가 눈에 안 띄어 편집 화면 위 가운데로(같은 날 사용자 결정)
  await expect(page.locator('#files li', { hasText: 'footnote-01.hwp' }).locator('.when')).toHaveText(/방금|분 전|시간 전|어제|일 전|월 .*일|\d{4}\./);
  await expect(page.locator('#files li', { hasText: 'footnote-01.hwp' }).locator('.when')).toHaveAttribute('title', /고친 때: .*크기 \d+KB/);
  await open(page, 'footnote-01.hwp');
  await page.locator('#btn-close-doc').click();
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#recent-list .recent-item').first()).toContainText('footnote-01.hwp');
  await page.locator('#recent-list .recent-item', { hasText: 'footnote-01.hwp' }).click();
  await opened(page, 'footnote-01.hwp');
  // 알림: 가져오기 실패는 문서 카드 안내와 함께 토스트로도 뜨고, 닫기 단추로 닫힌다
  await page.locator('#import-file').setInputFiles({ name: '가짜2.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from('not a hwp') });
  const t = page.locator('#toasts .toast.error', { hasText: '가져오지 못했습니다' });
  await expect(t).toBeVisible();
  const box = (await t.boundingBox())!;
  const main = (await page.locator('main').boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (main.x + main.width / 2))).toBeLessThan(3); // 편집 화면 가운데
  expect(box.y).toBeGreaterThan(main.y + 120); // 편집기 도구 막대 아래
  expect(box.y).toBeLessThan(main.y + 220);
  await t.locator('.x').click();
  await expect(t).toHaveCount(0);
});

test('화면 현대화 3차: 끌어다 놓아 가져오기, 휴지통으로 옮기면 최근 문서에서도 빠짐, 최근 문서 ✕, 목록 정렬, 사람이 많으면 사람 목록만 스크롤', async ({ page }) => {
  // 사용자 요청(2026-11-26)
  // 끌어다 놓기: 화면을 덮는 안내가 뜨고, 놓으면 [가져오기]와 같이 문서 폴더에 넣고 연다
  const bytes = [...readFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url))];
  const dt = await page.evaluateHandle((b) => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(b)], '끌어온문서.hwp')); return d; }, bytes);
  await page.dispatchEvent('#files', 'dragenter', { dataTransfer: dt });
  await expect(page.locator('#drop-hint')).toBeVisible();
  await page.dispatchEvent('#drop-hint', 'drop', { dataTransfer: dt });
  await expect(page.locator('#drop-hint')).toBeHidden();
  await opened(page, '끌어온문서.hwp');
  // 사람이 많아도 문서 이름·저장 상태는 보이고, 사람 목록만 스크롤한다.
  // 줄을 채우고 재는 것을 한 번에 한다(사이에 방 알림이 오면 화면이 사람 목록을 다시 그려 채운 줄이 사라졌다, CI #112)
  const m = await page.evaluate(() => {
    const p = document.getElementById('presence')!;
    for (let i = 0; i < 12; i++) p.append(p.querySelector('.row')!.cloneNode(true));
    const card = document.getElementById('doc-info')!;
    return { overflow: p.scrollHeight > p.clientHeight, cardScroll: card.scrollTop, nameTop: document.getElementById('doc-name')!.getBoundingClientRect().top, cardTop: card.getBoundingClientRect().top };
  });
  expect(m.overflow).toBe(true);
  expect(m.cardScroll).toBe(0);
  expect(m.nameTop).toBeGreaterThanOrEqual(m.cardTop);
  await page.locator('#btn-close-doc').click();
  await expect(page.locator('#recent-list .recent-item').first()).toContainText('끌어온문서.hwp');
  // 빈 카드는 작다
  expect((await page.locator('#doc-info').boundingBox())!.height).toBeLessThan(100);
  // 목록 정렬: 고친 때순이면 방금 가져온 문서가 맨 위(폴더 다음), 이름순으로 되돌린다
  await expect(page.locator('#btn-sort')).toHaveText('이름순');
  await page.locator('#btn-sort').click();
  await expect(page.locator('#btn-sort')).toHaveText('고친 때순');
  await expect(page.locator('#files li.file').first()).toContainText('끌어온문서.hwp');
  await page.locator('#btn-sort').click();
  await expect(page.locator('#btn-sort')).toHaveText('이름순');
  // 휴지통으로 옮기면 최근 문서에서도 빠진다
  page.once('dialog', (d) => d.accept());
  await page.locator('#files li', { hasText: '끌어온문서.hwp' }).locator('.del').click();
  await expect(page.locator('#files li', { hasText: '끌어온문서.hwp' })).toHaveCount(0);
  await expect(page.locator('#recent-list .recent-item', { hasText: '끌어온문서.hwp' })).toHaveCount(0);
  // 최근 문서 ✕는 목록에서만 뺀다(문서는 그대로)
  await open(page, 'biz_plan.hwp');
  await page.locator('#btn-close-doc').click();
  const row = page.locator('#recent-list .recent-row', { hasText: 'biz_plan.hwp' });
  await row.hover();
  await row.locator('.recent-x').click();
  await expect(page.locator('#recent-list .recent-item', { hasText: 'biz_plan.hwp' })).toHaveCount(0);
  await expect(page.locator('#files li', { hasText: 'biz_plan.hwp' })).toHaveCount(1);
});

test('설치판 확인(2026-11-27): 공유 폴더를 보며 가져오거나 새 문서를 만들면 공유 폴더에 들어가고, 닫은 뒤 휴지통으로 보내도 빈 카드의 안내가 깨지지 않는다', async ({ page }) => {
  // 사용자 보고: 공유 폴더에서 [가져오기]를 해도 맨 위로 들어갔다 / 문서를 닫고 휴지통으로 보내면 빈 카드에 안내가 좁은 세로 칸으로 깨졌다
  await page.locator('#files li.dir', { hasText: '공유' }).locator('button.open').click();
  await expect(page.locator('#crumbs')).toContainText('공유');
  await page.locator('#import-file').setInputFiles({ name: '공유로가져옴.hwp', mimeType: 'application/octet-stream', buffer: readFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url)) });
  await opened(page, '공유로가져옴.hwp');
  await expect(page.locator('#crumbs')).toContainText('공유');
  await expect(page.locator('#files li', { hasText: '공유로가져옴.hwp' })).toHaveCount(1);
  expect(readdirSync(join(E2E_DOCS, '공유'))).toContain('공유로가져옴.hwp');
  expect(readdirSync(E2E_DOCS)).not.toContain('공유로가져옴.hwp');
  // [새 문서]도 지금 보는 폴더에 (사용자 결정 2026-11-27)
  page.once('dialog', (d) => d.accept('공유새문서'));
  await page.locator('#btn-new').click();
  await opened(page, '공유새문서.hwp');
  await expect(page.locator('#crumbs')).toContainText('공유');
  expect(readdirSync(join(E2E_DOCS, '공유'))).toContain('공유새문서.hwp');
  expect(readdirSync(E2E_DOCS)).not.toContain('공유새문서.hwp');
  // 닫고 휴지통으로: 빈 카드에 안내가 카드 폭 그대로 보이고, 빈 카드 그림·글은 숨는다
  await page.locator('#btn-close-doc').click();
  page.once('dialog', (d) => d.accept());
  await page.locator('#files li', { hasText: '공유로가져옴.hwp' }).locator('.del').click();
  await expect(page.locator('#message')).toContainText('휴지통');
  const card = (await page.locator('#doc-info').boundingBox())!;
  const msg = (await page.locator('#message').boundingBox())!;
  expect(msg.width).toBeGreaterThan(card.width - 40);
  expect(await page.locator('#doc-info').evaluate((e) => getComputedStyle(e, '::after').display)).toBe('none');
  expect(await page.locator('#doc-info').evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  rmSync(join(E2E_DOCS, '공유', '공유새문서.hwp'), { force: true }); // 공유 폴더를 쓰는 다른 시험에 남지 않게
});

test('여는 중에 다른 문서를 누르면 그 문서만 열린다: 앞 문서의 함께 고치기 기록이 새 문서에 들어가지 않는다', async ({ page }) => {
  // 설명서 그림을 찍다 찾음(2026-12-02): 새로 고침으로 지난 문서를 되여는 중에 다른 문서를 누르면, 편집기에는 새 문서가 열렸는데
  // 앞 문서의 함께 고치기 연결이 남아 앞 문서의 편집 기록을 새 문서에 적용했다(이름은 새 문서, 내용엔 앞 문서의 글)
  const A = '겹침A.hwp';
  const B = 'hwp-img-001.hwp';
  copyFileSync(join(E2E_DOCS, 'footnote-01.hwp'), join(E2E_DOCS, A));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await open(page, A);
  await type(page, 'ZZQ겹침');
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  // 새로 고침 → 지난 문서(A)를 되여는 사이에 B 를 누른다
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await page.locator('#files button.open', { hasText: B }).click();
  await opened(page, B);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await page.waitForTimeout(2500); // 앞 문서의 기록 따라잡기가 끼어들 틈
  const bytes = await page.evaluate(() => {
    const w = (document.querySelector('#editor iframe') as HTMLIFrameElement).contentWindow as unknown as { rhwpStudio: { exportForSave(f: string): { bytes: Uint8Array } } };
    return Array.from(w.rhwpStudio.exportForSave('hwp').bytes);
  });
  expect(contains(new Uint8Array(bytes), 'ZZQ')).toBe(false);
  await expect(page.locator('#doc-name')).toHaveText(B);
  expect(contains(disk(B), 'ZZQ')).toBe(false);
  await page.locator('#btn-close-doc').click();
  rmSync(join(E2E_DOCS, A), { force: true });
});

test('사용 설명서: ⋯ 메뉴에서 새 탭으로 열리고, 로그인 없이도 읽힌다(차례·장), 진단 페이지는 없다', async ({ page, context }) => {
  // 사용자 요청(2026-11-27): 매뉴얼 작성·열람, 꼭 필요하지 않은 진단 기능은 지움
  await page.locator('#btn-menu').click();
  const [tab] = await Promise.all([context.waitForEvent('page'), page.locator('#manual-link').click()]);
  await tab.waitForLoadState();
  await expect(tab).toHaveTitle('hwpRo 사용 설명서');
  await expect(tab.locator('nav a').first()).toBeVisible();
  expect(await tab.locator('main h2').count()).toBeGreaterThanOrEqual(10);
  await expect(tab.locator('main')).toContainText('숨은 기능');
  await tab.close();
  const anon = await page.request.get('/manual.html', { headers: { cookie: '' } });
  expect(anon.status()).toBe(200);
  expect((await page.request.get('/diag.html')).status()).toBe(404);
});

test('한컴·오피스에서 복사한 HTML을 붙이면 꾸밈 정보(v\\:* {behavior…})가 글자로 들어가지 않고 내용만 들어간다', async ({ page }) => {
  // 사용자 보고(2026-11-04): 한컴에서 표·그림을 복사해 붙이면 "v\:* {behavior:url(#default#vml);}" 같은 줄 4개만 들어갔다
  const name = '붙여넣기.hwp';
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, name));
  try {
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    const box = (await page.locator('#editor iframe').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 392);
    const studio = page.frames().find((f) => f.url().includes('/studio/'))!;
    await studio.evaluate(() => {
      const html = '<html><head><style>v\\:* {behavior:url(#default#vml);}\no\\:* {behavior:url(#default#vml);}</style></head><body><!--StartFragment-->'
        + '<style>.shape {behavior:url(#default#vml);}</style><table border="1"><tr><td><p>업무구성도붙임</p>'
        + '<!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:/Temp/a.png"/></v:shape><![endif]--></td></tr></table><!--EndFragment--></body></html>';
      const data = new DataTransfer();
      data.setData('text/html', html);
      data.setData('text/plain', '업무구성도붙임');
      (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => contains(disk(name), '업무구성도붙임'), { timeout: 15_000 }).toBe(true);
    expect(contains(disk(name), 'behavior')).toBe(false);
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

test('한컴 표째 복사를 표 칸 안에 붙이면 중첩 표(글자처럼 취급)로 들어가고 그 칸 안에 그림이 든다, 되돌리면 원래대로', async ({ page }) => {
  // 체크리스트 [297]: 종전에는 칸 안에 붙이면 표 틀이 글자로 풀렸다. 본문 임시 문단에서 맞춘 뒤 엔진 안 복사로 칸 안에 옮긴다
  const name = '칸안표붙여넣기.hwp';
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, name));
  try {
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    const original = disk(name);
    const box = (await page.locator('#editor iframe').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 392); // 첫머리 제목 표 칸 안
    const studio = page.frames().find((f) => f.url().includes('/studio/'))!;
    await studio.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 120; canvas.height = 80;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#3a7'; ctx.fillRect(0, 0, 120, 80);
      const base64 = canvas.toDataURL('image/png').split(',')[1];
      const html = '<html><head></head><body><!--StartFragment-->'
        + '<p><table><tr><td><p>칸안표글<!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:/Temp/Hnc/BinData/EMB1.bmp"/></v:shape><![endif]-->'
        + '<![if !vml]><img src="file:///C:/Temp/tmp1.jpg" width="200pt" height="120pt"/><![endif]></p><p>&nbsp;</p></td></tr></table></p>'
        + `<div id='hwpEditorBoardContent' data-hjsonver='1.0'><!--[data-hwpjson]{\r"cs": {\r"02": { "cc": 11, "tw": 1, "pta": true, "pvr": 2, "phr": 3, "pfw": true, "pao": false, "tr": [ [ { "so": "09" } ] ] },\r"03": { "cc": 11, "tw": 1, "pta": false, "pvr": 2, "phr": 2, "pfw": true, "pao": false, "rc": { "cw": 15000, "ch": 9000, "img": { "bi": "01DD.png" } } }\r},\r"bi": [\r{\r"ty": "image/png",\r"sr": "01DD.png"\r}\r],\r"bidt": {\r"01DD.png": "${base64}"\r}\r}--></div>`
        + '<!--EndFragment--></body></html>';
      const data = new DataTransfer();
      data.setData('text/html', html);
      (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => contains(disk(name), '칸안표글'), { timeout: 15_000 }).toBe(true);
    await expect(studio.locator('text=표 틀 없이')).toHaveCount(0); // 글자로 풀었다는 안내가 뜨지 않는다
    const saved = new (loadEngine().HwpDocument)(disk(name));
    // 붙인 글이 든 곳: 바깥 표 칸 → 중첩 표 칸 경로 (경로가 두 걸음이면 중첩 표 안이다)
    const [hit] = JSON.parse(saved.searchAllText('칸안표글', false, true)) as { para: number; cellPath: unknown[] }[];
    expect(hit.cellPath).toHaveLength(2);
    const path = JSON.stringify(hit.cellPath);
    const t = JSON.parse(saved.getTablePropertiesByPath(0, hit.para, path));
    const pic = JSON.parse(saved.getCellPicturePropertiesByPath(0, hit.para, path, 0));
    const found = [JSON.stringify({ tac: t.treatAsChar, pic: [pic.treatAsChar, pic.textWrap, pic.width] })];
    expect(found).toEqual([JSON.stringify({ tac: true, pic: [false, 'TopAndBottom', 15000] })]);
    expect(saved.getParagraphCount(0)).toBe(new (loadEngine().HwpDocument)(original).getParagraphCount(0)); // 본문 임시 문단이 남지 않았다
    saved.free();
    await page.locator('#editor iframe').screenshot({ path: test.info().outputPath('칸안표.png') });
    // 되돌리기: 붙이기 전 문서로 돌아간다
    await page.keyboard.press('Control+z');
    await expect.poll(() => contains(disk(name), '칸안표글'), { timeout: 15_000 }).toBe(false);
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

test('한컴에서 표 틀째 복사한 큰 그림을 붙이면 표(글자처럼 취급) 칸 안에 그림이 원래 배치로 들어간다', async ({ page }) => {
  // 사용자 보고(2026-11-04): 업무구성도 그림을 감싼 표와 함께 복사해 붙이면 아무것도 들어가지 않았다.
  // 실제 클립보드(2026-11-05): 그림은 file: 주소이고 데이터는 끝의 [data-hwpjson] 주석 안에 있어 HTML이 엔진 한도(400KB)를 넘었다.
  // 머리의 조건부 주석은 "<![endif]" 다음 줄에 "-->"가 있다. 표·그림의 원래 배치는 hwpjson cs 에 있다(표는 글자처럼 취급, 그림은 위아래 — 사용자 요청 2026-11-05)
  const name = '그림붙여넣기.hwp';
  copyFileSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(E2E_DOCS, name));
  try {
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    const before = disk(name).length;
    const box = (await page.locator('#editor iframe').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 560); // 본문 문단 (392는 첫머리 표 칸 안)
    const studio = page.frames().find((f) => f.url().includes('/studio/'))!;
    const size = await studio.evaluate(() => {
      // 무늬가 무작위라 잘 줄지 않는 큰 그림 (PNG 약 1MB)
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 500;
      const ctx = canvas.getContext('2d')!;
      const img = ctx.createImageData(500, 500);
      for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
      ctx.putImageData(img, 0, 0);
      const base64 = canvas.toDataURL('image/png').split(',')[1];
      const html = '<html><head><!--[if !mso]>\n<style>\nv\\:* {behavior:url(#default#vml);}\n</style>\n<![endif]\n--></head><body><!--StartFragment-->'
        + '<p><table><tr><td><p><!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:/Temp/Hnc/BinData/EMB1.bmp"/></v:shape><![endif]-->'
        + '<![if !vml]><img src="file:///C:/Temp/tmp1.jpg" width="468pt" height="323pt"/><![endif]></p><p>&nbsp;</p></td></tr></table></p>'
        + `<div id='hwpEditorBoardContent' data-hjsonver='1.0'><!--[data-hwpjson]{\r"cs": {\r"02": { "cc": 11, "tw": 1, "pta": true, "pvr": 2, "phr": 3, "pfw": true, "pao": false, "tr": [ [ { "so": "09" } ] ] },\r"03": { "cc": 11, "tw": 1, "pta": false, "pvr": 2, "phr": 2, "pfw": true, "pao": false, "rc": { "cw": 35000, "ch": 35000, "img": { "bi": "01DD.png" } } }\r},\r"bi": [\r{\r"ty": "image/png",\r"sr": "01DD.png"\r}\r],\r"bidt": {\r"01DD.png": "${base64}"\r}\r}--></div>`
        + '<!--EndFragment--></body></html>';
      const data = new DataTransfer();
      data.setData('text/html', html);
      (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      return html.length;
    });
    expect(size).toBeGreaterThan(400_000); // 엔진 한도를 넘는 경우를 시험한다
    await expect.poll(() => disk(name).length - before, { timeout: 15_000 }).toBeGreaterThan(300_000); // 그림이 들어가 저장됐다
    expect(contains(disk(name), 'behavior')).toBe(false);
    expect(contains(disk(name), 'hwpro-img')).toBe(false); // 그림 자리 표시 글자가 남지 않았다
    const saved = new (loadEngine().HwpDocument)(disk(name));
    const placed: string[] = [];
    for (let para = 0; para < saved.getParagraphCount(0); para++) {
      JSON.parse(saved.getControlTextPositions(0, para)).forEach((_: number, ci: number) => {
        try {
          const t = JSON.parse(saved.getTableProperties(0, para, ci));
          const pic = JSON.parse(saved.getCellPicturePropertiesByPath(0, para, JSON.stringify([{ controlIndex: ci, cellIndex: 0, cellParaIndex: 0 }]), 0));
          placed.push(JSON.stringify({ tac: t.treatAsChar, fill: t.fillType, pic: [pic.treatAsChar, pic.textWrap, pic.vertRelTo, pic.horzRelTo, pic.restrictInPage, pic.width] }));
        } catch { /* 표가 아니거나 칸 안 그림 없음 */ }
      });
    }
    saved.free();
    expect(placed).toEqual([JSON.stringify({ tac: true, fill: 'none', pic: [false, 'TopAndBottom', 'Para', 'Column', true, 35000] })]);
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

for (const [name, sample] of [['변경추적.hwp', 'issue5169_viewtext_changetracking.hwp'], ['변경추적.hwpx', 'issue5169_changetracking.hwpx']]) test(`한/글 변경 추적이 켜진 문서는 읽기 전용으로 열리고, 안내가 뜨며, 쳐도 파일이 그대로다: ${name}`, async ({ page }) => {
  // 전수 점검: 엔진이 변경 추적 문서를 저장하면 고치지 않아도 HWP 는 한/글이 열다 멈추고(2026-12-03), HWPX 는 변경 기록이 사라지며 지운 글이 되살아난다(2026-12-04) → 보기만 (사용자 결정)
  copyFileSync(new URL(`../fixtures/samples/${sample}`, import.meta.url), join(E2E_DOCS, name));
  try {
    const before = disk(name);
    await page.reload();
    await open(page, name);
    await expect(status(page)).toHaveAttribute('data-state', 'readonly');
    await expect(status(page)).toHaveText('읽기 전용');
    await expect(status(page)).toHaveAttribute('title', /한\/글에서 변경 추적을 끄고/);
    // 안내는 문서 위 띠에 다 보이고, 띠가 편집 화면을 가리지 않으며, 왼쪽 문서 카드는 넘치지 않는다 (사용자 결정 2026-12-11)
    const band = page.locator('#doc-band');
    await expect(band).toBeVisible();
    await expect(band).toHaveAttribute('data-kind', 'warn');
    await expect(band).toContainText('변경 추적이 켜진 문서라 보기만 됩니다.');
    expect(await page.evaluate(() => {
      const b = document.getElementById('doc-band')!, e = document.getElementById('editor')!, c = document.getElementById('doc-info')!;
      return { below: e.getBoundingClientRect().top >= b.getBoundingClientRect().bottom - 0.5, fits: c.scrollHeight <= c.clientHeight + 1, msg: document.getElementById('message')!.textContent };
    })).toEqual({ below: true, fits: true, msg: '' });
    await type(page, '가나다');
    await page.waitForTimeout(4_000); // 자동 저장(2초)이 돌 만큼
    expect(disk(name)).toEqual(before);
    expect(backups(name)).toEqual([]);
    await expect(status(page)).toHaveAttribute('data-state', 'readonly');
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

// 변경 추적만 켜 두고 기록은 없는 문서: 막지 않고 문서 위 띠로 알리기만 한다. 띠를 닫으면 편집 화면이 위로 붙고, 다른 문서를 열면 걷힌다 (사용자 결정 2026-12-11)
test('변경 추적만 켜진 문서는 고칠 수 있고, 문서 위 띠로 알린다', async ({ page }) => {
  const name = '추적켜짐.hwpx';
  copyFileSync(new URL('../fixtures/samples/trackchange-on-norecord.hwpx', import.meta.url), join(E2E_DOCS, name));
  try {
    const before = disk(name);
    await page.reload();
    await open(page, name);
    const band = page.locator('#doc-band');
    await expect(band).toBeVisible();
    await expect(band).toHaveAttribute('data-kind', 'info');
    await expect(band).toContainText('변경 기록으로 남지 않고');
    await type(page, '가나다');
    await expect.poll(() => Buffer.compare(disk(name), before), { timeout: 20_000 }).not.toBe(0); // 막지 않고 저장했다
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    const top = () => page.evaluate(() => document.getElementById('editor')!.getBoundingClientRect().top - document.querySelector('main')!.getBoundingClientRect().top);
    expect(await top()).toBeGreaterThan(20);
    await page.locator('#btn-band-close').click();
    await expect(band).toBeHidden();
    expect(await top()).toBe(0);
    await page.reload();
    await open(page, name);
    await expect(band).toBeVisible();
    await open(page, 'footnote-01.hwp');
    await expect(band).toBeHidden();
  } finally {
    rmSync(join(E2E_DOCS, name), { force: true });
  }
});

// 판 번호가 계정 메뉴 맨 아래와 로그인 화면에 보인다. package.json 과 같은 번호 (사용자 요청 2026-12-14)
test('판 번호를 계정 메뉴와 로그인 화면에 보인다', async ({ page }) => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  await page.locator('#btn-menu').click();
  await expect(page.locator('#menu-version')).toBeVisible();
  await expect(page.locator('#menu-version')).toHaveText(`hwpRo ${version}`);
  await expect(page.locator('#form-login .app-version')).toHaveText(`hwpRo ${version}`);
});

test('폰을 앱처럼: 홈 화면 설치용 manifest·아이콘을 주고, 앱으로 열리면 탭 번호를 남겨 로그인을 이어 간다', async ({ page, browser, baseURL }) => {
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest).toMatchObject({ name: 'hwpRo', display: 'standalone', start_url: '/' });
  for (const icon of manifest.icons) {
    const res = await page.request.get(icon.src);
    expect(res.headers()['content-type'], icon.src).toBe('image/png');
  }
  expect((await page.request.get(await page.locator('link[rel=apple-touch-icon]').getAttribute('href') ?? '')).ok()).toBe(true);
  // 앱으로 열린 창(display-mode: standalone)은 탭 번호를 localStorage 에 둔다. 브라우저 탭은 sessionStorage 그대로
  expect(await page.evaluate(() => localStorage.getItem('hwpro-tab'))).toBeNull();
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const app = await context.newPage();
  await app.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q === '(display-mode: standalone)' ? { ...real(q), matches: true } : real(q));
  });
  await app.goto('/');
  await expect(app.locator('#form-login')).toBeVisible();
  expect(await app.evaluate(() => localStorage.getItem('hwpro-tab'))).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  await context.close();
});
