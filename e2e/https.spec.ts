// HTTPS 회원 출입구(사설 인증서): http 첫 주소가 기기의 인증서를 확인해 https 로 넘기거나 넣는 차례를 보이고, 회원이 https 로 들어와 문서를 고치고 저장한다.
// 다른 시험은 http 회원 출입구(인증서 없음)를 그대로 쓰므로, 이 시험은 인증서를 넣은 서버를 따로 띄운다 (docs/plan-https.md)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { lanAddresses, startServer } from '../server/src/main.ts';
import { loadConfig } from '../server/src/config.ts';
import { loadEngine } from '../server/src/engine.ts';

const WORK = join(tmpdir(), 'hwpro-e2e-https');
const PORT = 4182;
const LAN_PORT = 4183;
const IP = lanAddresses()[0] ?? '127.0.0.1';
const DOC = 'https 문서.hwp';
const PASS = 'e2e-pfx-pass';

const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
test.skip(!hasOpenssl, 'openssl 이 없어 시험용 인증서를 만들 수 없다');

let server: Awaited<ReturnType<typeof startServer>> | undefined;
let temp = '';

const api = async (path: string, body: unknown, cookie = '') => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: 'POST', headers: { 'x-hwpro': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { res, json: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
};

test.beforeAll(async () => {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(join(WORK, 'hwpRo-docs', '공유'), { recursive: true });
  cpSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), join(WORK, 'hwpRo-docs', '공유', DOC));
  // 시험용 자체 서명 인증서(이 PC 의 IP·127.0.0.1)
  const cert = join(WORK, 'cert');
  mkdirSync(cert, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(cert, 'k.pem'), '-out', join(cert, 'c.pem'), '-days', '1', '-subj', '/CN=hwpRo e2e', '-addext', `subjectAltName=IP:${IP},IP:127.0.0.1,DNS:localhost`], { stdio: 'ignore' });
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', join(cert, 'k.pem'), '-in', join(cert, 'c.pem'), '-out', join(cert, 'server.pfx'), '-passout', `pass:${PASS}`], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-in', join(cert, 'c.pem'), '-outform', 'der', '-out', join(cert, 'hwpRo-root.cer')], { stdio: 'ignore' });
  writeFileSync(join(cert, 'cert.json'), JSON.stringify({ pfx: 'server.pfx', ca: 'hwpRo-root.cer', passphrase: PASS }));
  server = await startServer(loadConfig({ HWPRO_WORK_DIR: WORK, PORT: String(PORT), HWPRO_LAN_PORT: String(LAN_PORT) }));
  expect(server.lanTls).toBe(true);
  const setup = await api('/api/auth/setup', { password: 'e2e-master-pass' });
  const add = await api('/api/users', { id: 'sec', name: '보안', role: 'editor' }, setup.cookie);
  temp = add.json.tempPassword;
});
test.afterAll(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

test('http 첫 주소: 인증서를 믿는 기기는 바로 https 로 넘어가고, /ca 는 「이미 들어 있음」을 보인다', async ({ browser }) => {
  // ignoreHTTPSErrors = 사내 인증서를 넣은 기기와 같다(https 를 경고 없이 연다)
  const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`http://${IP}:${LAN_PORT}/`);
  await expect(page).toHaveURL(`https://${IP}:${LAN_PORT}/`);
  await expect(page.locator('#form-login')).toBeVisible();
  await page.goto(`http://${IP}:${LAN_PORT}/ca`);
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'ok');
  await expect(page.getByRole('link', { name: 'hwpRo 열기' })).toHaveAttribute('href', `https://${IP}:${LAN_PORT}/`);
  await context.close();
});

test('http 첫 주소: 인증서가 없는 기기는 그 기기(Windows)의 넣는 차례를 먼저 보이고, 「인증서 넣기」 파일을 받는다', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`http://${IP}:${LAN_PORT}/`);
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'fail');
  await expect(page).toHaveURL(`http://${IP}:${LAN_PORT}/`);
  const guide = page.locator('#guide');
  await expect(guide.locator(':scope > section')).toHaveCount(1);
  await expect(guide.locator(':scope > section h2')).toHaveText('PC(Windows)');
  await expect(page.locator('#others section')).toHaveCount(2);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '① 「인증서 넣기」 파일 받기' }).click()]);
  expect(download.suggestedFilename()).toBe('hwpRo-인증서-넣기.cmd');
  // 아직 안 넣었으니 다시 확인해도 그대로
  await page.getByRole('button', { name: '② 다 했으면 다시 확인' }).click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'fail');
  await context.close();
});

test('회원이 https 로 들어와(안전한 주소) 문서를 고치고 저장한다', async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: `https://${IP}:${LAN_PORT}`, storageState: { cookies: [], origins: [] }, viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  await page.goto('/');
  const login = page.locator('#form-login');
  await login.getByLabel('아이디').fill('sec');
  await login.getByLabel('비밀번호').fill(temp);
  await login.getByRole('button', { name: '로그인' }).click();
  const change = page.locator('#form-change');
  await change.getByLabel('새 비밀번호 (8자 이상)').fill('sec-pass-123');
  await change.getByLabel('새 비밀번호 확인').fill('sec-pass-123');
  await change.getByRole('button', { name: '바꾸기' }).click();
  await ready(page);
  // http 회원 주소에서는 없던 안전한 주소 기능(crypto.subtle)이 열린다
  expect(await page.evaluate(() => window.isSecureContext && !!crypto.subtle)).toBe(true);
  // 로그인 쿠키는 Secure
  expect((await context.cookies()).every((c) => c.secure)).toBe(true);
  await page.locator('#files button.open', { hasText: DOC }).click();
  await expect(page.locator('#doc-name')).toHaveText(DOC);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
  const box = (await page.locator('#editor iframe').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 392);
  await page.keyboard.type('보안접속');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'dirty');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(join(WORK, 'hwpRo-docs', '공유', DOC))));
  expect(JSON.parse(doc.searchAllText('보안접속', false, true)).length).toBeGreaterThan(0);
  doc.free();
  await context.close();
});
