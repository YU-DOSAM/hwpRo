// 문서 폴더가 다른 드라이브일 때 휴지통으로 옮기기: 이름 바꾸기가 EXDEV 로 실패하면 복사한 뒤 원본을 지운다 (사용자 보고 2026-12-16, 구글 드라이브 G:)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DocStore } from '../src/files.ts';
import { tempConfig } from './helpers.ts';

// 휴지통 폴더로 가는 이름 바꾸기만 '다른 드라이브'처럼 실패시킨다
vi.mock('node:fs/promises', async (orig) => {
  const real = await orig<typeof fsp>();
  return {
    ...real,
    rename: vi.fn(async (from: string, to: string) => {
      if (String(to).includes(`${sep}trash${sep}`)) throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
      return real.rename(from, to);
    }),
  };
});

describe('다른 드라이브의 문서를 휴지통으로', () => {
  it('복사한 뒤 원본을 지운다', async () => {
    const config = tempConfig();
    const store = new DocStore(config);
    await store.init();
    const before = readFileSync(join(config.docsRoot, 'footnote-01.hwp'));
    const target = await store.trash('footnote-01.hwp');
    expect(existsSync(join(config.docsRoot, 'footnote-01.hwp'))).toBe(false);
    expect(readFileSync(target).equals(before)).toBe(true);
    expect(readdirSync(config.trashDir)).toHaveLength(1);
  });
});
