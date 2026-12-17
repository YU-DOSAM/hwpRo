// 마스터 PC 의 「hwpRo」(hwpRo.exe --open)를 주소창 없는 창으로 연다 — 크롬, 없으면 엣지를 --app 으로(회원 PC 바탕 화면 아이콘과 같게, H31). 둘 다 없으면 null
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 찾을 자리 — 레지스트리 App Paths(이 사용자 → 이 PC) 다음 흔한 설치 자리. 크롬이 먼저 */
export function browserCandidates(env: NodeJS.ProcessEnv, appPath: (exe: string) => string | null): string[] {
  const pf = env.ProgramFiles ?? 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA ?? '';
  return [
    appPath('chrome.exe'),
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local && join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    appPath('msedge.exe'),
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter((p): p is string => !!p);
}

/** 레지스트리 App Paths 의 기본값. 없으면 null */
function regAppPath(exe: string): string | null {
  for (const root of ['HKCU', 'HKLM']) {
    try {
      const out = execFileSync('reg', ['query', `${root}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`, '/ve'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const m = /REG_(?:EXPAND_)?SZ\s+(.+)/.exec(out);
      if (m) return m[1].trim().replace(/^"|"$/g, '');
    } catch {
      // 그 자리에 없다
    }
  }
  return null;
}

export function findAppBrowser(): string | null {
  return browserCandidates(process.env, regAppPath).find((p) => existsSync(p)) ?? null;
}
