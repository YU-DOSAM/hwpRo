// vendor/rhwp/pkg 파일이 기록된 해시와 같은지 확인해 의도치 않은 변경(줄바꿈 변환 등)을 잡는다
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// scripts/build-engine-pc.sh 빌드 (원본 f1f9c6ae5 + deepRFP 131개 + hwpRo 패치 71개, BUILD_INFO 참고). 바꿀 때는 context-notes.md에 이유를 남긴다
const expected = {
  'rhwp.js': '4cb4200e0ffde9e654b4f3c465fc2497d47bc2e2e45c60b21666cfbb8a109ed4',
  'rhwp_bg.wasm': '6b0c2002644bc51fe8039cd95248da9c826083871dbc386c6507aa7a4307aa47',
};

it.each(Object.entries(expected))('%s 해시가 기록값과 같다', (file, hash) => {
  const bytes = readFileSync(new URL(`../../vendor/rhwp/pkg/${file}`, import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
});
