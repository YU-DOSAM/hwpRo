// 판별 변경사항(manual/변경사항)이 원고와 HTML·판 번호가 맞는지 보는 시험
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error 형 정보가 없는 설치용 스크립트
import { assertChanges, CHANGES_HTML, changesHtml, changesMd } from '../../install/changes.mjs';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;
const heads = [...(changesMd() as string).matchAll(/^## (.+)$/gm)].map((m) => m[1]!);

it('변경사항 HTML 은 원고로 만든 것과 같다(고쳤으면 npm run changes)', () => {
  expect(readFileSync(CHANGES_HTML, 'utf8').replace(/\r/g, '')).toBe(changesHtml());
});

it('판은 새것부터 이어지고, 맨 위는 다음 판이거나 지금 판이다', () => {
  const versions = heads.filter((h) => h !== '다음 판').map((h) => /^(\d+\.\d+\.\d+) \(\d{4}-\d{2}-\d{2}\)$/.exec(h)?.[1]);
  expect(versions[0]).toBe(version);
  expect(versions).toEqual(versions.map((_, i) => `1.0.${Number(version.split('.')[2]) - i}`));
  expect(heads.indexOf('다음 판')).toBeLessThanOrEqual(0);
});

it('이번 판의 변경사항이 없으면 설치 파일을 만들지 않는다', () => {
  expect(() => assertChanges('# 제목\n\n## 다음 판\n', '1.0.29')).toThrow('1.0.29');
  expect(() => assertChanges('# 제목\n\n## 1.0.29 (2026-12-30)\n', '1.0.29')).not.toThrow();
});
