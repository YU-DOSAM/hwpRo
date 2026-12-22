// 회원 관리 화면(마스터만). 회원 등록 요청 승인·회원 추가·수정·사용 중지·비밀번호 초기화·삭제와 임시 비밀번호 안내문, 그리고 '설정'(#settings: 문서 폴더·HTTPS 인증서)
import { approveRequest, authStatus, createUser, deleteUser, getSettings, listRequests, listUsers, onUnauthorized, pickDocsDir, rejectRequest, remakeCert, resetUser, ROLE_LABEL, serverInfo, setDocsDir, updateUser, type MemberRequest, type Role, type Settings, type User } from './api.ts';
import { watchEditors } from './presence.ts';
import qrcode from 'qrcode-generator';
import { watchSession } from './session-watch.ts';
import { ICON, avatar } from './icons.ts';
import './theme.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
  const svg = ICON[el.dataset.icon as keyof typeof ICON];
  if (svg) el.insertAdjacentHTML('afterbegin', svg);
}
const ui = {
  who: $('who'), denied: $('denied'), add: $('add'), list: $('list'), users: $('users'),
  addForm: $<HTMLFormElement>('form-add'), addError: $('add-error'), listError: $('list-error'),
  issued: $('issued'), issuedTitle: $('issued-title'), issuedText: $('issued-text'), issuedLocal: $('issued-local'), issuedOthers: $('issued-others'), issuedQr: $('issued-qr'),
  copy: $<HTMLButtonElement>('btn-copy'), issuedClose: $<HTMLButtonElement>('btn-issued-close'),
  edit: $<HTMLDialogElement>('edit'), editForm: $<HTMLFormElement>('form-edit'), editTitle: $('edit-title'),
};

const day = (ms: number) => new Date(ms).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
const time = (ms?: number) => (ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');

function stateOf(u: User): [string, string] {
  if (u.status === 'disabled') return ['사용 중지', 'disabled'];
  if (u.mustChange && u.tempExpiresAt && u.tempExpiresAt < Date.now()) return ['임시 비밀번호 만료', 'expired'];
  if (u.mustChange) return [`첫 접속 대기 (${time(u.tempExpiresAt)}까지)`, 'waiting'];
  return ['사용 중', 'active'];
}

// 회원 출입구 주소 (같은 네트워크의 다른 PC에서 여는 주소). 회원 출입구가 꺼져 있으면 빈 목록
let lanUrls: string[] = [];
// 회원 출입구가 HTTPS 면 처음 열 때 사내 인증서를 넣는 차례가 나온다고 알린다
let certGuide = false;

// 접속 주소 QR(SVG). 주소는 서버가 준 것이라 그대로 넣어도 된다
function qrSvg(text: string): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

// 임시 비밀번호는 서버가 이번 응답에서만 알려 준다. 회원에게 그대로 보낼 수 있는 안내문으로 보여 준다
function showIssued(title: string, user: User, tempPassword: string) {
  ui.issuedTitle.textContent = title;
  ui.issuedText.textContent = [
    'hwpRo 접속 안내',
    `접속 주소: ${lanUrls[0] ?? `${location.origin}/`}`,
    ...(certGuide ? ['처음 열면 사내 인증서를 넣는 차례가 나옵니다(PC·폰마다 한 번).'] : []),
    `아이디: ${user.id}`,
    `임시 비밀번호: ${tempPassword}`,
    `처음 로그인하면 비밀번호를 바꾸게 됩니다. 임시 비밀번호는 ${user.tempExpiresAt ? day(user.tempExpiresAt) : '7일 뒤'}까지 쓸 수 있습니다.`,
  ].join('\n');
  // 폰은 주소를 치지 않고 찍어서 연다
  ui.issuedQr.hidden = !lanUrls[0];
  if (lanUrls[0]) ui.issuedQr.querySelector('div')!.innerHTML = qrSvg(lanUrls[0]);
  ui.issuedLocal.hidden = lanUrls.length > 0;
  ui.issuedOthers.hidden = lanUrls.length < 2;
  ui.issuedOthers.textContent = `이 PC의 주소가 여러 개입니다(${lanUrls.join(', ')}). 회원 PC에서 열리지 않으면 다른 주소로 바꿔 알려 주세요.`;
  ui.copy.textContent = '복사';
  ui.issued.hidden = false;
  ui.issued.scrollIntoView({ block: 'nearest' });
}

ui.copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(ui.issuedText.textContent ?? '');
    ui.copy.textContent = '복사했습니다';
  } catch {
    // 클립보드를 못 쓰면 글을 선택해 두어 Ctrl+C로 복사하게 한다
    getSelection()?.selectAllChildren(ui.issuedText);
    ui.copy.textContent = 'Ctrl+C로 복사하세요';
  }
};
ui.issuedClose.onclick = () => {
  ui.issued.hidden = true;
  ui.issuedText.textContent = '';
};

// 버튼을 누르는 동안 막고, 실패하면 목록 위에 이유를 보여 준다
async function act(button: HTMLButtonElement, run: () => Promise<unknown>) {
  button.disabled = true;
  ui.listError.textContent = '';
  try {
    await run();
    await refresh();
  } catch (e) {
    ui.listError.textContent = (e as Error).message;
  } finally {
    button.disabled = false;
  }
}

function button(label: string, onClick: (b: HTMLButtonElement) => void, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.className = `btn sm ${className}`.trim();
  b.onclick = () => onClick(b);
  return b;
}

// 상태 꼬리표 색 (사용 중 초록, 첫 접속 대기 파랑, 사용 중지·만료 빨강)
const CHIP: Record<string, string> = { active: 'ok', waiting: 'accent', disabled: 'bad', expired: 'bad' };

function row(u: User) {
  const tr = document.createElement('tr');
  tr.dataset.id = u.id;
  const [state, stateClass] = stateOf(u);
  // 회원: 얼굴 · 성명 / 아이디
  const person = document.createElement('td');
  person.className = 'person';
  const txt = document.createElement('span');
  txt.className = 'txt';
  const name = document.createElement('b');
  name.textContent = u.name;
  const id = document.createElement('span');
  id.textContent = u.id;
  txt.append(name, id);
  const pw = document.createElement('div');
  pw.className = 'pw';
  pw.append(avatar(u.name, undefined, 'lg'), txt);
  person.append(pw);
  const role = document.createElement('td');
  const roleChip = document.createElement('span');
  roleChip.className = `chip ${u.role === 'master' ? 'accent' : ''}`.trim();
  roleChip.textContent = ROLE_LABEL[u.role];
  role.append(roleChip);
  const st = document.createElement('td');
  st.className = `state-${stateClass}`;
  const stChip = document.createElement('span');
  stChip.className = `chip ${CHIP[stateClass] ?? ''}`.trim();
  stChip.textContent = state;
  st.append(stChip);
  const last = document.createElement('td');
  last.textContent = time(u.lastLoginAt);
  const memo = document.createElement('td');
  memo.className = 'memo';
  memo.textContent = u.memo ?? '';
  tr.append(person, role, st, last, memo);
  const actions = document.createElement('td');
  actions.className = 'actions';
  const buttons = document.createElement('span');
  buttons.className = 'row';
  actions.append(buttons);
  if (u.role === 'master') {
    buttons.className = 'note';
    buttons.textContent = '마스터는 바꿀 수 없습니다';
  } else {
    buttons.append(
      button('수정', () => openEdit(u)),
      u.status === 'active'
        ? button('사용 중지', (b) => {
          if (confirm(`${u.name}(${u.id})의 사용을 중지할까요?\n지금 접속 중이면 바로 끊깁니다. 나중에 다시 사용하게 할 수 있습니다.`)) act(b, () => updateUser(u.id, { status: 'disabled' }));
        })
        : button('다시 사용', (b) => act(b, () => updateUser(u.id, { status: 'active' }))),
      button('비밀번호 초기화', (b) => {
        if (!confirm(`${u.name}(${u.id})에게 새 임시 비밀번호를 줄까요?\n지금 쓰는 비밀번호는 바로 못 쓰게 되고, 접속 중이면 끊깁니다.`)) return;
        act(b, async () => {
          const { user, tempPassword } = await resetUser(u.id);
          showIssued(`${user.name}(${user.id})의 새 임시 비밀번호`, user, tempPassword);
        });
      }),
      button('삭제', (b) => {
        if (confirm(`${u.name}(${u.id})을(를) 삭제할까요?\n되돌릴 수 없습니다. 잠시 막기만 하려면 [사용 중지]를 쓰세요.`)) act(b, () => deleteUser(u.id));
      }, 'danger'),
    );
  }
  tr.append(actions);
  return tr;
}

async function refresh() {
  const { users } = await listUsers();
  ui.users.replaceChildren(...users.map(row));
  // 요약 숫자: 회원(마스터 빼고) · 편집자 · 열람자 · 첫 접속 대기
  const members = users.filter((u) => u.role !== 'master');
  const stat = (n: number, label: string) => {
    const el = document.createElement('div');
    el.className = 'card stat';
    const b = document.createElement('b');
    b.textContent = String(n);
    const span = document.createElement('span');
    span.textContent = label;
    el.append(b, span);
    return el;
  };
  $('stats').replaceChildren(
    stat(members.length, '회원'),
    stat(members.filter((u) => u.role === 'editor').length, '편집자'),
    stat(members.filter((u) => u.role === 'viewer').length, '열람자'),
    stat(members.filter((u) => u.mustChange).length, '첫 접속 대기'),
  );
}

// ── 회원 등록 요청 (H39) ──
let requests: MemberRequest[] = [];
function requestItem(r: MemberRequest) {
  const li = document.createElement('li');
  li.dataset.id = r.id;
  const txt = document.createElement('span');
  txt.className = 'txt';
  const who = document.createElement('b');
  const id = document.createElement('span');
  id.textContent = ` ${r.id}`;
  who.append(r.name, id);
  const more = document.createElement('span');
  more.textContent = [r.memo, `${time(r.at)} 요청`, `접속한 곳 ${r.from}`].filter(Boolean).join(' · ');
  txt.append(who, more);
  const role = document.createElement('select');
  role.setAttribute('aria-label', `${r.name}의 권한`);
  role.append(new Option(ROLE_LABEL.editor, 'editor'), new Option(ROLE_LABEL.viewer, 'viewer'));
  const run = async (b: HTMLButtonElement, job: () => Promise<unknown>) => {
    b.disabled = true;
    const error = $('requests-error');
    error.textContent = '';
    try {
      await job();
      await refresh();
    } catch (e) {
      error.textContent = (e as Error).message;
    }
    await refreshRequests(); // 다른 창에서 먼저 처리했어도 목록을 맞춘다
    b.disabled = false;
  };
  const actions = document.createElement('span');
  actions.className = 'act';
  actions.append(
    role,
    button('승인', (b) => run(b, () => approveRequest(r.id, role.value as Role)), 'primary'),
    button('거절', (b) => {
      if (confirm(`${r.name}(${r.id})의 등록 요청을 거절할까요?\n요청한 사람에게 따로 알리지 않습니다. 다시 요청할 수는 있습니다.`)) run(b, () => rejectRequest(r.id));
    }, 'danger'),
  );
  li.append(avatar(r.name, undefined, 'lg'), txt, actions);
  return li;
}
function showRequests() {
  $('requests').hidden = location.hash === '#settings' || !requests.length;
}
async function refreshRequests() {
  const next = (await listRequests()).requests;
  // 그대로면 다시 그리지 않는다(고르던 권한이 풀리지 않게)
  if (JSON.stringify(next) !== JSON.stringify(requests)) {
    requests = next;
    $('request-list').replaceChildren(...requests.map(requestItem));
    $('requests-count').textContent = `${requests.length}건`;
  }
  showRequests();
}

let editing: User | null = null;
function openEdit(u: User) {
  editing = u;
  ui.editTitle.textContent = `${u.id} 수정`;
  const f = ui.editForm.elements as unknown as Record<'name' | 'role' | 'memo', HTMLInputElement>;
  f.name.value = u.name;
  f.role.value = u.role;
  f.memo.value = u.memo ?? '';
  (ui.editForm.querySelector('.error') as HTMLElement).textContent = '';
  ui.edit.showModal();
}
(ui.editForm.querySelector('.cancel') as HTMLButtonElement).onclick = () => ui.edit.close();
ui.editForm.onsubmit = async (e) => {
  e.preventDefault();
  if (!editing) return;
  const data = new FormData(ui.editForm);
  const submit = ui.editForm.querySelector('button[type=submit]') as HTMLButtonElement;
  submit.disabled = true;
  try {
    await updateUser(editing.id, { name: String(data.get('name')).trim(), role: data.get('role') as Role, memo: String(data.get('memo')).trim() });
    ui.edit.close();
    await refresh();
  } catch (err) {
    (ui.editForm.querySelector('.error') as HTMLElement).textContent = (err as Error).message;
  } finally {
    submit.disabled = false;
  }
};

ui.addForm.onsubmit = async (e) => {
  e.preventDefault();
  const data = new FormData(ui.addForm);
  const submit = ui.addForm.querySelector('button[type=submit]') as HTMLButtonElement;
  submit.disabled = true;
  ui.addError.textContent = '';
  try {
    const { user, tempPassword } = await createUser({
      id: String(data.get('id')).trim(), name: String(data.get('name')).trim(),
      role: data.get('role') as Role, memo: String(data.get('memo')).trim() || undefined,
    });
    ui.addForm.reset();
    showIssued(`${user.name}(${user.id})을(를) 추가했습니다. 회원에게 알려 줄 내용`, user, tempPassword);
    await refresh();
  } catch (err) {
    ui.addError.textContent = (err as Error).message;
  } finally {
    submit.disabled = false;
  }
};

// ── 설정 (#settings) ──
const set = {
  docs: $('set-docs'), cert: $('set-cert'), busy: $('settings-busy'),
  docsNow: $('docs-now'), docsState: $('docs-state'), workNow: $('work-now'), docsMissing: $('docs-missing'), docsError: $('docs-error'),
  docsForm: $<HTMLFormElement>('form-docs'), pick: $<HTMLButtonElement>('btn-pick'), docsReset: $<HTMLButtonElement>('btn-docs-reset'),
  certOff: $('cert-off'), certOn: $('cert-on'), certNames: $('cert-names'), certValid: $('cert-valid'), certWarn: $('cert-warn'), certRootNote: $('cert-root-note'), certError: $('cert-error'),
  certForm: $<HTMLFormElement>('form-cert'),
};
let settings: Settings | null = null;

function chip(text: string, cls = '') {
  const c = document.createElement('span');
  c.className = `chip ${cls}`.trim();
  c.textContent = text;
  return c;
}

function renderSettings(s: Settings) {
  settings = s;
  set.docsNow.textContent = s.docsDir;
  set.workNow.textContent = s.workDir;
  set.docsState.className = `chip ${!s.docsReady ? 'bad' : s.docsCustom ? 'accent' : ''}`.trim();
  set.docsState.textContent = !s.docsReady ? '찾지 못함' : s.docsCustom ? '따로 고른 폴더' : '기본 폴더';
  set.docsMissing.textContent = s.docsReady ? '' : '이 폴더를 찾지 못해 문서를 열 수 없습니다. 드라이브(구글 드라이브·USB·네트워크)가 연결되면 저절로 다시 씁니다. 그대로 두려면 다른 폴더를 고르거나 기본 폴더로 되돌리세요.';
  set.docsReset.disabled = !s.docsCustom;
  // 부팅 작업(시스템 계정)으로 돌면 창을 띄울 수 없다 — 경로를 적는다(H33)
  set.pick.hidden = !s.canPick;
  set.certOff.hidden = s.lanPort !== null;
  set.certOn.hidden = s.lanPort === null;
  if (s.lanPort === null) return;
  const names = s.cert?.names ?? [];
  set.certNames.replaceChildren(...(names.length ? names.map((n) => chip(n)) : [chip('인증서가 없습니다', 'bad')]));
  const until = s.cert?.validTo ? new Date(s.cert.validTo) : null;
  set.certValid.textContent = until ? `${day(until.getTime())}${until.getTime() < Date.now() + 60 * 86_400_000 ? (until.getTime() < Date.now() ? ' (끝났습니다. 다시 만드세요)' : ' (60일 안에 끝납니다. 다시 만드세요)') : ''}` : '-';
  // 이 PC 의 이름·사내 IP 가 바뀌어 인증서에 없으면 회원 PC 에서 경고가 뜬다
  const lost = s.localNames.filter((n) => !names.some((m) => m.toLowerCase() === n.toLowerCase()));
  // 아이폰(iOS 13~)은 825일 넘는 서버 인증서를 믿지 않는다 — 1.0.24 까지 만든 5년짜리(H36)
  set.certWarn.textContent = !s.cert ? '인증서가 없어 회원 출입구가 http 로 열려 있습니다. [다시 만들기]로 만드세요.'
    : lost.length ? `이 PC 의 이름·주소 중 인증서에 없는 것이 있습니다(${lost.join(', ')}). 이 주소로 들어오는 회원은 경고를 봅니다. [다시 만들기]로 고치세요.`
    : (s.cert.spanDays ?? 0) > 825 ? '이 인증서는 기간이 길어(825일 넘음) 아이폰이 믿지 않습니다. [다시 만들기]로 새로 만드세요. 이번 한 번은 회원 PC·폰마다 인증서를 다시 넣어야 합니다.' : '';
  set.certRootNote.textContent = s.cert?.rootKey ? '다시 만들어도 사내 인증 기관은 그대로라 회원 PC·폰은 다시 넣지 않아도 됩니다.' : '다시 만들면 회원 PC·폰마다 인증서를 다시 넣어야 합니다(처음 주소에서 안내가 나옵니다).';
  const local = new Set(s.localNames.map((n) => n.toLowerCase()));
  (set.certForm.elements.namedItem('extra') as HTMLInputElement).value = names.filter((n) => !local.has(n.toLowerCase()) && n !== 'localhost' && n !== '127.0.0.1').join(', ');
}

// 서버를 다시 켜기 전에 끊길 사람을 알린다
function confirmRestart(what: string) {
  const who = settings?.openers ?? [];
  const cut = who.length ? `\n\n지금 문서를 연 사람 ${who.length}명(${who.slice(0, 5).join(', ')}${who.length > 5 ? ' 등' : ''})의 연결이 끊깁니다. 저장하지 않은 내용이 있으면 먼저 저장하게 하세요.` : '';
  return confirm(`${what}\n서버가 다시 켜지며 연결이 몇 초 끊깁니다.${cut}`);
}

// 서버가 다시 켜질 때까지 기다렸다가 설정을 새로 읽는다
async function waitRestart(done: string) {
  set.busy.hidden = false;
  set.busy.textContent = '서버를 다시 켜는 중입니다…';
  await new Promise((r) => setTimeout(r, 1200));
  for (let i = 0; i < 60; i++) {
    const s = await getSettings().catch(() => null);
    if (s) {
      renderSettings(s);
      set.busy.textContent = done;
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  set.busy.textContent = '서버가 다시 켜지지 않습니다. 시작 메뉴 › hwpRo 로 다시 켜 보세요.';
}

async function settingsAct(button: HTMLButtonElement, error: HTMLElement, run: () => Promise<boolean>, done: string | (() => string)) {
  button.disabled = true;
  error.textContent = '';
  try {
    if (await run()) await waitRestart(typeof done === 'string' ? done : done());
  } catch (e) {
    error.textContent = (e as Error).message;
  } finally {
    button.disabled = false;
    if (settings) set.docsReset.disabled = !settings.docsCustom;
  }
}

set.pick.onclick = async () => {
  set.pick.disabled = true;
  set.docsError.textContent = '';
  try {
    // 창은 이 PC 화면에 뜬다(다른 창 뒤에 숨으면 작업 표시줄을 보세요)
    const { path } = await pickDocsDir();
    if (path) (set.docsForm.elements.namedItem('path') as HTMLInputElement).value = path;
  } catch (e) {
    set.docsError.textContent = (e as Error).message;
  } finally {
    set.pick.disabled = false;
  }
};
set.docsForm.onsubmit = (e) => {
  e.preventDefault();
  const path = String(new FormData(set.docsForm).get('path')).trim();
  if (!confirmRestart(`문서 폴더를 「${path}」(으)로 바꿀까요?`)) return;
  const submit = set.docsForm.querySelector('button[type=submit]') as HTMLButtonElement;
  void settingsAct(submit, set.docsError, async () => (await setDocsDir({ path })).restarting, '문서 폴더를 바꿨습니다.').then(() => set.docsForm.reset());
};
set.docsReset.onclick = () => {
  if (!settings || !confirmRestart(`문서 폴더를 기본 폴더(${settings.defaultDocsDir})로 되돌릴까요?`)) return;
  void settingsAct(set.docsReset, set.docsError, async () => (await setDocsDir({ reset: true })).restarting, '기본 문서 폴더로 되돌렸습니다.');
};
set.certForm.onsubmit = (e) => {
  e.preventDefault();
  const extra = String(new FormData(set.certForm).get('extra')).split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  if (!confirmRestart(`HTTPS 인증서를 다시 만들까요?\n${settings?.cert?.rootKey ? '사내 인증 기관은 그대로라 회원 PC·폰은 다시 넣지 않아도 됩니다.' : '회원 PC·폰마다 인증서를 다시 넣어야 합니다.'}`)) return;
  const submit = set.certForm.querySelector('button[type=submit]') as HTMLButtonElement;
  let kept = false;
  void settingsAct(submit, set.certError, async () => {
    const r = await remakeCert(extra);
    kept = r.rootKept;
    return r.restarting;
  }, () => (kept ? '인증서를 다시 만들었습니다. 사내 인증 기관은 그대로라 회원 PC·폰은 그대로 씁니다.' : '인증서를 다시 만들었습니다. 회원에게 처음 주소로 들어가 인증서를 다시 넣으라고 알려 주세요.'));
};

// 위 띠의 회원 관리 · 설정 (주소 #settings 로 설정을 연다)
function showView() {
  const view = location.hash === '#settings' ? 'settings' : 'members';
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#views a')) {
    if (a.dataset.view === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = view === 'settings' ? 'hwpRo 설정' : 'hwpRo 회원 관리';
  ui.add.hidden = ui.list.hidden = $('head').hidden = $('stats').hidden = view !== 'members';
  if (view !== 'members') ui.issued.hidden = true;
  showRequests();
  set.docs.hidden = set.cert.hidden = view !== 'settings';
  if (view === 'settings') {
    set.busy.hidden = true;
    getSettings().then(renderSettings, (e) => { set.docsError.textContent = (e as Error).message; });
  }
}

// 로그인이 끊기면 첫 화면(로그인)으로 보낸다
onUnauthorized(() => location.assign('/'));
// 로그인이 끊기면(같은 아이디로 다른 곳에서 로그인 등) 바로 첫 화면(로그인 창과 이유 안내)으로 보낸다
watchSession(() => location.assign('/'));

const { user } = await authStatus();
if (!user || user.mustChange) {
  location.assign('/');
} else {
  const label = document.createElement('span');
  label.textContent = `${user.name} · ${ROLE_LABEL[user.role]}`;
  ui.who.replaceChildren(avatar(user.name), label);
  if (user.role !== 'master') {
    ui.denied.hidden = false;
  } else {
    $('views').hidden = false;
    showView();
    addEventListener('hashchange', showView);
    ({ lanUrls, certGuide } = await serverInfo().catch(() => ({ lanUrls: [], certGuide: false })));
    await refresh().catch((e) => { ui.listError.textContent = (e as Error).message; });
    await refreshRequests().catch((e) => { ui.listError.textContent = (e as Error).message; });
    // 요청이 오면 새로 고치지 않아도 바로 나타난다
    watchEditors(() => {}, () => {}, () => {}, () => void refreshRequests().catch(() => {}));
    document.body.dataset.ready = 'true';
  }
}
