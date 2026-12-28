import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts', 'web/src/**/*.test.ts'],
    // 디스크가 바쁘면(E2E 직후·백신 검사) 파일을 읽고 쓰는 데 20초 넘게 멈춘 적이 있다. 기본값(준비 10초·시험 5초)이면 그때 실패한다
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
