// 사용 설명서 화면 그림을 만든다(manual/images). 평소 E2E 에서는 건너뛰고 npm run manual:shots 로만 돈다.
// 시험용 서버·샘플 문서·가짜 회원만 찍고, 이 PC 의 IP·PC 이름은 찍기 전에 예시 값으로 바꾼다(공개 저장소)
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { E2E_LAN_URL } from './workdir.ts';

test.skip(!process.env.HWPRO_MANUAL_SHOTS, '설명서 그림은 npm run manual:shots 로만 만든다');

const OUT = fileURLToPath(new URL('../../manual/images/', import.meta.url));
const VIEW = { width: 1600, height: 900 };
type Box = { x: number; y: number; width: number; height: number };

const ready = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
const box = async (l: Locator) => (await l.boundingBox())!;

/** 이 PC 의 IP·PC 이름·시험 포트를 예시 값으로 바꾼다(글자만) */
async function scrub(page: Page) {
  const ips = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a!.address);
  await page.evaluate(({ ips, host }) => {
    const swap = (s: string) => {
      for (const ip of ips) s = s.split(ip).join('192.168.0.10');
      return s.split(host).join('SERVER-PC').replace(/:4181\b/g, ':8788').replace(/:4180\b/g, ':8787');
    };
    const walk = (root: Node) => {
      const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = it.nextNode(); n; n = it.nextNode()) n.nodeValue = swap(n.nodeValue ?? '');
    };
    walk(document.body);
    for (const el of document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input')) el.value = swap(el.value);
  }, { ips, host: hostname() });
}

/** 번호 표시(빨간 동그라미 + 테두리)를 화면 좌표의 상자 위에 그린다. 세째 값: 'tr' 번호를 오른쪽 위에, 'badge' 테두리 없이 번호만 가운데 위에 */
async function mark(page: Page, marks: [Box, number | string, ('tr' | 'badge')?][]) {
  await page.evaluate((marks) => {
    for (const [b, n, pos] of marks) {
      const frame = document.createElement('div');
      if (pos === 'badge') frame.style.display = 'none';
      frame.className = 'shot-mark';
      Object.assign(frame.style, { position: 'fixed', left: `${b.x - 3}px`, top: `${b.y - 3}px`, width: `${b.width + 6}px`, height: `${b.height + 6}px`,
        border: '2.5px solid #e11d48', borderRadius: '8px', zIndex: '2147483646', pointerEvents: 'none', boxSizing: 'border-box' });
      const badge = document.createElement('div');
      badge.className = 'shot-mark';
      badge.textContent = String(n);
      const left = pos === 'tr' ? b.x + b.width - 11 : pos === 'badge' ? b.x + b.width / 2 - 12 : b.x - 13;
      const top = pos === 'badge' ? b.y + 8 : b.y - 13;
      Object.assign(badge.style, { position: 'fixed', left: `${Math.max(2, left)}px`, top: `${Math.max(2, top)}px`, width: '24px', height: '24px',
        borderRadius: '50%', background: '#e11d48', color: '#fff', font: '700 13px/24px Pretendard, sans-serif', textAlign: 'center',
        zIndex: '2147483647', pointerEvents: 'none', boxShadow: '0 1px 4px rgba(0,0,0,.35)' });
      document.body.append(frame, badge);
    }
  }, marks);
}
const unmark = (page: Page) => page.evaluate(() => document.querySelectorAll('.shot-mark').forEach((e) => e.remove()));

/** 찍는다. clip 이 있으면 그 상자(+여백)만 */
async function shot(page: Page, name: string, clip?: Box, pad = 12) {
  await page.waitForTimeout(250);
  const v = page.viewportSize()!;
  const c = clip && {
    x: Math.max(0, clip.x - pad), y: Math.max(0, clip.y - pad),
    width: Math.min(v.width, clip.x + clip.width + pad) - Math.max(0, clip.x - pad),
    height: Math.min(v.height, clip.y + clip.height + pad) - Math.max(0, clip.y - pad),
  };
  await page.screenshot({ path: join(OUT, `${name}.png`), ...(c ? { clip: c } : {}) });
  await unmark(page);
}
const union = (...bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, width: Math.max(...bs.map((b) => b.x + b.width)) - x, height: Math.max(...bs.map((b) => b.y + b.height)) - y };
};

async function addMember(page: Page, id: string, name: string, role: '편집자' | '열람자') {
  const form = page.locator('#form-add');
  await form.getByLabel('아이디').fill(id);
  await form.getByLabel('성명').fill(name);
  await form.getByLabel('권한').selectOption({ label: role });
  await form.getByRole('button', { name: '추가' }).click();
  await expect(page.locator('#issued-text')).toContainText('임시 비밀번호:');
  return /임시 비밀번호: (\S+)/.exec((await page.locator('#issued-text').textContent())!)![1];
}

async function memberContext(browser: Browser) {
  const context = await browser.newContext({ baseURL: E2E_LAN_URL, storageState: { cookies: [], origins: [] }, viewport: VIEW });
  return context.newPage();
}

async function openDoc(page: Page, name: string, folder?: string) {
  if (folder && !(await page.locator('#files button.open', { hasText: name }).count())) await page.locator('#files li.dir', { hasText: folder }).locator('button.open').click();
  await page.locator('#files button.open', { hasText: name }).click();
  await expect(page.locator('#doc-name')).toHaveText(name);
  await expect(page.locator('#status')).not.toHaveAttribute('data-state', 'opening', { timeout: 30_000 });
}

test('사용 설명서 그림', async ({ page, browser }) => {
  test.setTimeout(900_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize(VIEW);
  const frame = page.frameLocator('#editor iframe');

  await test.step('마스터 첫 설정 화면(새 서버)', async () => {
    const { loadConfig } = await import('../server/src/config.ts');
    const { startServer } = await import('../server/src/main.ts');
    const work = mkdtempSync(join(tmpdir(), 'hwpro-shots-'));
    const server = await startServer(loadConfig({ HWPRO_WORK_DIR: work, PORT: '4199' }));
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: VIEW });
    const p = await ctx.newPage();
    await p.goto('http://127.0.0.1:4199/');
    await expect(p.locator('#form-setup')).toBeVisible();
    await shot(p, '01-master-setup');
    await ctx.close();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(work, { recursive: true, force: true });
  });

  await test.step('기본 화면(마스터, 문서를 연 상태)', async () => {
    await page.goto('/');
    await ready(page);
    await openDoc(page, 'footnote-01.hwp');
    const ed = await box(page.locator('#editor'));
    await mark(page, [
      [await box(page.locator('#doc-info')), 1],
      [await box(page.locator('#import-bar')), 2],
      [await box(page.locator('.search')), 3],
      [await box(page.locator('.list-head')), 4, 'tr'],
      [await box(page.locator('#files')), 5],
      [await box(page.locator('#account')), 6],
      [{ x: ed.x + 4, y: ed.y + 4, width: ed.width - 8, height: 136 }, 7],
      [{ x: ed.x + 180, y: ed.y + 160, width: ed.width - 360, height: 300 }, 8, 'badge'],
    ]);
    await shot(page, '03-main');
  });

  await test.step('편집기 도구 막대와 상태 표시줄', async () => {
    const ed = await box(page.locator('#editor'));
    const bar = (sel: string) => frame.locator(sel).first().boundingBox();
    const menu = await bar('#menu-bar, .menu-bar');
    const tool = await bar('#icon-toolbar, .icon-toolbar, #toolbar');
    const style = await bar('#style-bar, .style-bar, .format-bar');
    const marks: [Box, number][] = [];
    if (menu) marks.push([menu, 1]);
    if (tool) marks.push([tool, 2]);
    if (style) marks.push([style, 3]);
    await mark(page, marks);
    await shot(page, '23-editor-toolbar', { x: ed.x - 16, y: ed.y - 4, width: ed.width + 16, height: 144 }, 0);
    const status = await bar('#status-bar, .status-bar');
    if (status) {
      await mark(page, [[status, 1]]);
      await shot(page, '24-editor-statusbar', { x: ed.x - 16, y: status.y - 26, width: ed.width + 16, height: status.height + 26 }, 0);
    }
  });

  await test.step('찾아가기(Alt+G)', async () => {
    const ed = await box(page.locator('#editor iframe'));
    await page.mouse.click(ed.x + ed.width / 2, ed.y + 560);
    await page.keyboard.press('Alt+g');
    const dlg = frame.locator('.dialog-wrap', { has: frame.locator('.goto-dialog-body') });
    await expect(dlg).toBeVisible();
    await shot(page, '25-goto', await box(dlg));
    await page.keyboard.press('Escape');
  });

  await test.step('환경 설정의 로컬 글꼴', async () => {
    await frame.locator('.menu-item[data-menu="tool"]').click();
    await frame.locator('.md-item[data-cmd="tool:options"]').click();
    const dlg = frame.locator('.dialog-wrap', { hasText: '로컬 글꼴' });
    await expect(dlg).toBeVisible();
    const btn = dlg.getByText(/로컬 글꼴 (감지하기|재감지)/).first();
    await mark(page, [[await box(btn), 1]]);
    await shot(page, '26-fonts', await box(dlg));
    // 닫기(Esc 로 안 닫히면 [취소]). 없는 단추를 기다리다 시간이 다 갔다
    await page.keyboard.press('Escape');
    if (await dlg.isVisible()) await dlg.getByRole('button', { name: '취소' }).click({ timeout: 5_000 });
    await expect(dlg).toBeHidden();
  });

  await test.step('⋯ 메뉴', async () => {
    await page.locator('#btn-menu').click();
    await expect(page.locator('#account-menu')).toBeVisible();
    const m = await box(page.locator('#account-menu'));
    const a = await box(page.locator('#account'));
    await shot(page, '06-menu', union(m, a));
    await page.keyboard.press('Escape');
  });

  await test.step('문서 찾기·정렬', async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type('foot');
    const side = await box(page.locator('#side'));
    await mark(page, [[await box(page.locator('.search')), 1], [await box(page.locator('#btn-sort')), 2]]);
    await shot(page, '07-search', { x: side.x, y: (await box(page.locator('#import-bar'))).y, width: side.width, height: 260 }, 4);
    await page.locator('#file-search').press('Escape');
  });

  await test.step('목록 한 줄(고친 때·지우기)', async () => {
    const row = page.locator('#files li', { hasText: 'footnote-01.hwp' });
    await row.hover();
    await mark(page, [[await box(row.locator('.when')), 1], [await box(row.locator('.del')), 2]]);
    await shot(page, '19-list-row', await box(row), 16);
  });

  await test.step('저장 상태 표시 모음', async () => {
    await page.evaluate(() => {
      const card = document.createElement('div');
      card.id = 'shot-status';
      Object.assign(card.style, { position: 'fixed', left: '20px', top: '20px', zIndex: '99990', background: 'var(--panel)', padding: '14px 16px',
        borderRadius: '12px', boxShadow: '0 4px 18px rgba(0,0,0,.18)', display: 'grid', gridTemplateColumns: 'auto auto auto', gap: '10px 12px' });
      const states: [string, string][] = [['saved', '저장됨 · 오후 3:12'], ['dirty', '변경됨'], ['saving', '저장 중…'], ['shared', '함께 편집 중'],
        ['watching', '보기 전용'], ['readonly', '읽기 전용'], ['confirm', '확인 필요'], ['conflict', '충돌'], ['failed', '저장 실패']];
      for (const [s, t] of states) {
        const pill = document.createElement('span');
        pill.id = 'status';
        pill.dataset.state = s;
        pill.textContent = t;
        card.append(pill);
      }
      document.body.append(card);
    });
    await shot(page, '17-status', await box(page.locator('#shot-status')), 2);
    await page.evaluate(() => document.getElementById('shot-status')!.remove());
  });

  await test.step('충돌 때 문서 카드', async () => {
    await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>('#doc-info #status')!;
      s.dataset.state = 'conflict';
      s.textContent = '충돌';
      document.getElementById('message')!.textContent = '다른 곳에서 이 파일이 바뀌었습니다. 다시 불러오거나 내 내용으로 덮어쓰세요(그쪽 내용은 백업에 남습니다).';
      document.getElementById('btn-reload')!.hidden = false;
      document.getElementById('btn-overwrite')!.hidden = false;
    });
    await shot(page, '18-conflict', await box(page.locator('#doc-info')), 6);
    await page.reload();
    await ready(page);
  });

  await test.step('패널 숨기기', async () => {
    await page.locator('#btn-hide-side').click();
    await expect(page.locator('#rail')).toBeVisible();
    await mark(page, [[await box(page.locator('#btn-show-side')), 1]]);
    await shot(page, '09-panel-hidden', { x: 0, y: 0, width: 520, height: 300 }, 0);
    await page.locator('#btn-show-side').click();
    await expect(page.locator('#side')).toBeVisible();
  });

  await test.step('알림(토스트)', async () => {
    await page.locator('#import-file').setInputFiles({ name: '가짜.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from('not a hwp') });
    const t = page.locator('#toasts .toast').first();
    await expect(t).toBeVisible();
    await page.waitForTimeout(400);
    const main = await box(page.locator('main'));
    await shot(page, '15-toast', { x: main.x, y: main.y, width: main.width, height: (await box(t)).y + (await box(t)).height - main.y + 20 }, 0);
    await t.locator('.x').click();
  });

  await test.step('처음 화면과 최근 문서', async () => {
    await page.locator('#btn-close-doc').click().catch(() => {});
    await expect(page.locator('#placeholder')).toBeVisible();
    const row = page.locator('#recent-list .recent-row').first();
    await row.hover();
    await mark(page, [
      [await box(page.locator('#placeholder-quick')), 1],
      [await box(page.locator('#recent-list')), 2],
      [await box(row.locator('.recent-x')), 3],
    ]);
    const ph = await box(page.locator('main'));
    await shot(page, '14-start', { x: ph.x, y: ph.y + 180, width: ph.width, height: 460 }, 0);
  });

  await test.step('끌어다 놓기 안내', async () => {
    const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'a.hwp')); return d; });
    await page.dispatchEvent('#files', 'dragenter', { dataTransfer: dt });
    await expect(page.locator('#drop-hint')).toBeVisible();
    await shot(page, '16-drop');
    await page.dispatchEvent('#drop-hint', 'dragleave', { dataTransfer: dt });
  });

  // 회원 둘(편집자·열람자)을 만든다
  let editorPw = '';
  let viewerPw = '';
  await test.step('회원 관리', async () => {
    await page.goto('/admin.html');
    await ready(page);
    editorPw = await addMember(page, 'kim', '김편집', '편집자');
    await page.evaluate(() => {
      const t = document.getElementById('issued-text')!;
      t.textContent = (t.textContent ?? '').replace(/임시 비밀번호: \S+/, '임시 비밀번호: ••••••••••');
    });
    await scrub(page);
    await mark(page, [[await box(page.locator('#btn-copy')), 1]]);
    await shot(page, '20-admin-issued', await box(page.locator('#issued')));
    await page.locator('#btn-issued-close').click();
    viewerPw = await addMember(page, 'park', '박열람', '열람자');
    await page.locator('#btn-issued-close').click();
    await scrub(page);
    await mark(page, [
      [await box(page.locator('#stats')), 1],
      [await box(page.locator('#add')), 2],
      [await box(page.locator('#list')), 3],
    ]);
    await shot(page, '21-admin');
    const row = page.locator('#users tr', { hasText: '김편집' });
    await shot(page, '22-admin-row', await box(row), 10);

    // 설정(8-7). 시험 폴더 경로·인증서는 설치판의 보기 값으로 바꿔 찍는다
    await page.goto('/admin.html#settings');
    await expect(page.locator('#docs-now')).not.toBeEmpty();
    await page.evaluate(() => {
      document.getElementById('docs-now')!.textContent = 'C:\\work_hwpRo\\hwpRo-docs';
      document.getElementById('work-now')!.textContent = 'C:\\work_hwpRo';
      const chips = ['SERVER-PC', 'localhost', '127.0.0.1', '192.168.0.10', '203.0.113.10'].map((n) => Object.assign(document.createElement('span'), { className: 'chip', textContent: n }));
      document.getElementById('cert-names')!.replaceChildren(...chips);
      document.getElementById('cert-valid')!.textContent = '2031년 12월 16일';
      document.getElementById('cert-warn')!.textContent = '';
      (document.querySelector('#form-cert input[name=extra]') as HTMLInputElement).value = '203.0.113.10';
    });
    await mark(page, [
      [await box(page.locator('#views')), 1],
      [await box(page.locator('#set-docs')), 2],
      [await box(page.locator('#set-cert')), 3],
    ]);
    await shot(page, '29-settings');
  });

  await test.step('회원 로그인·비밀번호 바꾸기', async () => {
    const m = await memberContext(browser);
    await m.goto('/');
    await expect(m.locator('#form-login')).toBeVisible();
    await shot(m, '02-login');
    // 회원 등록 요청(3-2, 7-2). 요청 창과 마스터 화면의 요청 카드를 찍고, 다음 그림에 남지 않게 거절한다
    await m.locator('#login-request').click();
    const ask = m.locator('#form-request');
    await ask.getByLabel('아이디').fill('hong');
    await ask.getByLabel('성명').fill('홍길동');
    await ask.getByLabel('비밀번호 (8자 이상)').fill('hong-pass-1');
    await ask.getByLabel('비밀번호 확인').fill('hong-pass-1');
    await ask.getByLabel('소속·메모').fill('기획팀');
    await shot(m, '30-request');
    await ask.getByRole('button', { name: '요청하기' }).click();
    await expect(m.locator('#form-login .notice')).toContainText('요청했습니다');
    await page.goto('/admin.html');
    const asked = page.locator('#request-list li[data-id="hong"]');
    await expect(asked).toBeVisible();
    await asked.locator('.txt > span').evaluate((el) => { el.textContent = el.textContent!.replace(/접속한 곳 .*/, '접속한 곳 192.168.0.21'); });
    await shot(page, '31-admin-request', await box(page.locator('#requests')));
    page.once('dialog', (d) => void d.accept());
    await asked.getByRole('button', { name: '거절' }).click();
    await expect(page.locator('#requests')).toBeHidden();
    await m.locator('#form-login').getByLabel('아이디').fill('kim');
    await m.locator('#form-login').getByLabel('비밀번호').fill(editorPw);
    await m.locator('#form-login').getByRole('button', { name: '로그인' }).click();
    await expect(m.locator('#form-change')).toBeVisible();
    await shot(m, '04-password-change');
    await m.close();
  });

  await test.step('함께 고치기(마스터와 편집자)', async () => {
    // 마스터가 공유 폴더 문서의 표 칸을 고친다
    await page.goto('/');
    await ready(page);
    await openDoc(page, '편집자용.hwp', '공유');
    const ed = await box(page.locator('#editor iframe'));
    await page.mouse.click(ed.x + ed.width / 2, ed.y + 392);
    await page.keyboard.type('마스터 고침');
    // 편집자가 같은 문서를 열고 본문을 고친다
    const m = await memberContext(browser);
    await m.goto('/');
    await m.locator('#form-login').getByLabel('아이디').fill('kim');
    await m.locator('#form-login').getByLabel('비밀번호').fill(editorPw);
    await m.locator('#form-login').getByRole('button', { name: '로그인' }).click();
    await m.locator('#form-change').getByLabel('새 비밀번호 (8자 이상)').fill('kim-pass-123');
    await m.locator('#form-change').getByLabel('새 비밀번호 확인').fill('kim-pass-123');
    await m.locator('#form-change').getByRole('button', { name: '바꾸기' }).click();
    await ready(m);
    await openDoc(m, '편집자용.hwp');
    const med = await box(m.locator('#editor iframe'));
    await m.mouse.click(med.x + med.width / 2, med.y + 560);
    await m.keyboard.type('편집자 고침');
    await expect(m.locator('#presence .row')).toHaveCount(2, { timeout: 10_000 });
    await expect(m.locator('#presence .row.editing')).toHaveCount(2, { timeout: 10_000 });
    await m.waitForTimeout(1500);
    const tag = m.locator('#presence .row:not(.me) .tag');
    await mark(m, [[await box(m.locator('#presence')), 1, 'tr'], [await box(tag), 2, 'tr']]);
    await shot(m, '10-presence', await box(m.locator('#doc-info')), 6);
    // 편집자 화면의 마스터 이름표(표 칸 테두리)
    const peer = m.frameLocator('#editor iframe').locator('.hwpro-peer').first();
    await expect(peer).toBeVisible({ timeout: 10_000 });
    const pb = await box(peer);
    await mark(m, [[pb, 1]]);
    await shot(m, '11-peer-tag', { x: med.x, y: pb.y - 34, width: med.width, height: 150 }, 0);
    // 편집자가 마스터가 고치는 칸을 고치려 하면 막힌다
    await m.mouse.click(med.x + med.width / 2, med.y + 392);
    await m.keyboard.type('가');
    const toast = m.locator('#toasts .toast', { hasText: '고치고 있는' });
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await m.waitForTimeout(400);
    const main = await box(m.locator('main'));
    await shot(m, '12-locked', { x: main.x, y: main.y, width: main.width, height: (await box(toast)).y + (await box(toast)).height - main.y + 20 }, 0);
    await m.close();
  });

  await test.step('열람자 화면', async () => {
    const v = await memberContext(browser);
    await v.goto('/');
    await v.locator('#form-login').getByLabel('아이디').fill('park');
    await v.locator('#form-login').getByLabel('비밀번호').fill(viewerPw);
    await v.locator('#form-login').getByRole('button', { name: '로그인' }).click();
    await v.locator('#form-change').getByLabel('새 비밀번호 (8자 이상)').fill('park-pass-123');
    await v.locator('#form-change').getByLabel('새 비밀번호 확인').fill('park-pass-123');
    await v.locator('#form-change').getByRole('button', { name: '바꾸기' }).click();
    await ready(v);
    await openDoc(v, '열람자용.hwp');
    await mark(v, [[await box(v.locator('#status')), 1]]);
    await shot(v, '13-viewer');
    await v.close();
  });

  await test.step('BAD_HOST 안내', async () => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1000, height: 300 } });
    const p = await ctx.newPage();
    await p.goto(`http://127.0.0.2:${new URL(E2E_LAN_URL).port}/`);
    await scrub(p);
    await shot(p, '27-bad-host');
    await ctx.close();
  });

  await test.step('어둡게', async () => {
    await page.goto('/');
    await ready(page);
    await page.locator('#btn-menu').click();
    await page.locator('[data-theme-choice="dark"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#crumbs button').first().click(); // 앞 단계에서 공유 폴더를 보고 있었다 → 문서 폴더로
    await openDoc(page, 'footnote-01.hwp');
    await shot(page, '28-dark');
    await page.locator('#btn-menu').click();
    await page.locator('[data-theme-choice="auto"]').click();
    await page.keyboard.press('Escape');
  });
});
