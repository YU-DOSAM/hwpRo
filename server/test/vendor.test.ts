// vendor/rhwp/pkg 파일이 기록된 해시와 같은지 확인해 의도치 않은 변경(줄바꿈 변환 등)을 잡는다
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// scripts/build-engine-pc.sh 빌드 (원본 f1f9c6ae5 + deepRFP 131개 + hwpRo 패치 37개, BUILD_INFO 참고). 바꿀 때는 context-notes.md에 이유를 남긴다
const expected = {
  'rhwp.js': '7e5576ea867fa8bb543e592ea07354e0f945e8f21c0f5dfed813cb79da5923b7',
  'rhwp_bg.wasm': 'c1a8fd8fd30d58b305dcfa96264cf565ca1db19f15dcc2f9f686479803dab733',
};

it.each(Object.entries(expected))('%s 해시가 기록값과 같다', (file, hash) => {
  const bytes = readFileSync(new URL(`../../vendor/rhwp/pkg/${file}`, import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
});
