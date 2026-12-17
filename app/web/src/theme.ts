// 화면 색 고르기: 자동(Windows 설정)·밝게(시안 A)·어둡게(시안 B). 이 브라우저에 기억하고 html[data-theme] 로 적용한다 (사용자 결정 2026-11-26)
export type ThemeChoice = 'auto' | 'light' | 'dark';

const KEY = 'hwpro.theme';

export function themeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(choice: ThemeChoice = themeChoice()) {
  const root = document.documentElement;
  if (choice === 'auto') root.removeAttribute('data-theme');
  else root.dataset.theme = choice;
}

// 색이 바뀌면 알릴 곳 (편집기 둘레 맞추기)
const listeners: ((choice: ThemeChoice) => void)[] = [];
export function onThemeChange(fn: (choice: ThemeChoice) => void) {
  listeners.push(fn);
}

export function setTheme(choice: ThemeChoice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // 저장소를 못 쓰면 이번 창에서만
  }
  applyTheme(choice);
  for (const fn of listeners) fn(choice);
}

// 다른 탭에서 바꾸면 따라간다
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  applyTheme();
  for (const fn of listeners) fn(themeChoice());
});
applyTheme();
