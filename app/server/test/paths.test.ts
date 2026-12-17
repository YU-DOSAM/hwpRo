// 작업 폴더 밖으로 나가는 경로가 모두 거부되는지 확인한다
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveInRoot } from '../src/paths.ts';
import { tempConfig } from './helpers.ts';

let root = '';
const links = { file: false, dir: false };

// Windows에서 파일 심볼릭 링크는 관리자 권한이 필요하다. 만들 수 없으면 그 테스트만 건너뛴다
beforeAll(() => {
  root = tempConfig().docsRoot;
  const outside = mkdtempSync(join(tmpdir(), 'hwpro-outside-'));
  writeFileSync(join(outside, 'secret.hwp'), 'secret');
  try { symlinkSync(join(outside, 'secret.hwp'), join(root, 'link.hwp')); links.file = true; } catch { /* 권한 없음 */ }
  try { symlinkSync(outside, join(root, 'linkdir'), 'junction'); links.dir = true; } catch { /* 권한 없음 */ }
});

describe('허용되는 경로', () => {
  it('루트의 문서', async () => {
    expect(await resolveInRoot(root, 'footnote-01.hwp', 'file')).toBe(join(root, 'footnote-01.hwp'));
  });
  it('하위 폴더의 한글·공백 이름 문서', async () => {
    expect(await resolveInRoot(root, '하위 폴더/긴 문서 이름 SO-SUEOP.hwpx', 'file')).toContain('SO-SUEOP.hwpx');
  });
  it('역슬래시 구분자', async () => {
    expect(await resolveInRoot(root, '하위 폴더\\긴 문서 이름 SO-SUEOP.hwpx', 'file')).toContain('SO-SUEOP.hwpx');
  });
  it('빈 경로는 루트 폴더', async () => {
    expect(await resolveInRoot(root, '', 'dir')).toBe(root);
  });
});

describe('거부되는 경로', () => {
  const bad: [string, string][] = [
    ['상위 폴더', '../footnote-01.hwp'],
    ['중간의 상위 폴더', '하위 폴더/../../x.hwp'],
    ['역슬래시 상위 폴더', '..\\..\\x.hwp'],
    ['절대 경로', '/etc/passwd.hwp'],
    ['드라이브 문자', 'C:/Windows/x.hwp'],
    ['드라이브 문자(역슬래시)', 'C:\\Windows\\x.hwp'],
    ['UNC 경로', '\\\\server\\share\\x.hwp'],
    ['NUL 문자', 'footnote-01.hwp\0.txt'],
    ['문서가 아닌 확장자', 'memo.txt'],
  ];
  it.each(bad)('%s → 400', async (_name, rel) => {
    await expect(resolveInRoot(root, rel, 'file')).rejects.toMatchObject({ status: 400 });
  });

  it('밖을 가리키는 심볼릭 링크 파일 → 400', async (ctx) => {
    if (!links.file) ctx.skip();
    await expect(resolveInRoot(root, 'link.hwp', 'file')).rejects.toMatchObject({ status: 400 });
  });
  it('밖을 가리키는 링크 폴더(정션) 안의 파일 → 400', async (ctx) => {
    if (!links.dir) ctx.skip();
    await expect(resolveInRoot(root, 'linkdir/secret.hwp', 'file')).rejects.toMatchObject({ status: 400 });
  });

  it('없는 파일 → 404', async () => {
    await expect(resolveInRoot(root, 'nope.hwp', 'file')).rejects.toMatchObject({ status: 404 });
  });
  it('폴더를 파일로 요청 → 400', async () => {
    await expect(resolveInRoot(root, '하위 폴더', 'file')).rejects.toMatchObject({ status: 400 });
  });
  it('밖을 가리키는 링크 폴더를 목록으로 요청 → 400', async (ctx) => {
    if (!links.dir) ctx.skip();
    await expect(resolveInRoot(root, 'linkdir', 'dir')).rejects.toMatchObject({ status: 400 });
  });
});
