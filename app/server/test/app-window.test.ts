// 마스터 PC 「hwpRo」 를 주소창 없는 창으로(H31): 크롬을 먼저, 없으면 엣지. 실제 이 PC 에서 하나는 찾는다
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { browserCandidates, findAppBrowser } from '../src/app-window.ts';

describe('주소창 없는 창으로 열 브라우저', () => {
  it('레지스트리 자리 → 흔한 설치 자리 순, 크롬이 엣지보다 먼저', () => {
    const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
    const list = browserCandidates(env, (exe) => (exe === 'msedge.exe' ? 'C:\\reg\\msedge.exe' : null));
    expect(list[0]).toMatch(/Google.Chrome.Application.chrome\.exe$/);
    expect(list.findIndex((p) => p.endsWith('chrome.exe'))).toBeLessThan(list.indexOf('C:\\reg\\msedge.exe'));
    expect(list.filter((p) => p.endsWith('msedge.exe')).length).toBe(3);
  });

  it.skipIf(process.platform !== 'win32')('이 PC 에서 크롬이나 엣지를 찾는다', () => {
    const found = findAppBrowser();
    expect(found).toMatch(/(chrome|msedge)\.exe$/i);
    expect(existsSync(found!)).toBe(true);
  });
});
