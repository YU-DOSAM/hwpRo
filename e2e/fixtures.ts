// E2E 공통 test: 기본 브라우저(마스터 로그인을 이어 쓰는 쪽)의 탭은 setup이 로그인한 탭 번호를 쓴다.
// 로그인은 탭마다 따로이고(사용자 요청 2026-11-03) 탭 번호는 sessionStorage에 있는데, 저장한 로그인 상태(storageState)에는 sessionStorage가 없다
import { test as base } from '@playwright/test';

export const MASTER_TAB = 'e2e-master-tab';

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript((tab) => {
      try {
        if (!sessionStorage.getItem('hwpro-tab')) sessionStorage.setItem('hwpro-tab', tab);
      } catch {
        // 저장소를 못 쓰는 문서(about:blank 등)
      }
    }, MASTER_TAB);
    await use(context);
  },
});
export { expect } from '@playwright/test';
