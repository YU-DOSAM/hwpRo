// 이 탭의 로그인이 끊겼는지 지켜본다. 같은 아이디로 다른 탭에서 로그인하면 그 탭이 알려 주어 바로, 다른 PC에서 로그인했으면
// 몇 초 안에 알아채 로그인 창(이유 안내)을 띄운다 (사용자 보고 2026-11-03: 앞 창이 파일을 눌러야 로그아웃됐다).
// 알림 전용 연결을 계속 열어 두지 않는다. 브라우저는 한 주소에 연결을 6개까지만 열어서, 탭이 많으면 다른 요청이 막힌다
import { authStatus } from './api.ts';
import { TAB_ID } from './tab.ts';

const CHECK_MS = 5000;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('hwpro-auth') : null;

// 이 탭에서 로그인했다. 같은 브라우저의 다른 탭에 알린다 (같은 아이디면 그 탭은 이제 끊겼다)
export function announceLogin(userId: string) {
  channel?.postMessage({ type: 'login', userId, tab: TAB_ID });
}

// onLoggedOut(replaced): 로그인이 끊겼을 때 한 번 부른다. replaced면 같은 아이디로 다른 곳에서 로그인한 것.
// 다시 로그인하면(상태가 다시 로그인으로 보이면) 다음 끊김도 알린다
export function watchSession(onLoggedOut: (replaced: boolean) => void) {
  let reported = false;
  let checking = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      const status = await authStatus();
      if (status.user) reported = false;
      else if (!reported) {
        reported = true;
        onLoggedOut(!!status.replaced);
      }
    } catch {
      // 서버가 잠시 꺼졌거나 다시 켜지는 중이면 다음 확인을 기다린다 (로그아웃으로 보지 않는다)
    } finally {
      checking = false;
    }
  };
  channel?.addEventListener('message', (e) => {
    if (e.data?.type === 'login' && e.data.tab !== TAB_ID) check();
  });
  // 숨은 탭은 브라우저가 타이머를 늦추므로, 다시 볼 때 바로 확인한다
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, CHECK_MS);
}

export const REPLACED_NOTICE = '같은 아이디로 다른 창(또는 다른 PC)에서 로그인해서 이 창은 로그아웃되었습니다. 이 창에서 다시 로그인하면 그쪽이 로그아웃됩니다.';
