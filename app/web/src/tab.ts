// 이 탭의 번호. 탭마다 따로 로그인하도록(사용자 요청 2026-11-03) 모든 API 요청에 x-hwpro-tab 머리로 붙인다.
// sessionStorage는 탭마다 따로라서 새 탭은 새 번호(→ 로그인 창)를 받는다. 진단처럼 새 탭으로 여는 화면에는 주소의 #tab=으로 넘긴다
const KEY = 'hwpro-tab';

function makeId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// 홈 화면에 설치한 앱으로 열렸는지(안드로이드·PC 는 display-mode, 아이폰은 navigator.standalone).
// 앱은 열 때마다 새 창이라 탭 번호를 localStorage 에 두어, 닫았다 열어도 로그인이 남게 한다(사용자 요청 2026-12-16 '폰을 앱처럼')
export const IS_APP = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function resolveTabId(): string {
  const fromHash = /(?:^#|&)tab=([A-Za-z0-9_-]{8,64})/.exec(location.hash)?.[1];
  if (fromHash) history.replaceState(null, '', location.pathname + location.search);
  try {
    const store = IS_APP ? localStorage : sessionStorage;
    const id = fromHash ?? store.getItem(KEY) ?? makeId();
    store.setItem(KEY, id);
    return id;
  } catch {
    return fromHash ?? makeId(); // 저장소를 못 쓰면 이 화면에서만 (새로 고치면 다시 로그인)
  }
}

export const TAB_ID = resolveTabId();
// 보안 입구가 요구하는 전용 머리 + 이 탭의 번호. 앱이면 서버가 로그인 쿠키를 7일 남긴다
export const APP: Record<string, string> = { 'x-hwpro': '1', 'x-hwpro-tab': TAB_ID, ...(IS_APP ? { 'x-hwpro-app': '1' } : {}) };
