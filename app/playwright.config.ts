import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { E2E_MASTER_STATE, E2E_PORT } from './e2e/workdir.ts';

// HWPRO_E2E_CHANNEL=chrome(또는 msedge)이면 PC에 깔린 크롬(엣지)으로 돌린다 (Playwright 브라우저를 내려받지 않은 PC)
const channel = process.env.HWPRO_E2E_CHANNEL || undefined;
// HWPRO_E2E_BROWSER=firefox 이면 Playwright 전용 Firefox로 돌린다. 이 PC는 작업 폴더(D:/work_hwpRo/tools/ms-playwright)에 받아 두었다
const firefox = process.env.HWPRO_E2E_BROWSER === 'firefox';
if (firefox && !process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('D:/work_hwpRo/tools/ms-playwright')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'D:/work_hwpRo/tools/ms-playwright';
const device = firefox ? { ...devices['Desktop Firefox'] } : { ...devices['Desktop Chrome'], channel };

export default defineConfig({
  testDir: 'e2e',
  // 모든 테스트가 한 작업 폴더를 함께 쓰므로 순서대로 돌린다
  workers: 1,
  timeout: 60_000,
  use: { baseURL: `http://127.0.0.1:${E2E_PORT}` },
  // setup이 화면에서 마스터 비밀번호를 정하고 로그인을 저장하면, 나머지 테스트는 그 로그인으로 시작한다
  projects: [
    { name: 'setup', testMatch: /setup\.spec\.ts/, use: { ...device, viewport: { width: 1400, height: 900 } } },
    {
      name: 'chromium',
      testIgnore: /setup\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...device, viewport: { width: 1400, height: 900 }, storageState: E2E_MASTER_STATE },
    },
  ],
  webServer: {
    command: 'npm run build && node e2e/serve.mjs',
    url: `http://127.0.0.1:${E2E_PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
  },
});
