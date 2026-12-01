// backup.bat·clean.bat의 작업 폴더 백업·정리 규칙을 확인한다
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error 타입 선언 없는 스크립트 모듈
import { applyClean, backupWorkDir, planClean } from '../../scripts/workdir.mjs';

let work: string;
const put = (rel: string, text = 'x') => {
  mkdirSync(join(work, rel, '..'), { recursive: true });
  writeFileSync(join(work, rel), text);
};
const age = (rel: string, days: number) => {
  const t = new Date(Date.now() - days * 86_400_000);
  utimesSync(join(work, rel), t, t);
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'hwpro-workdir-'));
  put('hwpRo-docs/공유/계획.hwp', 'doc');
  put('hwpRo-docs/.계획.hwp.hwpro-ab12cd34.tmp');
  put('users.json', '{}');
  put('sessions.json', '{}');
  put('audit.log', 'log');
  put('state.json', '{}');
  put('state.json.tmp');
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('backup.bat', () => {
  it('문서·회원 자료를 한 벌 복사하고 임시 파일·세션은 담지 않는다', () => {
    const { out } = backupWorkDir(work, new Date(2026, 10, 4, 9, 0, 0));
    expect(out).toMatch(/hwpRoBackup[\\/]hwpRo-20261104-090000$/);
    expect(readFileSync(join(out, 'hwpRo-docs/공유/계획.hwp'), 'utf8')).toBe('doc');
    expect(existsSync(join(out, 'users.json'))).toBe(true);
    expect(existsSync(join(out, 'sessions.json'))).toBe(false);
    expect(readdirSync(join(out, 'hwpRo-docs'))).toEqual(['공유']);
  });

  it('3일 넘은 백업을 지우되 최근 세 벌은 남긴다', () => {
    for (const [name, days] of [['hwpRo-20261020-090000', 15], ['hwpRo-20261021-090000', 14], ['hwpRo-20261022-090000', 13], ['hwpRo-20261023-090000', 12]] as const) {
      put(`hwpRoBackup/${name}/users.json`);
      age(`hwpRoBackup/${name}`, days);
    }
    const { pruned } = backupWorkDir(work);
    expect(pruned).toEqual(['hwpRo-20261020-090000', 'hwpRo-20261021-090000']);
    expect(readdirSync(join(work, 'hwpRoBackup'))).toHaveLength(3);
  });
});

describe('clean.bat', () => {
  it('종류별로 찾고, 문서·회원·백업처럼 쓰는 것은 건드리지 않는다', () => {
    put('메모.txt');
    put('old-copy/a.hwp');
    put('hwpRo-docs/samples/footnote-01.hwp');
    put('backups/공유/계획.hwp/2026-11-01T00-00-00-000Z.hwp');
    put('backups/지운문서.hwp/2026-11-01T00-00-00-000Z.hwp');
    put('trash/2026-09-01 옛문서.hwp');
    age('trash/2026-09-01 옛문서.hwp', 40);
    put('trash/2026-11-03 어제.hwp');
    const plan = Object.fromEntries(planClean(work).map((g: { key: string; paths: string[] }) => [g.key, g.paths.map((p) => p.slice(work.length + 1).replace(/\\/g, '/')).sort()]));
    expect(plan).toEqual({
      temp: ['hwpRo-docs/.계획.hwp.hwpro-ab12cd34.tmp', 'state.json.tmp'],
      unknown: ['old-copy', '메모.txt'],
      samples: ['hwpRo-docs/samples'],
      orphans: ['backups/지운문서.hwp'],
      oldTrash: ['trash/2026-09-01 옛문서.hwp'],
    });
  });

  it('옮기기는 trash\\정리 날짜 아래로 경로를 지켜 옮기고, 지우기는 지운다', () => {
    put('hwpRo-docs/samples/footnote-01.hwp');
    const groups = planClean(work);
    const now = new Date(2026, 10, 4, 9, 30, 0);
    const dest = applyClean(work, groups.find((g: { key: string }) => g.key === 'samples'), now);
    expect(dest).toMatch(/trash[\\/]정리 20261104-093000$/);
    expect(existsSync(join(dest, 'hwpRo-docs/samples/footnote-01.hwp'))).toBe(true);
    expect(existsSync(join(work, 'hwpRo-docs/samples'))).toBe(false);
    applyClean(work, groups.find((g: { key: string }) => g.key === 'temp'), now);
    expect(existsSync(join(work, 'state.json.tmp'))).toBe(false);
    expect(existsSync(join(work, 'hwpRo-docs/공유/계획.hwp'))).toBe(true);
  });

  it('정리할 것이 없으면 빈 목록', () => {
    rmSync(join(work, 'state.json.tmp'));
    rmSync(join(work, 'hwpRo-docs/.계획.hwp.hwpro-ab12cd34.tmp'));
    expect(planClean(work)).toEqual([]);
  });
});
