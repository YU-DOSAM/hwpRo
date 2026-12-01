// 이 탭의 번호. 탭마다 따로 로그인하도록(사용자 요청 2026-11-03) 모든 API 요청에 x-hwpro-tab 머리로 붙인다.
// sessionStorage는 탭마다 따로라서 새 탭은 새 번호(→ 로그인 창)를 받는다. 진단처럼 새 탭으로 여는 화면에는 주소의 #tab=으로 넘긴다
const KEY = 'hwpro-tab';

function makeId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function resolveTabId(): string {
  const fromHash = /(?:^#|&)tab=([A-Za-z0-9_-]{8,64})/.exec(location.hash)?.[1];
  if (fromHash) history.replaceState(null, '', location.pathname + location.search);
  try {
    const id = fromHash ?? sessionStorage.getItem(KEY) ?? makeId();
    sessionStorage.setItem(KEY, id);
    return id;
  } catch {
    return fromHash ?? makeId(); // 저장소를 못 쓰면 이 화면에서만 (새로 고치면 다시 로그인)
  }
}

export const TAB_ID = resolveTabId();
// 보안 입구가 요구하는 전용 머리 + 이 탭의 번호
export const APP = { 'x-hwpro': '1', 'x-hwpro-tab': TAB_ID };
