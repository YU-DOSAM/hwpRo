// 로그인 창. 마스터 첫 설정, 아이디·비밀번호 로그인, 회원 등록 요청, 첫 접속 비밀번호 변경을 한 겹의 화면(#auth)에서 처리한다
import { authStatus, changePassword, login, requestMember, setupMaster, type User } from './api.ts';
import { announceLogin, REPLACED_NOTICE } from './session-watch.ts';

const overlay = document.getElementById('auth') as HTMLElement;
const forms = {
  setup: document.getElementById('form-setup') as HTMLFormElement,
  login: document.getElementById('form-login') as HTMLFormElement,
  request: document.getElementById('form-request') as HTMLFormElement,
  change: document.getElementById('form-change') as HTMLFormElement,
};

// 폼 하나만 보여 주고, 제출이 성공할 때까지 오류를 그 폼 안에 보여 준다. 취소하면 null
function runForm<T>(form: HTMLFormElement, submit: (data: FormData) => Promise<T>, notice = ''): Promise<T | null> {
  for (const f of Object.values(forms)) f.hidden = f !== form;
  overlay.hidden = false;
  const error = form.querySelector('.error') as HTMLElement;
  const notes = form.querySelector('.notice') as HTMLElement | null;
  if (notes) notes.textContent = notice;
  error.textContent = '';
  form.reset();
  [...form.querySelectorAll('input')].find((i) => i.offsetParent !== null)?.focus();
  return new Promise((resolve) => {
    const done = (value: T | null) => {
      form.onsubmit = null;
      form.onreset = null;
      overlay.hidden = true;
      resolve(value);
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('button[type=submit]') as HTMLButtonElement;
      button.disabled = true;
      error.textContent = '';
      try {
        done(await submit(new FormData(form)));
      } catch (err) {
        error.textContent = (err as Error).message;
      } finally {
        button.disabled = false;
      }
    };
    const cancel = form.querySelector('button.cancel') as HTMLButtonElement | null;
    if (cancel) cancel.onclick = () => done(null);
  });
}

const text = (data: FormData, key: string) => String(data.get(key) ?? '');

function checkPair(data: FormData, key: string) {
  if (text(data, key) !== text(data, 'confirm')) throw new Error('두 비밀번호가 서로 다릅니다.');
}

// 로그인할 때까지 묻는다. [회원 등록 요청](button.cancel)을 누르면 요청 창을 다녀온 뒤 다시 로그인 창으로
async function loginForm(notice = ''): Promise<{ user: User; password: string }> {
  for (;;) {
    const done = await runForm(forms.login, async (data) => {
      const password = text(data, 'password');
      const { user } = await login(text(data, 'id').trim(), password);
      announceLogin(user.id); // 같은 브라우저의 다른 탭에 알린다 (같은 아이디면 그 탭이 바로 로그인 창을 띄운다)
      return { user, password };
    }, notice);
    if (done) return done;
    notice = (await requestForm()) ? '등록을 요청했습니다. 마스터가 승인하면 방금 정한 아이디와 비밀번호로 로그인할 수 있습니다.' : '';
  }
}

// 회원 등록 요청 (H39). 비밀번호를 스스로 정하므로 마스터가 임시 비밀번호를 전할 일이 없다. 취소하면 null
function requestForm() {
  return runForm(forms.request, async (data) => {
    checkPair(data, 'password');
    return requestMember({ id: text(data, 'id').trim(), name: text(data, 'name').trim(), memo: text(data, 'memo').trim(), password: text(data, 'password') });
  });
}

// 비밀번호 바꾸기. 방금 로그인할 때 쓴 비밀번호를 알면 '지금 비밀번호' 칸을 묻지 않는다.
// 첫 접속(forced)이면 취소할 수 없다
export function changePasswordForm(opts: { current?: string; forced: boolean }): Promise<User | null> {
  const currentField = forms.change.querySelector('.current') as HTMLElement;
  const currentInput = forms.change.querySelector('input[name=current]') as HTMLInputElement;
  currentField.hidden = opts.current !== undefined;
  currentInput.required = opts.current === undefined;
  (forms.change.querySelector('h2') as HTMLElement).textContent = opts.forced ? '처음 접속했습니다. 비밀번호를 바꾸세요' : '비밀번호 바꾸기';
  (forms.change.querySelector('button.cancel') as HTMLElement).hidden = opts.forced;
  return runForm(forms.change, async (data) => {
    checkPair(data, 'next');
    return (await changePassword(opts.current ?? text(data, 'current'), text(data, 'next'))).user;
  }, opts.forced ? '임시 비밀번호는 이번 한 번만 씁니다. 앞으로 쓸 비밀번호(8자 이상)를 정하세요.' : '');
}

// 로그인한 회원을 돌려준다. 필요하면 마스터 첫 설정 → 로그인 → 첫 접속 비밀번호 변경 순서로 묻는다
export async function ensureSignedIn(notice = ''): Promise<User> {
  const status = await authStatus();
  let user = status.user;
  let password: string | undefined;
  if (!user && status.replaced) notice ||= REPLACED_NOTICE;
  // 마스터 첫 설정은 마스터 PC에서만 된다. 회원 출입구로 먼저 들어온 사람에게는 기다리라고 알린다
  if (!user && status.setupNeeded && !status.local) notice ||= '아직 준비 중입니다. 마스터가 마스터 PC에서 먼저 설정해야 로그인할 수 있습니다.';
  if (!user && status.setupNeeded && status.local) {
    user = await runForm(forms.setup, async (data) => {
      checkPair(data, 'password');
      return (await setupMaster(text(data, 'password'))).user;
    });
  }
  // 마스터 PC(마스터 출입구)에서는 마스터가 비밀번호를 잊었을 때 갈 길을 알린다
  if (status.local) {
    (document.getElementById('login-hint') as HTMLElement).textContent =
      '마스터 비밀번호를 잊었으면 이 PC의 시작 메뉴 › hwpRo › 마스터 비밀번호 재설정(run.bat 으로 쓰면 app 폴더의 reset-master.bat)을 실행하세요. 회원은 마스터에게 문의하세요.';
  }
  // 회원 PC(Windows)에만 「바탕 화면 아이콘 만들기」. 폰·마스터 PC(설치 때 아이콘이 생긴다)에는 감춘다(H28).
  // 바로가기로 연 창에서도 보인다 — 서버 주소가 바뀌면 거기서 다시 만든다(2026-12-17 사용자 요청)
  (document.getElementById('login-shortcut-item') as HTMLElement).hidden = status.local || !/Windows/.test(navigator.userAgent);
  // 회원 등록 요청은 회원 출입구에서, 마스터가 첫 설정을 마친 뒤에만
  (document.getElementById('login-request-item') as HTMLElement).hidden = status.local || status.setupNeeded;
  if (!user) ({ user, password } = await loginForm(notice));
  if (user!.mustChange) user = await changePasswordForm({ current: password, forced: true });
  return user!;
}
