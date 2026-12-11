// 회원 관리 화면(마스터만). 회원 추가·수정·사용 중지·비밀번호 초기화·삭제와 임시 비밀번호 안내문
import { authStatus, createUser, deleteUser, listUsers, onUnauthorized, resetUser, ROLE_LABEL, serverInfo, updateUser, type Role, type User } from './api.ts';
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
    ui.add.hidden = ui.list.hidden = false;
    $('head').hidden = $('stats').hidden = false;
    ({ lanUrls, certGuide } = await serverInfo().catch(() => ({ lanUrls: [], certGuide: false })));
    await refresh().catch((e) => { ui.listError.textContent = (e as Error).message; });
    document.body.dataset.ready = 'true';
  }
}
