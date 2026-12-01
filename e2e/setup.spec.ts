// 처음 실행: 마스터 비밀번호를 화면에서 정하고 바로 들어간다. 그 로그인을 다른 E2E 테스트가 이어 쓰도록 저장한다
import { expect, test } from './fixtures.ts';
import { E2E_MASTER_PW, E2E_MASTER_STATE } from './workdir.ts';

test('처음 실행하면 마스터 비밀번호를 정하는 화면이 나오고, 정하면 바로 문서 목록으로 들어간다', async ({ page }) => {
  await page.goto('/');
  const form = page.locator('#form-setup');
  await expect(form).toBeVisible();
  await expect(page.locator('#files button.open')).toHaveCount(0);

  await form.getByLabel('비밀번호', { exact: true }).fill(E2E_MASTER_PW);
  await form.getByLabel('비밀번호 확인').fill(E2E_MASTER_PW + 'x');
  await form.getByRole('button', { name: '시작하기' }).click();
  await expect(form.locator('.error')).toHaveText('두 비밀번호가 서로 다릅니다.');

  await form.getByLabel('비밀번호 확인').fill(E2E_MASTER_PW);
  await form.getByRole('button', { name: '시작하기' }).click();
  await expect(page.locator('#auth')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#who')).toHaveText('마스터 · 마스터');
  await expect(page.locator('#admin-link')).toBeVisible();
  await expect(page.locator('#files button.open', { hasText: '공유' })).toBeVisible();

  // 이미 정했으므로 새로 고쳐도 설정 화면이 다시 나오지 않는다
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('#form-setup')).toBeHidden();
  await page.context().storageState({ path: E2E_MASTER_STATE });
});
