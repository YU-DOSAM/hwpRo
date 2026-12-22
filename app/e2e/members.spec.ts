// 회원 흐름: 마스터가 회원을 만들고, 회원은 회원 출입구(같은 네트워크)로 임시 비밀번호를 써서 들어와 비밀번호를 바꾸고 공유 폴더만 본다.
// 권한·사용 중지·초기화가 바로 적용되고, 마스터는 회원 출입구에서 로그인할 수 없다
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { lanAddresses } from '../server/src/main.ts';
import { MASTER_TAB } from './fixtures.ts';
import { E2E_DOCS, E2E_LAN_PORT, E2E_LAN_URL, E2E_MASTER_PW, E2E_MASTER_STATE } from './workdir.ts';

const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

// 마스터 화면(회원 관리)에서 회원을 추가하고, 안내문에서 임시 비밀번호를 읽는다
async function addMember(page: Page, id: string, name: string, role: '편집자' | '열람자') {
  await page.goto('/admin.html');
  await ready(page);
  const form = page.locator('#form-add');
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('성명').fill(name);
  await form.getByLabel('권한').selectOption({ label: role });
  await form.getByRole('button', { name: '추가' }).click();
  await expect(page.locator('#issued')).toBeVisible();
  const text = await page.locator('#issued-text').textContent();
  expect(text).toContain(`아이디: ${id}`);
  // 안내문 주소는 회원 출입구 주소다 (이 PC의 네트워크 IP와 회원 출입구 포트)
  expect(text).toContain(`접속 주소: http://${lanAddresses()[0]}:${E2E_LAN_PORT}/`);
  // 인증서가 없는 회원 출입구(http)라 인증서 줄은 없다. 폰으로 찍을 QR 이 함께 나온다
  expect(text).not.toContain('사내 인증서');
  await expect(page.locator('#issued-qr svg')).toBeVisible();
  return /임시 비밀번호: (\S+)/.exec(text!)![1];
}

// 로그인하지 않은 새 브라우저. 기본은 회원 출입구로 들어오는 다른 PC 역할이다
async function stranger(browser: Browser, baseURL = E2E_LAN_URL) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 1400, height: 900 } });
  return context.newPage();
}

async function signIn(page: Page, id: string, password: string) {
  const form = page.locator('#form-login');
  await expect(form).toBeVisible();
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('비밀번호').fill(password);
  await form.getByRole('button', { name: '로그인' }).click();
}

async function changeFirstPassword(page: Page, next: string) {
  const form = page.locator('#form-change');
  await expect(form.locator('h2')).toHaveText('처음 접속했습니다. 비밀번호를 바꾸세요');
  await expect(form.getByRole('button', { name: '취소' })).toBeHidden();
  await expect(form.getByLabel('지금 비밀번호')).toBeHidden();
  await form.getByLabel('새 비밀번호 (8자 이상)').fill(next);
  await form.getByLabel('새 비밀번호 확인').fill(next);
  await form.getByRole('button', { name: '바꾸기' }).click();
}

// 회원으로 처음 들어와 비밀번호를 바꾸고 목록까지 본다
async function firstLogin(browser: Browser, id: string, temp: string, next: string) {
  const page = await stranger(browser);
  await page.goto('/');
  await signIn(page, id, temp);
  await changeFirstPassword(page, next);
  await ready(page);
  return page;
}

const memberRow = (page: Page, id: string) => page.locator(`#users tr[data-id="${id}"]`);

test('로그인하지 않으면 로그인 창만 보이고, 틀린 비밀번호는 거절한다', async ({ browser, baseURL }) => {
  const page = await stranger(browser, baseURL!);
  await page.goto('/');
  await signIn(page, 'Master', 'wrong-password');
  await expect(page.locator('#form-login .error')).toHaveText('아이디 또는 비밀번호가 맞지 않습니다.');
  await expect(page.locator('#files button.open')).toHaveCount(0);
  await expect(page.locator('#form-setup')).toBeHidden();
  // 마스터 PC 로그인 창에는 마스터 비밀번호를 잊었을 때 갈 길이, 회원 출입구에는 '마스터에게 문의'만 보인다
  await expect(page.locator('#login-hint')).toContainText('마스터 비밀번호 재설정');
  const member = await stranger(browser);
  await member.goto('/');
  await expect(member.locator('#login-hint')).toHaveText('아이디나 비밀번호를 모르면 마스터에게 문의하세요.');
  // 바탕 화면 아이콘 만들기(H28): 회원 출입구 Windows 탭에만 보이고, 받은 .cmd 에 들어온 주소가 담긴다. 마스터 PC 에는 없다
  await expect(page.locator('#login-shortcut')).toBeHidden();
  if (process.platform === 'win32') {
    const [download] = await Promise.all([member.waitForEvent('download'), member.locator('#login-shortcut').click()]);
    expect(download.suggestedFilename()).toBe('hwpRo-shortcut.cmd');
    expect(readFileSync((await download.path())!, 'utf8')).toContain(`$Url = '${new URL(member.url()).origin}/'`);
  }
  await member.context().close();
  await page.context().close();
});

test('편집자: 임시 비밀번호로 들어와 비밀번호를 바꾸고, 공유 폴더 문서만 보고 고쳐 저장한다', async ({ page, browser }) => {
  const temp = await addMember(page, 'kim', '김편집', '편집자');
  await expect(memberRow(page, 'kim').locator('td.state-waiting')).toContainText('첫 접속 대기');
  await expect(page.locator('#issued-local')).toBeHidden();

  const member = await stranger(browser);
  await member.goto('/');
  await signIn(member, 'kim', temp);
  // 비밀번호 확인이 다르면 거절
  const form = member.locator('#form-change');
  await form.getByLabel('새 비밀번호 (8자 이상)').fill('kim-pass-123');
  await form.getByLabel('새 비밀번호 확인').fill('kim-pass-124');
  await form.getByRole('button', { name: '바꾸기' }).click();
  await expect(form.locator('.error')).toHaveText('두 비밀번호가 서로 다릅니다.');
  await changeFirstPassword(member, 'kim-pass-123');
  await ready(member);

  await expect(member.locator('#who')).toHaveText('김편집 · 편집자');
  await expect(member.locator('#crumbs')).toHaveText('공유 폴더');
  await expect(member.locator('#files button.open')).toHaveText(['고시 그림.hwp', '고시 HML.hwp', '열람자용.hwp', '편집자용.hwp']);
  await expect(member.locator('#admin-link')).toBeHidden();
  await expect(member.locator('#settings-link')).toBeHidden();
  // 편집자도 공유 폴더에 새 문서·가져오기를 한다. 마스터가 넣은 문서는 지우지 못한다(H34)
  await expect(member.locator('#import-bar')).toBeVisible();
  await expect(member.locator('#files button.del')).toHaveCount(0);

  const before = readFileSync(join(E2E_DOCS, '공유', '편집자용.hwp'));
  await member.locator('#files button.open', { hasText: '편집자용.hwp' }).click();
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'saved');
  const box = (await member.locator('#editor iframe').boundingBox())!;
  await member.mouse.click(box.x + box.width / 2, box.y + 392);
  await member.keyboard.type('편집자');
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'dirty');
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  expect(readFileSync(join(E2E_DOCS, '공유', '편집자용.hwp')).equals(before)).toBe(false);

  // 편집자가 새로 만든 문서는 공유 폴더에 생기고, 그 편집자는 그 문서만 지울 수 있다(H34)
  member.once('dialog', (d) => d.accept('김 새 문서'));
  await member.locator('#btn-new').click();
  await expect(member.locator('#files button.open', { hasText: '김 새 문서.hwp' })).toBeVisible();
  expect(existsSync(join(E2E_DOCS, '공유', '김 새 문서.hwp'))).toBe(true);
  await expect(member.locator('#files button.del')).toHaveCount(1);
  member.once('dialog', (d) => d.accept());
  await member.locator('#files li', { hasText: '김 새 문서.hwp' }).locator('.del').click();
  await expect(member.locator('#files li', { hasText: '김 새 문서.hwp' })).toHaveCount(0);
  await expect(member.locator('#message')).toContainText('목록에서 지웠습니다');
  expect(existsSync(join(E2E_DOCS, '공유', '김 새 문서.hwp'))).toBe(false);

  // 회원 관리 화면은 마스터만
  await member.goto('/admin.html');
  await expect(member.locator('#denied')).toBeVisible();
  await expect(member.locator('#form-add')).toBeHidden();

  await page.reload();
  await expect(memberRow(page, 'kim').locator('td.state-active')).toHaveText('사용 중');
  await member.context().close();
});

test('열람자: 문서는 읽기 전용으로 열리고, 고쳐도 저장되지 않는다', async ({ page, browser }) => {
  const temp = await addMember(page, 'lee', '이열람', '열람자');
  const member = await firstLogin(browser, 'lee', temp, 'lee-pass-123');
  const before = readFileSync(join(E2E_DOCS, '공유', '열람자용.hwp'));
  await member.locator('#files button.open', { hasText: '열람자용.hwp' }).click();
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'readonly');
  await expect(member.locator('#status')).toHaveText('읽기 전용');
  await expect(member.locator('#presence .row.me .state')).toHaveText('읽기'); // 권한·상태로 충분해 안내 문구는 없앴다 (사용자 요청 2026-11-04)
  await expect(member.locator('#presence .row.me .role')).toHaveText('열람자');
  await expect(member.locator('#import-bar')).toBeHidden(); // 열람자는 문서를 넣지 못한다(H34)
  await expect(member.locator('#message')).toHaveText('');
  const box = (await member.locator('#editor iframe').boundingBox())!;
  await member.mouse.click(box.x + box.width / 2, box.y + 392);
  await member.keyboard.type('열람자');
  await member.waitForTimeout(4000);
  await expect(member.locator('#status')).toHaveAttribute('data-state', 'readonly');
  expect(readFileSync(join(E2E_DOCS, '공유', '열람자용.hwp')).equals(before)).toBe(true);
  await member.context().close();
});

test('마스터가 사용 중지하면 회원의 다음 동작에서 바로 로그인 창으로 돌아가고, 다시 들어올 수 없다', async ({ page, browser }) => {
  const temp = await addMember(page, 'park', '박회원', '편집자');
  const member = await firstLogin(browser, 'park', temp, 'park-pass-123');
  await expect(member.locator('#files button.open')).not.toHaveCount(0);

  page.once('dialog', (d) => d.accept());
  await memberRow(page, 'park').getByRole('button', { name: '사용 중지' }).click();
  await expect(memberRow(page, 'park').locator('td.state-disabled')).toHaveText('사용 중지');

  await member.locator('#files button.open', { hasText: '편집자용.hwp' }).click();
  await expect(member.locator('#form-login')).toBeVisible();
  await expect(member.locator('#form-login .notice')).toHaveText('로그인이 끊겼습니다. 다시 로그인하세요.');
  await signIn(member, 'park', 'park-pass-123');
  await expect(member.locator('#form-login .error')).toContainText('사용이 중지된 아이디');

  // 다시 사용하게 하면 들어올 수 있다
  await memberRow(page, 'park').getByRole('button', { name: '다시 사용' }).click();
  await expect(memberRow(page, 'park').locator('td.state-active')).toHaveText('사용 중');
  await member.locator('#form-login').getByRole('button', { name: '로그인' }).click();
  await expect(member.locator('#auth')).toBeHidden();
  await member.context().close();
});

test('비밀번호 초기화: 새 임시 비밀번호를 한 번 보여 주고, 회원은 그것으로 들어와 다시 바꿔야 한다', async ({ page, browser }) => {
  const temp = await addMember(page, 'choi', '최회원', '편집자');
  const member = await firstLogin(browser, 'choi', temp, 'choi-pass-123');

  page.once('dialog', (d) => d.accept());
  await memberRow(page, 'choi').getByRole('button', { name: '비밀번호 초기화' }).click();
  await expect(page.locator('#issued-title')).toContainText('새 임시 비밀번호');
  const fresh = /임시 비밀번호: (\S+)/.exec((await page.locator('#issued-text').textContent())!)![1];
  expect(fresh).not.toBe(temp);
  await page.locator('#btn-issued-close').click();
  await expect(page.locator('#issued')).toBeHidden();

  await member.reload();
  await signIn(member, 'choi', 'choi-pass-123');
  await expect(member.locator('#form-login .error')).toHaveText('아이디 또는 비밀번호가 맞지 않습니다.');
  await signIn(member, 'choi', fresh);
  await changeFirstPassword(member, 'choi-pass-456');
  await ready(member);
  await member.context().close();
});

test('수정·삭제: 권한을 바꾸면 다음 로그인부터 적용되고, 삭제한 회원은 들어올 수 없다. 마스터 줄에는 관리 버튼이 없다', async ({ page, browser }) => {
  const temp = await addMember(page, 'jung', '정회원', '열람자');
  await expect(memberRow(page, 'Master').getByRole('button')).toHaveCount(0);

  await memberRow(page, 'jung').getByRole('button', { name: '수정' }).click();
  const dialog = page.locator('#edit');
  await dialog.getByLabel('성명').fill('정편집');
  await dialog.getByLabel('권한').selectOption({ label: '편집자' });
  await dialog.getByLabel('메모').fill('기획팀');
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await expect(memberRow(page, 'jung')).toContainText('정편집');
  await expect(memberRow(page, 'jung')).toContainText('편집자');
  await expect(memberRow(page, 'jung')).toContainText('기획팀');

  const member = await firstLogin(browser, 'jung', temp, 'jung-pass-123');
  await expect(member.locator('#who')).toHaveText('정편집 · 편집자');

  page.once('dialog', (d) => d.accept());
  await memberRow(page, 'jung').getByRole('button', { name: '삭제' }).click();
  await expect(memberRow(page, 'jung')).toHaveCount(0);
  await member.reload();
  await signIn(member, 'jung', 'jung-pass-123');
  await expect(member.locator('#form-login .error')).toHaveText('아이디 또는 비밀번호가 맞지 않습니다.');
  await member.context().close();
});

test('로그아웃하면 로그인 창으로 돌아가고, 같은 아이디로 다시 들어올 수 있다', async ({ browser, baseURL }) => {
  // 한 아이디는 한 곳에서만 로그인하므로(2026-11-03), 여기서 로그인하면 다른 시험이 쓰는 마스터 로그인이 끊긴다.
  // 그래서 같은 탭 번호로 들어와 시험하고, 끝에 새 로그인을 저장해 뒤 시험이 이어 쓰게 한다
  const page = await stranger(browser, baseURL!);
  await page.context().addInitScript((tab) => sessionStorage.setItem('hwpro-tab', tab), MASTER_TAB);
  await page.goto('/');
  await signIn(page, 'Master', E2E_MASTER_PW);
  await ready(page);
  await page.locator('#btn-menu').click(); // 로그아웃은 계정 메뉴(⋯) 안 (화면 현대화 2026-11-26)
  await page.locator('#btn-logout').click();
  await expect(page.locator('#form-login')).toBeVisible();
  await signIn(page, 'master', E2E_MASTER_PW);
  await ready(page);
  await expect(page.locator('#who')).toHaveText('마스터 · 마스터');
  await page.context().storageState({ path: E2E_MASTER_STATE });
  await page.context().close();
});

test('탭별 로그인: 새 탭은 로그인부터 하고, 같은 아이디로 로그인하면 앞 탭은 이유와 함께 로그아웃되며, 다른 회원은 함께 쓴다', async ({ page, browser }) => {
  // 사용자 요청(2026-11-03): 001로 로그인한 창에서 새 탭을 열면 로그인 창. 001로 로그인하면 앞 창은 로그아웃, 002면 상관없음
  const t1 = await addMember(page, 'tab1', '탭일', '편집자');
  const t2 = await addMember(page, 'tab2', '탭이', '편집자');
  const first = await firstLogin(browser, 'tab1', t1, 'tab1-pass-123');
  await expect(first.locator('#who')).toHaveText('탭일 · 편집자');

  // 같은 브라우저(같은 쿠키 상자)의 새 탭
  const second = await first.context().newPage();
  await second.goto('/');
  await expect(second.locator('#form-login')).toBeVisible();
  await signIn(second, 'tab1', 'tab1-pass-123');
  await ready(second);
  await expect(second.locator('#who')).toHaveText('탭일 · 편집자');

  // 앞 탭은 아무것도 누르지 않아도 바로 로그아웃 안내와 함께 로그인 창 (같은 브라우저의 탭끼리 알린다, 사용자 보고 2026-11-03)
  await expect(first.locator('#form-login')).toBeVisible({ timeout: 2_000 });
  await expect(first.locator('#form-login .notice')).toContainText('같은 아이디로 다른 창');

  // 다른 PC(다른 브라우저)에서 같은 아이디로 로그인해도, 몇 초 안에 이 탭이 로그아웃 안내와 함께 로그인 창이 된다
  const otherPc = await stranger(browser);
  await otherPc.goto('/');
  await signIn(otherPc, 'tab1', 'tab1-pass-123');
  await ready(otherPc);
  await expect(second.locator('#form-login')).toBeVisible({ timeout: 8_000 });
  await expect(second.locator('#form-login .notice')).toContainText('같은 아이디로 다른 창');
  await otherPc.context().close();
  await signIn(second, 'tab1', 'tab1-pass-123'); // 이 탭에서 다시 들어오면 다른 PC 쪽이 끊긴다
  await ready(second);

  // 또 다른 새 탭에서 다른 회원(tab2)으로 들어와도 tab1의 탭은 그대로다
  const third = await first.context().newPage();
  await third.goto('/');
  await signIn(third, 'tab2', t2);
  await changeFirstPassword(third, 'tab2-pass-123');
  await ready(third);
  await expect(third.locator('#who')).toHaveText('탭이 · 편집자');
  await second.reload();
  await ready(second);
  await expect(second.locator('#who')).toHaveText('탭일 · 편집자');
  await first.context().close();
});

test('회원 출입구: 마스터는 로그인할 수 없고, 마스터 PC의 로그인도 넘어오지 않는다', async ({ page, browser }) => {
  // 마스터 PC에서 로그인한 브라우저(같은 127.0.0.1 쿠키)로 회원 출입구를 열어도 마스터로 들어가지 않는다
  await page.goto(`${E2E_LAN_URL}/`);
  await expect(page.locator('#form-login')).toBeVisible();
  await expect(page.locator('#files button.open')).toHaveCount(0);

  const other = await stranger(browser);
  await other.goto('/');
  await signIn(other, 'Master', E2E_MASTER_PW);
  await expect(other.locator('#form-login .error')).toHaveText('마스터는 마스터 PC에서만 로그인할 수 있습니다.');
  await other.goto('/admin.html');
  await expect(other).toHaveURL(`${E2E_LAN_URL}/`);
  await other.context().close();
});

test('설정: 마스터는 문서 화면의 톱니 단추로 설정을 열어 문서 폴더·인증서를 보고, 회원에게는 단추가 없다', async ({ page }) => {
  await page.goto('/');
  await page.locator('#settings-link').click();
  await expect(page).toHaveURL(/\/admin\.html#settings$/);
  await expect(page.locator('#set-docs')).toBeVisible();
  await expect(page.locator('#docs-now')).toHaveText(E2E_DOCS);
  await expect(page.locator('#docs-state')).toHaveText('기본 폴더');
  await expect(page.locator('#btn-docs-reset')).toBeDisabled();
  // E2E 회원 출입구는 http(인증서 없음)
  await expect(page.locator('#cert-names')).toHaveText('인증서가 없습니다');
  await expect(page.locator('#list')).toBeHidden();
  // 잘못된 폴더는 서버가 까닭과 함께 거절하고 그대로 둔다
  page.once('dialog', (d) => d.accept());
  await page.locator('#form-docs').getByLabel('새 문서 폴더').fill('상대 경로');
  await page.locator('#form-docs').getByRole('button', { name: '바꾸기' }).click();
  await expect(page.locator('#docs-error')).toContainText('전체 경로');
  await expect(page.locator('#docs-now')).toHaveText(E2E_DOCS);
  // 위 띠에서 회원 관리로 돌아간다
  await page.locator('#views').getByRole('link', { name: '회원 관리' }).click();
  await expect(page.locator('#list')).toBeVisible();
  await expect(page.locator('#set-docs')).toBeHidden();
});

test('회원 등록 요청: 회원이 요청하면 마스터에게 바로 보이고, 승인하면 스스로 정한 비밀번호로 들어온다', async ({ page, browser, baseURL }) => {
  // 마스터 PC 의 로그인 창에는 없다
  const local = await stranger(browser, baseURL!);
  await local.goto('/');
  await expect(local.locator('#form-login')).toBeVisible();
  await expect(local.locator('#login-request')).toBeHidden();
  await local.context().close();

  await page.goto('/');
  await expect(page.locator('#admin-link')).not.toHaveAttribute('data-count', /./);
  const other = await stranger(browser);
  await other.goto('/');
  await other.locator('#login-request').click();
  const form = other.locator('#form-request');
  // 취소하면 로그인 창으로
  await form.getByRole('button', { name: '취소' }).click();
  await expect(other.locator('#form-login')).toBeVisible();
  await other.locator('#login-request').click();
  await form.getByLabel('아이디').fill('newbie');
  await form.getByLabel('성명').fill('신입');
  await form.getByLabel('비밀번호 (8자 이상)').fill('newbie-pass-1');
  await form.getByLabel('비밀번호 확인').fill('newbie-pass-2');
  await form.getByLabel('소속·메모').fill('기획팀');
  await form.getByRole('button', { name: '요청하기' }).click();
  await expect(form.locator('.error')).toHaveText('두 비밀번호가 서로 다릅니다.');
  await form.getByLabel('비밀번호 확인').fill('newbie-pass-1');
  await form.getByRole('button', { name: '요청하기' }).click();
  await expect(other.locator('#form-login .notice')).toContainText('등록을 요청했습니다');
  await signIn(other, 'newbie', 'newbie-pass-1');
  await expect(other.locator('#form-login .error')).toContainText('아직 등록 요청을 승인하지 않았습니다');

  // 마스터: 새로 고치지 않아도 아이콘에 수가 붙는다
  await expect(page.locator('#admin-link')).toHaveAttribute('data-count', '1');
  await page.locator('#admin-link').click();
  await ready(page);
  const item = page.locator('#request-list li[data-id="newbie"]');
  await expect(item).toContainText('신입 newbie');
  await expect(item).toContainText('기획팀');
  await item.getByLabel('신입의 권한').selectOption('viewer');
  await item.getByRole('button', { name: '승인' }).click();
  await expect(page.locator('#requests')).toBeHidden();
  await expect(memberRow(page, 'newbie')).toContainText('열람자');
  await signIn(other, 'newbie', 'newbie-pass-1');
  await ready(other);
  await expect(other.locator('#import-bar')).toBeHidden();
  await other.context().close();
});
