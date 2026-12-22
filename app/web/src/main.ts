// hwpRo 웹 셸. 작업 폴더의 문서 목록, rhwp-studio 편집기(iframe), 자동 저장 상태를 묶는다
import { createEditor, type RhwpEditor } from '../../vendor/rhwp/npm/editor/index.js';
import { importDoc, listDir, newDoc, logout, onUnauthorized, readDoc, reportUnauthorized, ROLE_LABEL, trashDoc, writeDoc, type Entry, type Suspect } from './api.ts';
import { AutoSaver, lossMessage, type ContentLoss, type SaveState } from './autosave.ts';
import { changePasswordForm, ensureSignedIn } from './login.ts';
import { initLayout } from './layout.ts';
import { CoEdit, type CoEntry, type CoPos, type CoStudio } from './collab.ts';
import { anchorCovers, anchorsOverlap, type Anchor, type Op } from './collab-shift.ts';
import { LiveSession, type Cursor, type RoomState } from './live.ts';
import { REPLACED_NOTICE, watchSession } from './session-watch.ts';
import { sha256Hex } from './sha256.ts';
import { APP, IS_APP } from './tab.ts';
import { scrollPosition, setEditGuard, setWatching } from './watch-guard.ts';
import { ICON, avatar, colorOf } from './icons.ts';
import { onThemeChange, setTheme, themeChoice, type ThemeChoice } from './theme.ts';
import { toast, type ToastKind } from './toast.ts';
import { watchEditors } from './presence.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// 판 번호(빌드 때 package.json 에서). 계정 메뉴 맨 아래와 로그인 화면에 보인다 (사용자 요청 2026-12-14)
declare const __HWPRO_VERSION__: string;
for (const el of document.querySelectorAll<HTMLElement>('#menu-version, .app-version')) el.textContent = `hwpRo ${__HWPRO_VERSION__}`;

// 주소창 없는 창(바탕 화면 hwpRo·홈 화면 앱)은 처음 열 때 화면을 채운다. 브라우저가 이미 켜져 있으면 --start-maximized 를
// 무시하고 반쪽(945×1028)으로 열었다(2026-12-17 사용자 보고, 크롬·엣지 실측). 창마다 한 번만(sessionStorage) — 사용자가 줄이면 그대로 둔다. 폰에서는 아무 일 없다
if (IS_APP && !sessionStorage.getItem('hwpro-fit')) {
  sessionStorage.setItem('hwpro-fit', '1');
  const s = screen as Screen & { availLeft?: number; availTop?: number };
  if (outerWidth < s.availWidth - 8 || outerHeight < s.availHeight - 8) {
    try {
      moveTo(s.availLeft ?? 0, s.availTop ?? 0);
      resizeTo(s.availWidth, s.availHeight);
    } catch {
      // 크기를 바꿀 수 없는 창
    }
  }
}

// 아이콘 자리(data-icon)에 SVG 를 넣는다
for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
  const svg = ICON[el.dataset.icon as keyof typeof ICON];
  if (svg) el.insertAdjacentHTML('afterbegin', svg);
}

const ui = {
  docName: $('doc-name'), closeDoc: $<HTMLButtonElement>('btn-close-doc'), status: $('status'), message: $('message'),
  confirm: $<HTMLButtonElement>('btn-confirm'), reload: $<HTMLButtonElement>('btn-reload'), overwrite: $<HTMLButtonElement>('btn-overwrite'),
  crumbs: $('crumbs'), files: $<HTMLUListElement>('files'), placeholder: $('placeholder'), placeholderText: $('placeholder-text'),
  placeholderQuick: $('placeholder-quick'), docType: $('doc-type'), docWhere: $('doc-where'), search: $<HTMLInputElement>('file-search'),
  whoAv: $('who-av'), menuBtn: $<HTMLButtonElement>('btn-menu'), menu: $('account-menu'),
  newBtn: $<HTMLButtonElement>('btn-new'), importBtn: $<HTMLButtonElement>('btn-import'), importFile: $<HTMLInputElement>('import-file'), importBar: $('import-bar'),
  who: $('who'), adminLink: $('admin-link'), settingsLink: $('settings-link'), passwordBtn: $<HTMLButtonElement>('btn-password'), logoutBtn: $<HTMLButtonElement>('btn-logout'),
  presence: $('presence'), band: $('doc-band'), bandText: $('doc-band-text'), bandClose: $<HTMLButtonElement>('btn-band-close'),
};

const LABEL: Record<SaveState, string> = {
  saved: '저장됨', dirty: '변경됨', saving: '저장 중…', conflict: '충돌', failed: '저장 실패', confirm: '확인 필요',
};

initLayout();

// 로그인부터 한다. 마스터는 문서 폴더 전체를, 회원은 공유 폴더만 본다. 가져오기·지우기는 마스터만, 열람자는 저장하지 않는다
const me = await ensureSignedIn();
const isMaster = me.role === 'master';
const readOnly = me.role === 'viewer';
// 계정 카드: 얼굴 · 이름 / 권한 (글로는 '이름 · 권한')
{
  const n = document.createElement('span');
  n.className = 'n';
  n.textContent = me.name;
  const sep = document.createElement('span');
  sep.className = 'sep';
  sep.textContent = ' · ';
  const r = document.createElement('span');
  r.className = 'r';
  r.textContent = ROLE_LABEL[me.role];
  ui.who.replaceChildren(n, sep, r);
  ui.whoAv.replaceWith(Object.assign(avatar(me.name, undefined, 'lg'), { id: 'who-av' }));
}
initAccountMenu();
ui.adminLink.hidden = !isMaster;
ui.settingsLink.hidden = !isMaster;
ui.passwordBtn.hidden = ui.logoutBtn.hidden = false;
ui.importBar.hidden = readOnly; // 편집자도 공유 폴더에 넣는다(H34)

// 편집기(iframe)는 따로 준비되므로, 목록은 기다리지 않고 먼저 보여 준다
const editorReady: Promise<RhwpEditor> = createEditor('#editor', { studioUrl: '/studio/' });
let saver: AutoSaver | null = null;
let currentPath = '';
let currentDir = '';

// 안내: 문서 카드 안내 칸에 쓰고(해결 단추 곁), 놓치지 않게 화면 알림(토스트)도 띄운다
function say(text: string, kind: ToastKind = 'info') {
  ui.message.textContent = text;
  toast(text, kind);
}

// 문서 위 안내 띠. 열린 문서에 딸린 안내라 다른 문서를 열거나 닫으면 걷는다. 편집 화면은 띠 높이만큼 내려 띠가 문서를 가리지 않는다
const main = document.querySelector('main')!;
const fitBand = () => main.style.setProperty('--band', ui.band.hidden ? '0px' : `${ui.band.offsetHeight}px`);
new ResizeObserver(fitBand).observe(ui.band);
function band(text: string | null, kind: 'info' | 'warn' = 'info') {
  ui.band.hidden = !text;
  ui.band.dataset.kind = kind;
  ui.bandText.textContent = text ?? '';
  ui.band.querySelector('.ico')!.innerHTML = ICON[kind === 'warn' ? 'alert' : 'info'];
  fitBand();
}
ui.bandClose.addEventListener('click', () => band(null));

// 저장 상태가 손써야 하는 상태(실패·충돌·확인 필요)로 바뀌면 알림도 띄운다 (같은 상태·같은 글이면 한 번)
let lastStateToast = '';
function showState(state: SaveState, message: string) {
  const key = `${state}:${message}`;
  if ((state === 'failed' || state === 'conflict' || state === 'confirm') && message && key !== lastStateToast) toast(message, state === 'failed' ? 'error' : 'warn');
  lastStateToast = key;
  ui.status.hidden = false;
  ui.status.dataset.state = state;
  ui.status.textContent = state === 'saved' ? `${LABEL.saved} · ${new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}` : LABEL[state];
  ui.message.textContent = message;
  ui.confirm.hidden = state !== 'confirm';
  ui.reload.hidden = ui.overwrite.hidden = state !== 'conflict';
}

const kb = (n: number) => `${Math.round(n / 1024)}KB`;
const suspectMessage = (s: Suspect) =>
  (s.before
    ? `잘린 파일로 의심됩니다 (지난번 ${s.before.pages}쪽·${kb(s.before.size)} → 지금 ${s.now.pages}쪽·${kb(s.now.size)}). `
    : `파일 끝이 잘린 것으로 보입니다 (파일 안 목차가 가리키는 자리보다 파일이 짧음, 지금 ${s.now.pages}쪽·${kb(s.now.size)}). `) +
  'OneDrive 동기화가 끝났는지 확인하세요. 확인하기 전에는 저장하지 않습니다.';

// 목록 정렬: 이름순(기본) 또는 고친 때순(최근 것 위). 폴더는 늘 위에 이름순. 이 브라우저에 기억한다 (사용자 요청 2026-11-26)
const SORT_KEY = 'hwpro.sort';
let sortBy: 'name' | 'mtime' = (() => { try { return localStorage.getItem(SORT_KEY) === 'mtime' ? 'mtime' : 'name'; } catch { return 'name'; } })();
const byName = new Intl.Collator('ko', { numeric: true }).compare;
function sortEntries(entries: Entry[]): Entry[] {
  return [...entries].sort((a, b) => (a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1)
    : sortBy === 'mtime' && a.kind === 'file' ? (b.mtime ?? 0) - (a.mtime ?? 0) || byName(a.name, b.name)
    : byName(a.name, b.name)));
}
function showSort() {
  const btn = $<HTMLButtonElement>('btn-sort');
  btn.innerHTML = `${ICON.sort}${sortBy === 'mtime' ? '고친 때순' : '이름순'}`;
  btn.title = sortBy === 'mtime' ? '최근에 고친 문서가 위에 있습니다. 누르면 이름순' : '이름순입니다. 누르면 최근에 고친 문서가 위로';
}
$<HTMLButtonElement>('btn-sort').onclick = () => {
  sortBy = sortBy === 'name' ? 'mtime' : 'name';
  try { localStorage.setItem(SORT_KEY, sortBy); } catch { /* 저장소를 못 쓰면 이번만 */ }
  showSort();
  renderList(currentDir);
};
showSort();

async function renderList(dir: string) {
  currentDir = dir;
  const parts = dir ? dir.split('/') : [];
  ui.crumbs.replaceChildren(...[isMaster ? '문서 폴더' : '공유 폴더', ...parts].flatMap((name, i) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => renderList(parts.slice(0, i).join('/'));
    if (i === 0) return [b];
    const sep = document.createElement('span');
    sep.innerHTML = ICON.chevron;
    sep.setAttribute('aria-hidden', 'true');
    return [sep, b];
  }));
  try {
    const { root, entries } = await listDir(dir);
    ui.files.replaceChildren(...sortEntries(entries).map((e) => {
      const li = document.createElement('li');
      li.className = e.kind === 'dir' ? 'dir' : 'file';
      li.dataset.name = e.name;
      const b = document.createElement('button');
      b.className = 'open';
      b.innerHTML = e.kind === 'dir' ? ICON.folder : ICON.file;
      // 이름 (확장자는 흐리게). 글로는 이름 전체라 목록에서 이름으로 찾을 수 있다
      const t = document.createElement('span');
      t.className = 't';
      const dot = e.kind === 'file' ? e.name.lastIndexOf('.') : -1;
      t.textContent = dot > 0 ? e.name.slice(0, dot) : e.name;
      if (dot > 0) {
        const x = document.createElement('span');
        x.className = 'x';
        x.textContent = e.name.slice(dot);
        t.append(x);
      }
      b.append(t);
      b.title = e.kind === 'file' && e.mtime ? `${e.name}\n고친 때: ${fullTime(e.mtime)}${e.size ? ` · 크기 ${sizeText(e.size)}` : ''}` : e.name;

      b.dataset.path = e.path;
      if (e.path === currentPath) b.setAttribute('aria-current', 'true');
      b.onclick = () => (e.kind === 'dir' ? renderList(e.path) : openDoc(e.path));
      li.append(b);
      // 고친 때는 단추 밖에 둔다(단추 글은 문서 이름만 — 이름으로 찾는다)
      if (e.kind === 'file' && e.mtime) {
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = relativeTime(e.mtime);
        when.title = b.title;
        li.append(when);
      }
      if (e.kind === 'file') li.append(editorsView(e.path === currentPath ? openDocEditors() : e.editors ?? []));
      // 편집자는 자기가 올리거나 만든 문서(mine)만 지운다(H34)
      if (e.kind === 'file' && (isMaster || e.mine)) {
        const del = document.createElement('button');
        del.className = 'del';
        del.innerHTML = ICON.trash;
        del.title = '목록에서 지우기 (휴지통 폴더로 옮김)';
        del.setAttribute('aria-label', `${e.name} 목록에서 지우기`);
        del.onclick = () => removeDoc(e.path, e.name);
        li.append(del);
      }
      return li;
    }));
    if (entries.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      const sep = root.includes('\\') ? '\\' : '/';
      li.textContent = readOnly
        ? '이 폴더에 문서가 없습니다. 마스터에게 공유 폴더에 문서를 넣어 달라고 하세요.'
        : !isMaster
        ? '이 폴더에 문서가 없습니다. 위의 [새 문서]·[가져오기]로 넣을 수 있습니다.'
        : `이 폴더(${root}${dir ? sep + dir.split('/').join(sep) : ''})에 HWP·HWPX 문서가 없습니다. 위의 [가져오기]를 누르거나, 탐색기로 문서를 이 폴더에 복사하세요.`;
      ui.files.replaceChildren(li);
    }
    filterList();
  } catch (e) {
    ui.files.innerHTML = '';
    say(`목록을 불러오지 못했습니다. ${(e as Error).message}`, 'error');
  }
}

// 고친 때: '방금' · 'N분 전' · 'N시간 전' · '어제' · 'N일 전' · '11월 3일' · '2025. 3. 4.'
function relativeTime(ms: number, now = Date.now()): string {
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const d = new Date(ms);
  const today = new Date(now);
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (days === 0) return `${Math.floor(min / 60)}시간 전`;
  if (days === 1) return '어제';
  if (days < 7) return `${days}일 전`;
  if (d.getFullYear() === today.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}
const fullTime = (ms: number) => new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const sizeText = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);

// 최근에 연 문서 (사람마다, 이 브라우저에 8개까지). 첫 화면에 보인다
const RECENT_KEY = `hwpro.recent.${me.id}`;
interface Recent { path: string; at: number }
function recentDocs(): Recent[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((r) => typeof r?.path === 'string' && typeof r?.at === 'number') : [];
  } catch {
    return [];
  }
}
function rememberRecent(path: string) {
  const list = [{ path, at: Date.now() }, ...recentDocs().filter((r) => r.path !== path)].slice(0, 8);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // 저장소를 못 쓰면 기억하지 않는다
  }
  renderRecent();
}
function forgetRecent(path: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentDocs().filter((r) => r.path !== path)));
  } catch {
    // 저장소를 못 쓰는 환경
  }
  renderRecent();
}
// 다른 곳(다른 사람·다른 창)에서 지우거나 옮긴 문서도 최근 목록에서 뺀다. 폴더마다 목록을 한 번씩 받아 본다
async function pruneRecent() {
  const list = recentDocs();
  const dirs = [...new Set(list.map((r) => (r.path.includes('/') ? r.path.slice(0, r.path.lastIndexOf('/')) : '')))];
  const gone = new Set<string>();
  await Promise.all(dirs.map(async (dir) => {
    const names = await listDir(dir).then((l) => new Set(l.entries.filter((e) => e.kind === 'file').map((e) => e.path)), () => null);
    if (!names) return; // 목록을 못 받으면(연결 끊김 등) 그대로 둔다
    for (const r of list) if ((r.path.includes('/') ? r.path.slice(0, r.path.lastIndexOf('/')) : '') === dir && !names.has(r.path)) gone.add(r.path);
  }));
  for (const path of gone) forgetRecent(path);
}
function renderRecent() {
  const box = $('recent');
  const list = recentDocs();
  box.hidden = list.length === 0;
  $('recent-list').replaceChildren(...list.map((r) => {
    const name = r.path.split('/').pop()!;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'recent-item';
    b.title = r.path;
    b.innerHTML = ICON.file;
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = name;
    const where = document.createElement('span');
    where.className = 'where';
    const folder = r.path.includes('/') ? r.path.slice(0, r.path.lastIndexOf('/')).split('/').join(' / ') : (isMaster ? '문서 폴더' : '공유 폴더');
    where.textContent = `${folder} · ${relativeTime(r.at)} 열어 봄`;
    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.append(t, where);
    b.append(txt);
    b.onclick = () => openDoc(r.path);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'recent-x';
    x.title = '최근 목록에서 빼기 (문서는 그대로)';
    x.setAttribute('aria-label', `${name} 최근 목록에서 빼기`);
    x.innerHTML = ICON.close;
    x.onclick = () => forgetRecent(r.path);
    const row = document.createElement('div');
    row.className = 'recent-row';
    row.append(b, x);
    return row;
  }));
}

// 문서 목록의 편집 중인 사람 얼굴 (겹쳐 쌓기, 넷째부터는 +n)
function editorsView(names: string[]): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = 'editors';
  if (names.length) wrap.title = `${names.join(', ')}님이 편집 중`;
  for (const n of names.slice(0, 3)) wrap.append(avatar(n, undefined, 'sm'));
  if (names.length > 3) {
    const more = document.createElement('span');
    more.className = 'more';
    more.textContent = `+${names.length - 3}`;
    wrap.append(more);
  }
  return wrap;
}

// 지금 연 문서를 고치고 있는 다른 사람 (방 상태에서 바로)
function openDocEditors(): string[] {
  const state = doc?.live?.state;
  if (!state) return [];
  return [...new Set(state.members.filter((m) => m.client !== doc!.live!.client && m.cursor && m.role !== 'viewer').map((m) => m.name))];
}

// 목록의 얼굴만 새로 고친다: 지금 문서는 방 상태로 바로, 나머지는 서버 알림(/api/presence)으로 바로
function setListEditors(path: string, names: string[]) {
  const b = [...ui.files.querySelectorAll<HTMLButtonElement>('button.open')].find((x) => x.dataset.path === path);
  const old = b?.parentElement?.querySelector('.editors');
  if (old && (old as HTMLElement).title !== (names.length ? `${names.join(', ')}님이 편집 중` : '')) old.replaceWith(editorsView(names));
}
async function refreshListEditors() {
  if (document.hidden) return;
  try {
    const { entries } = await listDir(currentDir);
    for (const e of entries) if (e.kind === 'file' && e.path !== currentPath) setListEditors(e.path, e.editors ?? []);
  } catch {
    // 다음 번에
  }
}

// 문서 찾기: 지금 폴더 목록을 이름으로 거른다 (Ctrl+K 로 간다)
function filterList() {
  const q = ui.search.value.trim().toLowerCase();
  let shown = 0;
  for (const li of ui.files.querySelectorAll<HTMLLIElement>('li[data-name]')) {
    const hit = !q || li.dataset.name!.toLowerCase().includes(q);
    li.hidden = !hit;
    if (hit) shown += 1;
  }
  ui.files.querySelector('li.nomatch')?.remove();
  if (q && shown === 0 && ui.files.querySelector('li[data-name]')) {
    const li = document.createElement('li');
    li.className = 'nomatch';
    li.textContent = `'${ui.search.value.trim()}' 와 맞는 문서가 이 폴더에 없습니다.`;
    ui.files.append(li);
  }
}
ui.search.addEventListener('input', filterList);
ui.search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    ui.search.value = '';
    filterList();
  } else if (e.key === 'Enter') {
    // 맞는 것이 하나면 바로 연다
    const hits = [...ui.files.querySelectorAll<HTMLButtonElement>('li[data-name]:not([hidden]) button.open')];
    if (hits.length === 1) hits[0].click();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    ui.search.focus();
    ui.search.select();
  }
});

// 계정 메뉴(⋯): 화면 색(자동·밝게·어둡게)·비밀번호 변경·진단·로그아웃 (사용자 결정 2026-11-26)
function initAccountMenu() {
  const close = () => {
    ui.menu.hidden = true;
    ui.menuBtn.setAttribute('aria-expanded', 'false');
  };
  const mark = (choice: ThemeChoice) => {
    for (const b of ui.menu.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice));
  };
  mark(themeChoice());
  ui.menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = ui.menu.hidden;
    ui.menu.hidden = !open;
    ui.menuBtn.setAttribute('aria-expanded', String(open));
    if (open) mark(themeChoice());
  });
  ui.menu.addEventListener('click', (e) => {
    const choice = (e.target as HTMLElement).closest<HTMLElement>('[data-theme-choice]')?.dataset.themeChoice as ThemeChoice | undefined;
    if (choice) {
      setTheme(choice);
      mark(choice);
      return; // 색은 여러 번 바꿔 볼 수 있게 메뉴를 열어 둔다
    }
    if ((e.target as HTMLElement).closest('.mi')) close();
  });
  document.addEventListener('click', (e) => { if (!ui.menu.hidden && !ui.menu.contains(e.target as Node)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ui.menu.hidden) close(); });
}

// 편집기는 엔진(WASM) 초기화가 실패해도 '준비됨'으로 답하고, 실패 이유는 자기 상태 표시줄에만 쓴다.
// 그 글을 읽어 원인을 보여 준다 (같은 출처의 iframe이라 읽을 수 있다)
function editorEngineError(): string | null {
  const iframe = document.querySelector<HTMLIFrameElement>('#editor iframe');
  const text = iframe?.contentDocument?.getElementById('sb-message')?.textContent ?? '';
  return text.startsWith('WASM 초기화 실패') ? text : null;
}

// studio의 Canvas2D 경로는 옛한글 글자(ᄒᆞᆫ 등)를 'Source Han Serif K Old Hangul'로 그리지만, 그 글꼴은
// CanvasKit 경로에서만 등록한다. 등록되지 않으면 옛한글이 자모 조각으로 흩어지므로 편집기 문서에 직접 등록해 둔다
async function installOldHangulFont() {
  const frame = document.querySelector<HTMLIFrameElement>('#editor iframe')?.contentWindow as (Window & typeof globalThis) | null;
  if (!frame) return;
  const face = new frame.FontFace('Source Han Serif K Old Hangul', "url('/studio/fonts/SourceHanSerifK-OldHangul-subset.woff2') format('woff2')");
  frame.document.fonts.add(face);
  await face.load().catch(() => {});
}

// 문서를 열다 실패하면 편집기가 상태 표시줄을 '파일 로드 실패'로 덮어쓰므로, 시작할 때 읽은 원인을 기억해 둔다
let engineInitError: string | null = null;

// 업데이트 뒤 브라우저가 옛 편집기 파일을 내주면 엔진을 못 불러온다(사용자 보고, Ctrl+Shift+R로 풀림).
// 그럴 때 서비스 워커 등록과 캐시를 지우고 한 번만 자동으로 새로 고친다. 같은 탭에서 되풀이하지 않도록 표시를 남긴다
const RESET_KEY = 'hwpro-editor-cache-reset';
async function resetEditorCacheOnce(): Promise<boolean> {
  try {
    if (sessionStorage.getItem(RESET_KEY)) return false;
    sessionStorage.setItem(RESET_KEY, '1');
  } catch {
    return false;
  }
  for (const r of (await navigator.serviceWorker?.getRegistrations().catch(() => [])) ?? []) await r.unregister();
  for (const k of (await caches?.keys().catch(() => [])) ?? []) await caches.delete(k);
  location.reload();
  return true;
}

const engineErrorHelp = (cause: string) =>
  `편집기 엔진을 불러오지 못했습니다 (${cause}). 브라우저에서 Ctrl+Shift+R로 새로 고침해 보고, 그래도 같으면 이 문장을 캡처해 알려 주세요.`;

// 편집기 안의 [열기]·끌어 놓기·새 문서로 다른 문서가 열렸다. 그 내용을 먼저 연 파일에 저장하면 안 된다
class DocumentReplaced extends Error {}

function detach() {
  saver = null;
  closeRoom();
  rememberDoc();
  currentPath = '';
  ui.status.hidden = true;
  ui.confirm.hidden = ui.reload.hidden = ui.overwrite.hidden = true;
  ui.docName.textContent = '(자동 저장 안 됨)';
  ui.docWhere.textContent = '편집기 안에서 연 문서';
  ui.closeDoc.hidden = false;
  say('편집기 안에서 다른 문서를 열었습니다. 이 문서는 자동 저장되지 않습니다. 저장하며 작업하려면 왼쪽 목록에서 열거나 [내 PC의 문서 가져오기]를 쓰세요.', 'warn');
  renderList(currentDir);
}

// 문서를 목록에서 지운다. 서버가 휴지통 폴더로 옮기므로 되살릴 수 있다. 열려 있는 문서면 먼저 저장하고 닫는다
async function removeDoc(path: string, name: string) {
  if (!confirm(`'${name}'을(를) 목록에서 지울까요?\n파일은 지우지 않고 작업 폴더의 휴지통(trash) 폴더로 옮깁니다. 필요하면 그 폴더에서 되살릴 수 있습니다.`)) return;
  if (path === currentPath && !(await closeDoc('저장하지 못한 변경이 있습니다. 그래도 지울까요?'))) return;
  try {
    const to = await trashDoc(path);
    forgetRecent(path); // 휴지통으로 옮긴 문서는 최근 목록에서도 뺀다 (사용자 요청 2026-11-26)
    say(to ? `'${name}'을(를) 휴지통 폴더로 옮겼습니다. (${to})` : `'${name}'을(를) 목록에서 지웠습니다. 되살리려면 마스터에게 부탁하세요.`, 'ok');
  } catch (e) {
    say(`지우지 못했습니다. ${(e as Error).message}`, 'error');
  }
  await renderList(currentDir);
}

// ── 열린 문서와 그 방 (P4b 동시 편집: 편집자는 모두 함께 고치고, 다른 사람이 고치는 문단만 막힌다. 저장은 대표 한 사람의 화면) ──
interface OpenDoc {
  path: string;
  name: string;
  format: 'hwp' | 'hwpx' | 'hml';  // 저장 형식 (실시간 사본도 이 형식으로 주고받는다)
  convertsHml: boolean;
  etag: string;                    // 디스크 파일의 마지막 etag (대표가 되면 이것으로 이어서 저장)
  suspect: Suspect | null;
  tracked: boolean;                // 한/글 변경 추적이 켜진 HWP: 저장하면 한/글이 못 열어 보기만 한다 (사용자 결정 2026-12-03)
  live: LiveSession | null;        // 방에 못 들어가면 null → 종전처럼 혼자 쓰기
  mode: 'none' | 'edit' | 'watch';
  epoch: number;                   // 편집기 문서 세대 (편집기 안에서 다른 문서를 열면 바뀐다)
  rev: number;                     // 보는 사람: 화면에 반영한 서버 번호 (편집자는 co.rev)
  wantRev: number;                 // 받아야 할 최신 번호
  loading: boolean;
  co: CoEdit | null;               // 함께 고치기 (편집자)
  notice: { text: string; until: number } | null; // 되돌림 같은 알림. 곧 오는 상태 알림이 덮지 않게 잠시 붙잡아 둔다
  chain: Promise<void>;
  // HML 원본은 엔진이 HML 전용 줄 배치를 써서 같은 편집 기록도 결과가 달라, 함께 고치지 않는다(대표만 고치고 문서 전체를 올린다)
  opsOk: boolean;
  checkedEtag: string | null;      // 지문을 이미 비교한 저장
  cursorSent: string;              // 마지막으로 알린 커서
  touched: boolean;                // 편집기를 누르거나 쳤다(그 전에는 커서를 알리지 않는다. 열기만 해도 첫 문단을 잠그지 않게)
  checkpointWanted: boolean;       // 대표에게 사본을 올려 달라는 요청이 왔다
  seenSeq: number;                 // HML 대표: 문서 전체 올리기용 변경 번호
  pushedSeq: number;
  changedAt: number;
  pushing: Promise<void> | null;
}
let doc: OpenDoc | null = null;

const TRACKED_NOTICE = '변경 추적이 켜진 문서라 보기만 됩니다. hwpRo 화면에는 지운 글도 함께 보입니다. 한/글에서 변경 추적을 끄고(변경 내용 적용) 저장한 뒤 다시 가져오세요.';
// 변경 추적만 켜 두고 기록은 없는 문서: 막지 않고 알리기만 한다 (사용자 결정 2026-12-11)
const TRACKING_ON_NOTICE = '한/글에서 변경 추적을 켜 둔 문서입니다. hwpRo에서 고친 내용은 변경 기록으로 남지 않고 바로 반영됩니다.';
const HML_NOTICE = '이 문서는 한컴 XML(HML) 형식입니다. 고치면 HWP 형식으로 저장합니다. 저장 전 원본은 백업 폴더에 남습니다.';
const exportAs = (editor: RhwpEditor, format: OpenDoc['format']) =>
  format === 'hwpx' ? editor.exportHwpx() : format === 'hml' ? editor.exportHml() : editor.exportHwp();

// 방에서 나간다. 커서(문단 잠금)를 바로 거둬서 다른 사람이 그 문단을 30초 기다리지 않게 한다
function closeRoom() {
  const d = doc;
  doc = null;
  setEditGuard(null);
  if (!d) return;
  d.co?.close();
  studioNow?.setPeers?.([]);
  if (!d.live) return;
  if (d.mode === 'edit') d.live.cursor(d.co?.rev ?? d.rev, null).catch(() => {});
  d.live.close();
}

// 지금 문서를 떠난다(다른 문서 열기·지우기·로그아웃). 함께 고친 내용을 서버에 보내고, 대표면 저장한다. 못 하면 물어본다
async function leaveDoc(question: string): Promise<boolean> {
  const sent = doc?.co ? await doc.co.flush().catch(() => false) : true;
  const saved = saver ? await saver.flush().catch((e) => e instanceof DocumentReplaced) : true;
  if ((!sent || !saved) && !confirm(question)) return false;
  saver = null;
  closeRoom();
  clearDocHeader();
  return true;
}

// 문서를 닫는다(문서 이름 옆 ✕, 지우기). 고친 내용을 먼저 저장하고(못 하면 물어본다), 커서를 거두고 방에서 나가며,
// 처음 화면으로 돌아간다. 새로 고쳐도 다시 열지 않는다 (사용자 요청 2026-11-10)
async function closeDoc(question: string): Promise<boolean> {
  if (!(await leaveDoc(question))) return false;
  currentPath = '';
  rememberDoc();
  ui.docName.textContent = '';
  ui.message.textContent = '';
  band(null);
  markCurrent('');
  ui.placeholderText.textContent = '왼쪽 목록에서 문서를 고르거나, 새 문서·가져오기로 시작하세요.';
  ui.placeholder.hidden = false;
  pruneRecent();
  return true;
}

function clearDocHeader() {
  ui.closeDoc.hidden = true;
  ui.docType.hidden = true;
  ui.docWhere.textContent = '';
  ui.status.hidden = true;
  ui.presence.hidden = true;
  ui.confirm.hidden = ui.reload.hidden = ui.overwrite.hidden = true;
}

function markCurrent(path: string) {
  for (const b of ui.files.querySelectorAll<HTMLButtonElement>('button.open')) {
    if (b.dataset.path === path) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
}

// 문서를 여는 동안 머리말의 줄 수를 그대로 둔다. '여는 중…'은 저장 상태 자리에 보이고, 앞 문서의 접속자·안내는
// 자리만 남기고 가린다. 다 열면 한 번에 바꾼다 (사용자 요청 2026-11-04: 문서를 누르면 아래 목록이 출렁였다)
const header = document.querySelector<HTMLElement>('#side header')!;
// 문서를 열지 않았을 때 편집기(보이지 않는 빈 문서)가 시작을 마치며 스스로 초점을 가져가, 문서 찾기에 치던 글자·Enter 를 삼켰다
// (E2E 로 찾음 2026-11-26). inert 는 iframe 안 문서가 스스로 잡는 초점을 막지 못했다(2026-12-01 확인). 그래서 편집기 안에서
// 초점이 잡히는 그 자리(같은 이벤트)에서 앞 자리로 돌려준다. 바깥에서 나중에 돌려주면 그 틈에 친 키를 놓쳤다
let lastFocus: HTMLElement | null = null;
document.addEventListener('focusin', (e) => { if (!(e.target instanceof HTMLIFrameElement)) lastFocus = e.target as HTMLElement; });
function guardEditorFocus(win: Window) {
  const giveBack = () => {
    if (doc || header.classList.contains('opening')) return;
    (win.document.activeElement as HTMLElement | null)?.blur();
    if (lastFocus?.isConnected) lastFocus.focus();
    else window.focus();
  };
  win.addEventListener('focusin', giveBack, true);
  if (document.activeElement instanceof HTMLIFrameElement) giveBack(); // 이미 가져갔으면
}
let openSeq = 0;

// 문서 열기는 한 번에 하나씩 차례로. 여는 중에 다른 문서를 누르면 앞 것이 다 열린 뒤 마지막으로 누른 것만 연다.
// 겹쳐 열면 앞 문서의 함께 고치기 연결이 남아 앞 문서의 편집 기록을 새로 연 문서에 적용했고(이름은 새 문서, 내용엔 앞 문서의 글),
// 그대로 저장되면 앞 문서 내용이 새 문서 파일에 들어갈 수 있었다 (설명서 그림을 찍다 찾음 2026-12-02)
let openQueue: Promise<void> = Promise.resolve();
let openWanted = '';
function openDoc(path: string): Promise<void> {
  openWanted = path;
  const run = openQueue.then(() => (openWanted === path ? openDocNow(path) : undefined));
  openQueue = run.catch(() => {});
  return run;
}

async function openDocNow(path: string) {
  const presenceShown = !ui.presence.hidden;
  if (!(await leaveDoc('저장하지 못한 변경이 있습니다. 그래도 다른 문서를 열까요?'))) return;
  const seq = ++openSeq;
  markCurrent(path); // 누른 문서는 다 열리기 전부터 음영으로 보인다 (사용자 보고 2026-11-04)
  band(null);
  header.classList.add('opening');
  ui.presence.hidden = !presenceShown;
  ui.docName.textContent = path.split('/').pop()!;
  ui.status.hidden = false;
  ui.status.dataset.state = 'opening';
  ui.status.textContent = '여는 중…';
  try {
    const editor = await editorReady;
    const file = await readDoc(path);
    const name = path.split('/').pop()!;
    await editor.loadFile(file.bytes, name, { skipUnsavedGuard: true });
    const opened = await editor.getDocumentState();
    // 확장자가 아니라 엔진이 내용으로 판별한 원래 형식으로 저장한다. 이름만 .hwp인 HML 문서는 HML로 (사용자 보고 2026-10-28)
    // 단, HML로 다시 저장하면 빠지는 내용(머리말·그림 등)이 있으면 HWP로 바꿔 저장한다 (사용자 결정 2026-10-28, 선택 A)
    const format = opened.format === 'hml' && !(await editor.getHmlSaveState()).hmlSavable ? 'hwp' : opened.format;
    const d: OpenDoc = {
      path, name, format, convertsHml: opened.format === 'hml' && format === 'hwp', etag: file.etag, suspect: file.suspect, tracked: file.tracked,
      live: null, mode: 'none', epoch: opened.documentEpoch, rev: 0, wantRev: 0, loading: false, co: null,
      notice: null, chain: Promise.resolve(),
      opsOk: opened.format !== 'hml' && !!(await studio())?.rebase, checkedEtag: null, cursorSent: '', touched: false, checkpointWanted: false,
      seenSeq: opened.changeSeq, pushedSeq: opened.changeSeq, changedAt: 0, pushing: null,
    };
    doc = d;
    currentPath = path;
    ui.docName.textContent = name;
    showDocCard(d);
    if (d.tracked) band(TRACKED_NOTICE, 'warn');
    else if (file.trackingOn) band(TRACKING_ON_NOTICE);
    ui.closeDoc.hidden = false;
    ui.placeholder.hidden = true;
    const live = new LiveSession(path, {
      state: (state) => { if (state.etag) d.etag = state.etag; d.co?.expect(state.rev); syncRoom(d); checkDrift(d); },
      ops: (entry) => receiveOps(d, entry),
      reload: (rev) => { d.wantRev = Math.max(d.wantRev, rev); reloadLive(d); },
      checkpoint: () => { d.checkpointWanted = true; },
      error: (message) => { say(message, 'error'); },
    });
    try {
      await live.start();
      d.live = live;
    } catch (e) {
      live.close();
      say(`함께 보기 연결을 열지 못했습니다. 혼자 쓰기로 엽니다. (${(e as Error).message})`, 'warn');
    }
    if (doc !== d) {
      live.close();
      return;
    }
    await syncRoom(d);
    if (seq === openSeq) header.classList.remove('opening');
    await renderList(currentDir);
    rememberDoc();
    rememberRecent(path);
  } catch (e) {
    if (seq !== openSeq) return;
    header.classList.remove('opening');
    if (doc?.path !== path) {
      clearDocHeader();
      ui.docName.textContent = '';
      markCurrent(currentPath);
    }
    const engineError = engineInitError ?? editorEngineError();
    say(engineError ? engineErrorHelp(engineError) : `문서를 열지 못했습니다. ${(e as Error).message}`, 'error');
    if (!engineError && /없|NOT_FOUND|404/.test((e as Error).message)) forgetRecent(path); // 지워지거나 옮겨진 문서는 최근 목록에서 뺀다
  }
}

function notify(d: OpenDoc, text: string) {
  d.notice = { text, until: Date.now() + 8000 };
  say(text, 'warn');
}

// 방 상태가 바뀔 때마다: 편집/보기 모드를 맞추고, 저장 대표를 맞추고, 접속자·이름표를 그린다. 순서대로 하나씩
function syncRoom(d: OpenDoc): Promise<void> {
  d.chain = d.chain.then(() => applyRoom(d)).catch((e) => { say((e as Error).message, 'error'); });
  return d.chain;
}

// 다른 편집자(나 말고, 열람자 빼고) 수
const otherEditors = (d: OpenDoc, state: RoomState | null) =>
  state?.members.filter((m) => m.client !== d.live?.client && m.role !== 'viewer').length ?? 0;

async function applyRoom(d: OpenDoc) {
  if (doc !== d) return;
  const state = d.live?.state ?? null;
  if (state) d.wantRev = Math.max(d.wantRev, state.rev);
  // 편집자는 모두 함께 고친다. 열람자와 변경 추적 문서는 보기만. HML 원본은 대표만 고친다
  const editing = !readOnly && !d.tracked && (!d.live || d.opsOk || d.live.isSaver);
  if (editing && d.mode !== 'edit') await startEditing(d);
  else if (!editing && d.mode !== 'watch') await startWatching(d);
  else if (d.mode === 'watch') await catchUp(d); // 다시 연결되면 첫 상태의 번호로 놓친 변경을 따라잡는다
  if (doc !== d) return;
  syncSaver(d);
  renderRoom(d, state);
  // 다른 편집자가 있는 동안 문서 전체를 되돌리는 되돌리기는 막는다 (사용자 결정 2026-11-11)
  if (d.mode === 'edit') studioNow?.setBlockSnapshotUndo?.(otherEditors(d, state) > 0);
  drawPeers(d);
}

async function startEditing(d: OpenDoc) {
  const editor = await editorReady;
  editorReadyNow = editor;
  if (d.live && d.opsOk) {
    // 방에 사본이 있으면 그것부터 받는다(디스크 파일보다 새것일 수 있다). 없으면 내가 연 문서를 사본(번호 0)으로 올린다
    if (d.live.state?.hasLive) await catchUp(d);
    else {
      const bytes = studioNow?.snapshotForShare?.(d.format);
      try {
        if (bytes) d.rev = await d.live.checkpoint(d.live.state?.rev ?? 0, bytes);
      } catch {
        await catchUp(d); // 그 사이 다른 사람이 먼저 올렸다
      }
    }
  }
  if (doc !== d) return;
  await setWatching(editor, false);
  const api = await studio();
  const opened = await changeState();
  d.epoch = opened.documentEpoch;
  d.seenSeq = d.pushedSeq = opened.changeSeq;
  if (d.live && d.opsOk && api) {
    api.setOpRecording?.(true); // 이제부터 고친 내용을 기록한다
    d.co = new CoEdit(coStudio(api), {
      pushOps: (base, ops, effects) => d.live!.pushOps(base, ops, effects),
      opsSince: (since) => d.live!.opsSince(since),
    }, d.live.client, d.rev, {
      notice: (text) => notify(d, text),
      reload: (reason) => { console.warn('[hwpRo] 문서 전체를 다시 받습니다:', reason); reloadLive(d); },
      unsafe: () => { pushWhole(d); },
    });
    setEditGuard((e: Event) => lockedBy(d, e));
    const win = editor.element.contentWindow;
    const touch = () => { d.touched = true; };
    win?.addEventListener('pointerdown', touch, { capture: true });
    win?.addEventListener('keydown', touch, { capture: true });
  }
  d.mode = 'edit';
  showRoomStatus(d);
}

async function startWatching(d: OpenDoc) {
  const editor = await editorReady;
  saver = null; // 보기만 하면 저장하지 않는다 (서버도 막는다)
  d.co?.close();
  d.co = null;
  setEditGuard(null);
  d.mode = 'watch';
  (await studio())?.setOpRecording?.(false);
  await setWatching(editor, true);
  ui.confirm.hidden = ui.reload.hidden = ui.overwrite.hidden = true;
  ui.status.hidden = false;
  ui.status.dataset.state = readOnly || d.tracked ? 'readonly' : 'watching';
  ui.status.textContent = readOnly || d.tracked ? '읽기 전용' : '보기 전용';
  ui.status.title = d.tracked ? TRACKED_NOTICE : '';
  await catchUp(d);
}

// 저장 대표: 대표면 자동 저장을 켜고, 대표가 다른 사람으로 바뀌면 끈다. 방이 없으면 혼자 저장한다
function syncSaver(d: OpenDoc) {
  const mine = d.mode === 'edit' && (!d.live || d.live.isSaver);
  if (mine && !saver) startSaver(d);
  else if (!mine && saver) saver = null;
  showRoomStatus(d);
}

// 대표가 아닌 편집자의 상태 표시: 누구 화면이 저장하는지
function showRoomStatus(d: OpenDoc) {
  if (d.mode !== 'edit' || saver) return;
  ui.confirm.hidden = ui.reload.hidden = ui.overwrite.hidden = true;
  ui.status.hidden = false;
  ui.status.dataset.state = 'shared';
  const by = d.live?.state?.saver?.name;
  ui.status.textContent = '함께 편집 중';
  ui.status.title = by ? `저장은 ${by}님 화면이 합니다` : '';
}

function startSaver(d: OpenDoc) {
  const editor = editorReadyNow!;
  // 편집기가 지금도 이 파일로 연 문서를 들고 있는지 확인한다 (문서 세대 documentEpoch로 구분)
  let replaced = false;
  const current = async () => {
    const state = await changeState();
    if (state.documentEpoch !== d.epoch) {
      if (!replaced && saver === mine) detach();
      replaced = true;
      throw new DocumentReplaced();
    }
    return state;
  };
  let built = false; // 만드는 중(생성자 안)에 부르는 상태 알림은 아래에서 직접 보인다
  let exportRev: number | undefined; // 내보낸 저장 바이트가 담은 서버 번호
  const mine: AutoSaver = new AutoSaver({
    // 남의 편집은 편집기 변경 번호를 올리지 않으므로(엔진에 바로 적용) 남의 편집 횟수를 더한다. 둘 다 늘기만 해서 합이 바뀌면 고친 것이다
    readSeq: async () => (await current()).changeSeq + (d.co?.foreign ?? 0),
    exportBytes: async () => {
      await current();
      // 확정 상태(내 대기 편집이 없음)로 저장한다. 그래야 저장이 어느 번호인지 알고 다른 사람이 지문을 비교할 수 있다.
      // 내 대기 편집을 먼저 보내고(받아들여질 때까지), 그 사이 또 쳤으면 이번에는 건너뛴다
      if (d.co && !(await d.co.flush())) throw new Error('함께 고친 내용을 서버에 보내지 못해 곧 다시 저장합니다.');
      if (d.co && !d.co.idle) throw new Error('함께 고친 내용을 맞추는 중이라 곧 다시 저장합니다.');
      exportRev = d.co ? d.co.rev : undefined;
      // 편집기에 넣은 저장용 내보내기는 빠지는 내용(손실 보고)도 함께 준다. 없으면 종전처럼 바이트만
      const api = studioNow;
      const out = api?.exportForSave ? api.exportForSave(d.format) : { bytes: await exportAs(editor, d.format), losses: [] };
      return { bytes: out.bytes, loss: lossMessage(out.losses) };
    },
    put: async (bytes, etag, opts) => writeDoc(d.path, bytes, etag, opts, d.live?.client, studioNow?.lastExportCaret?.(), d.live ? exportRev ?? -1 : undefined),
    markSaved: async () => { await editor.notifySaved(d.name); },
    onState: (state, message) => { if (!replaced && built && saver === mine) showState(state, message); },
    now: () => Date.now(),
  }, d.etag, d.seenSeq + (d.co?.foreign ?? 0), {
    delayMs: 2000,
    retryMs: 5000,
    blocked: d.suspect ? suspectMessage(d.suspect) : undefined,
  });
  built = true;
  saver = mine;
  ui.status.title = '';
  // 만드는 중에 정한 '확인 필요'는 saver를 걸기 전이라 화면에 못 갔으므로 여기서 보인다
  if (d.suspect) showState('confirm', suspectMessage(d.suspect));
  else showState('saved', d.convertsHml ? HML_NOTICE : '');
  d.suspect = null;
}

// 자동 저장 확인 (변경됨 표시·멈추면 저장)
function saverTick() {
  saver?.tick().catch(() => {});
}

// 편집기에 넣은 hwpRo 기능들 (window.rhwpStudio). 같은 출처 iframe이라 바로 부른다(동기 호출이라 그 사이 입력이 끼지 않는다)
interface StudioApi {
  changeState?(): { documentEpoch: number; changeSeq: number } | null;
  setOpRecording?(on: boolean): void;
  takeOps?(): { ops: (Op & { d?: number })[]; unsafe: boolean };
  applyOps?(ops: Op[]): boolean;
  snapshotForShare?(format: OpenDoc['format']): Uint8Array;
  lastExportCaret?(): [number, number, number] | null;
  exportForCheck?(format: OpenDoc['format'], caret: [number, number, number]): Uint8Array;
  exportForSave?(format: OpenDoc['format']): { bytes: Uint8Array; losses: ContentLoss[] };
  // P4b
  caret?(): Cursor | null;
  position?(): CoPos | null;
  moveCaret?(pos: CoPos): void;
  setPeers?(peers: { name: string; color: string; sec: number; para: number; cell?: { ctrl: number; cell: number } }[]): void;
  clearHistory?(): void;
  setBlockSnapshotUndo?(on: boolean): void;
  saveSnapshot?(): number;
  discardSnapshot?(id: number): void;
  rebase?(snap: number | null, confirmed: Op[][], pending: Op[][]): { snap: number | null; ok: boolean; pendingOk: boolean };
  // 화면 현대화: 그 자리(본문 문단·표 칸)가 몇째 쪽인지(0부터), 그 자리로 스크롤
  pageOf?(sec: number, para: number, cell?: { ctrl: number; cell: number }): number | null;
  reveal?(sec: number, para: number, cell?: { ctrl: number; cell: number }): void;
  setTheme?(mode: 'system' | 'light' | 'dark'): 'light' | 'dark';
}
async function studio(): Promise<StudioApi | undefined> {
  return ((await editorReady).element.contentWindow as (Window & { rhwpStudio?: StudioApi }) | null)?.rhwpStudio;
}

// 함께 고치기 모듈이 쓰는 편집기 기능 (편집기 창의 배열·객체를 그대로 넘긴다)
function coStudio(api: StudioApi): CoStudio {
  return {
    takeOps: () => api.takeOps!(),
    rebase: (snap, confirmed, pending) => api.rebase!(snap, confirmed, pending),
    saveSnapshot: () => api.saveSnapshot!(),
    discardSnapshot: (id) => api.discardSnapshot!(id),
    position: () => api.position?.() ?? null,
    moveCaret: (pos) => api.moveCaret?.(pos),
    clearHistory: () => api.clearHistory?.(),
  };
}

// 문서 세대와 변경 번호. 편집기의 getDocumentState는 부를 때마다 문서 전체를 내보내 지문을 계산하므로,
// 자주 하는 확인(0.25초·1초마다)에는 편집기에 넣은 가벼운 기능을 쓴다
async function changeState(): Promise<{ documentEpoch: number; changeSeq: number }> {
  return studioNow?.changeState?.() ?? (await (await editorReady).getDocumentState());
}

// 편집기에 넣은 hwpRo 기능(rhwpStudio.replaceDocumentInPlace)으로 문서를 화면을 비우지 않고 갈아 끼운다.
// 화면을 통째로 다시 열면 깜빡였다(사용자 보고 2026-11-03). 그 기능이 없거나 실패하면 false → 종전처럼 다시 연다
async function replaceInPlace(editor: RhwpEditor, bytes: Uint8Array, name: string): Promise<boolean> {
  type Studio = Window & typeof globalThis & { rhwpStudio?: { replaceDocumentInPlace?: (data: Uint8Array, fileName: string) => Promise<unknown> } };
  const win = editor.element.contentWindow as Studio | null;
  const replace = win?.rhwpStudio?.replaceDocumentInPlace;
  if (!win || !replace) return false;
  try {
    await replace(new win.Uint8Array(bytes), name); // 편집기 창의 배열로 넘긴다 (창마다 Uint8Array가 다르다)
    return true;
  } catch (e) {
    console.warn('[hwpRo] 제자리 갈아 끼우기 실패, 다시 엽니다:', e);
    return false;
  }
}

// 사본(문서 전체)을 받아 화면을 바꾼다. 보던 자리는 지킨다
async function loadLatest(d: OpenDoc, latest: { rev: number; bytes: Uint8Array }) {
  const editor = await editorReady;
  if (!(await replaceInPlace(editor, latest.bytes, d.name))) {
    const restore = scrollPosition(editor);
    await editor.loadFile(latest.bytes, d.name, { skipUnsavedGuard: true });
    restore();
    setTimeout(restore, 50);
    // 다시 불러올 때마다 뜨는 편집기 안내(HML 등)는 처음 열 때 한 번이면 충분하다
    editor.element.contentDocument?.getElementById('rhwp-toast-container')?.replaceChildren();
  }
  d.epoch = (await changeState()).documentEpoch;
}

// 사본·기록을 받아 화면을 따라잡는다(보는 사람, 편집을 시작하기 전). 받는 동안 더 새 번호가 오면 이어서 받는다
async function catchUp(d: OpenDoc) {
  if (d.loading || !d.live || d.co) return;
  d.loading = true;
  try {
    while (doc === d && !d.co && d.wantRev > d.rev) {
      // 1) 편집 기록만으로 따라잡는다 (P4a)
      const ops = d.opsOk && d.rev > 0 ? await d.live.opsSince(d.rev) : null;
      if (ops?.length) {
        if (applyOpsList(d, ops)) continue;
        await d.live.requestResync().catch(() => {}); // 적용 실패 → 대표가 사본을 다시 올리면 reload 알림이 온다
        break;
      }
      if (ops) break; // 서버에도 더 받을 것이 없다
      // 2) 문서 전체 + 그 뒤 기록
      const latest = await d.live.latest();
      if (!latest || doc !== d) break;
      await loadLatest(d, latest);
      setRev(d, Math.max(d.rev, latest.rev));
      recentOps.push(`${latest.rev}:[문서 전체]`);
      if (d.wantRev <= d.rev) break;
      if (!d.opsOk) continue;
      const after = await d.live.opsSince(latest.rev);
      if (after?.length && !applyOpsList(d, after)) {
        await d.live.requestResync().catch(() => {});
        break;
      }
    }
  } finally {
    d.loading = false;
  }
  checkDrift(d);
}

// 사본부터 다시 받는다(누가 문서를 통째로 바꿈·어긋남·기록으로 맞출 수 없음). 편집자는 서버가 아직 받지 않은 내 편집을 잃는다
async function reloadLive(d: OpenDoc) {
  if (!d.co) {
    d.rev = Math.min(d.rev, d.wantRev - 1);
    await catchUp(d);
    return;
  }
  if (d.loading || !d.live) return;
  d.loading = true;
  const api = studioNow;
  try {
    const latest = await d.live.latest();
    if (!latest || doc !== d) return;
    api?.setOpRecording?.(false); // 받은 문서·기록을 내 편집으로 기록하지 않는다
    try {
      await loadLatest(d, latest);
      let rev = latest.rev;
      const after = d.opsOk ? await d.live.opsSince(rev) : [];
      for (const e of after ?? []) {
        if (!api?.applyOps?.(e.ops)) throw new Error('받은 편집을 적용하지 못했습니다.');
        rev = e.rev;
      }
      if (doc !== d) return;
      if (d.co.reset(rev)) notify(d, '문서를 다시 받느라 방금 한 편집 일부가 반영되지 않았습니다. 확인해 주세요.');
      d.wantRev = Math.max(d.wantRev, rev);
    } finally {
      api?.setOpRecording?.(true);
    }
  } catch (e) {
    say(`문서를 다시 받지 못했습니다. ${(e as Error).message}`, 'error');
  } finally {
    d.loading = false;
  }
  drawPeers(d);
}

// 기록으로 다시 할 수 없는 내 편집(혼자 고칠 때 큰 편집 되돌리기 등): 문서 전체를 올린다
async function pushWhole(d: OpenDoc) {
  if (!d.co || !d.live) return;
  const bytes = studioNow?.snapshotForShare?.(d.format);
  if (!bytes) { reloadLive(d); return; } // 올리지 못하면 다시 받아 맞춘다(올리는 중 표시가 남지 않게)
  try {
    const rev = await d.live.replace(d.co.rev, bytes);
    d.co.wholeDone(rev);
  } catch {
    notify(d, '다른 사람 편집과 겹쳐 방금 한 편집을 반영하지 못했습니다. 문서를 다시 받습니다.');
    reloadLive(d);
  }
}

function setRev(d: OpenDoc, rev: number) {
  d.rev = rev;
  document.body.dataset.liveRev = String(rev); // 화면에 반영한 사본 번호 (E2E·진단용)
}

// 받은 편집 기록들을 번호 순서대로 적용한다. 번호가 빠지거나 적용에 실패하면 false
// 어긋남 진단: 최근에 적용한 편집 기록의 종류(엔진 호출 이름). 어긋나면 이것을 남겨 원인을 찾는다
const recentOps: string[] = [];
function noteOps(rev: number, ops: Op[]) {
  const names = [...new Set(ops.map((o) => o.m ?? '?'))].join('+');
  recentOps.push(`${rev}:${names}`);
  if (recentOps.length > 20) recentOps.shift();
}

function applyOpsList(d: OpenDoc, list: { rev: number; ops: Op[] }[]): boolean {
  const api = studioNow;
  for (const item of list) {
    if (item.rev <= d.rev) continue;
    noteOps(item.rev, item.ops);
    if (item.rev !== d.rev + 1 || !api?.applyOps?.(item.ops)) return false;
    setRev(d, item.rev);
  }
  return true;
}

// 편집 묶음이 하나 왔다. 편집자는 함께 고치기 모듈로, 보는 사람은 바로 다음 번호면 적용하고 아니면 따라잡기로
function receiveOps(d: OpenDoc, entry: CoEntry) {
  d.wantRev = Math.max(d.wantRev, entry.rev);
  if (d.co) {
    noteOps(entry.rev, entry.ops);
    d.co.receive(entry);
    document.body.dataset.liveRev = String(d.co.rev);
    drawPeers(d);
    return;
  }
  if (d.mode === 'edit') return;
  if (!d.loading && d.opsOk && entry.rev === d.rev + 1 && (noteOps(entry.rev, entry.ops), studioNow?.applyOps?.(entry.ops))) setRev(d, entry.rev);
  else catchUp(d);
}

// 어긋남 검사: 대표가 저장한 번호와 내 번호가 같으면, 내 문서를 같은 형식으로 내보내 지문(sha256)을 비교한다.
// 다르면 대표에게 사본을 다시 올려 달라고 한다(올라오면 reload 알림). 저장할 때마다 한 번. 대표 자신은 하지 않는다
async function checkDrift(d: OpenDoc) {
  const state = d.live?.state;
  if (doc !== d || !d.opsOk || d.loading || !state?.etag) return;
  if (d.mode === 'edit' ? !d.co || d.live!.isSaver || !d.co.idle : d.mode !== 'watch') return;
  const rev = d.co ? d.co.rev : d.rev;
  if (state.etag === d.checkedEtag || state.etagRev !== rev) return;
  d.checkedEtag = state.etag;
  // 대표의 저장에 찍힌 캐럿으로 내보낸다 (편집기는 내보낼 때 캐럿을 문서에 찍는다)
  const bytes = state.etagCaret && studioNow?.exportForCheck
    ? studioNow.exportForCheck(d.format, state.etagCaret)
    : null;
  if (!bytes) return;
  // 회원 주소(http://사무실IP)에는 crypto.subtle이 없어 검사가 오류로 멈췄다 (사용자 보고 2026-11-04) → sha256Hex가 JS로 계산
  const mine = `"${await sha256Hex(bytes)}"`;
  const now = d.co ? d.co.rev : d.rev;
  if (doc === d && now === state.etagRev && mine === state.etag) document.body.dataset.driftChecked = String(now); // E2E·진단용
  if (doc === d && now === state.etagRev && mine !== state.etag) {
    console.warn('[hwpRo] 내 문서가 대표의 저장과 달라 사본을 다시 받습니다. 최근 편집 기록:', recentOps.join(', '));
    driftCount += 1;
    document.body.dataset.driftCount = String(driftCount); // E2E·진단용
    document.body.dataset.driftOps = recentOps.join(', '); // 진단용: 어긋나기 전에 적용한 편집 종류 (사용자 보고 2026-11-04)
    await d.live?.requestResync().catch(() => {});
  }
}
let driftCount = 0;
let studioNow: StudioApi | undefined;
let editorReadyNow: RhwpEditor | undefined;

// 0.25초마다: 함께 고친 내용을 보내고, 확정 상태면 커서를 알리고(대표는 부탁받은 사본을 올리고) 어긋남을 본다.
// HML 대표는 고친 뒤 0.5초 멈추면 문서 전체를 올린다
async function pushTick() {
  const d = doc;
  if (!d?.live || d.mode !== 'edit') return;
  if (d.co) {
    await d.co.tick();
    if (doc !== d) return;
    document.body.dataset.liveRev = String(d.co.rev); // 화면에 반영한 서버 번호 (E2E·진단용, 놓친 기록을 따라잡은 것 포함)
    if (!d.co.idle) return;
    const c = d.touched ? studioNow?.caret?.() ?? null : null;
    const key = c ? `${c.sec}:${c.lo}:${c.hi}:${c.cell ? `${c.cell.ctrl}.${c.cell.cell}` : c.text ? 't' : ''}` : '-';
    if (key !== d.cursorSent) {
      d.cursorSent = key;
      d.live.cursor(d.co.rev, c).catch(() => { d.cursorSent = ''; });
    }
    if (d.checkpointWanted && d.live.isSaver) {
      d.checkpointWanted = false;
      const bytes = studioNow?.exportForCheck?.(d.format, studioNow.lastExportCaret?.() ?? [0, 0, 0]);
      if (bytes) d.live.checkpoint(d.co.rev, bytes).catch(() => { d.checkpointWanted = true; });
    }
    checkDrift(d);
    return;
  }
  if (d.opsOk || d.pushing) return;
  const state = await changeState();
  if (state.documentEpoch !== d.epoch || doc !== d) return;
  if (state.changeSeq !== d.seenSeq) {
    d.seenSeq = state.changeSeq;
    d.changedAt = Date.now();
    return;
  }
  if (d.seenSeq === d.pushedSeq || Date.now() - d.changedAt < 500 || (d.live.state?.members.length ?? 0) <= 1) return;
  const at = d.seenSeq;
  d.pushing = (async () => {
    const bytes = studioNow?.snapshotForShare?.(d.format);
    if (!bytes) return;
    d.rev = await d.live!.replace(d.rev, bytes);
    d.pushedSeq = at;
  })().catch(() => {}).finally(() => { d.pushing = null; });
}

// 다른 사람이 커서를 둔 문단에서 고치려 하면 막는다. 같은 문단에 둘이면 먼저 들어온 사람의 잠금이다.
// 문단 처음에서 지우기(Backspace)는 앞 문단과 합치므로 앞 문단도 본다
function lockedBy(d: OpenDoc, e: Event): boolean {
  const state = d.live?.state;
  const c = studioNow?.caret?.();
  if (!state || !c) return false;
  let target: Anchor = c;
  if (e instanceof KeyboardEvent && e.key === 'Backspace') {
    const pos = studioNow?.position?.();
    if (pos && pos.charOffset === 0 && pos.parentParaIndex === undefined) target = { sec: c.sec, lo: Math.max(0, c.lo - 1), hi: c.hi };
  }
  // 내 커서가 이 자리를 이미 품고 있으면 그 차례(since)로 먼저 온 사람을 가린다. 아직 알리지 않았으면 다른 사람이 먼저다
  const me = state.members.find((m) => m.client === d.live!.client);
  const mineSince = me?.cursor && anchorCovers(me.cursor, target) ? me.since : null;
  const other = state.members.find((m) => m.client !== d.live!.client && m.role !== 'viewer' && m.cursor
    && anchorsOverlap(m.cursor, target) && (mineSince === null || (m.since ?? 0) < mineSince));
  if (!other) return false;
  const where = target.cell && other.cursor?.cell ? '칸' : '문단';
  notify(d, `${other.name}님이 고치고 있는 ${where}입니다. 다른 ${where}에서 고치거나, ${other.name}님이 다른 곳으로 옮기면 고칠 수 있습니다.`);
  return true;
}

// 다른 편집자 이름표: 그 사람이 있는 문단 첫 줄 왼쪽에 이름 (사람마다 색) [310]
function drawPeers(d: OpenDoc) {
  const state = d.live?.state;
  if (!state || d.mode === 'none') return;
  const peers = state.members
    .map((m) => ({ m, color: colorOf(m.name) })) // 사람 색은 이름으로 정한다(접속자 줄·목록 얼굴과 같은 색)
    .filter(({ m }) => m.client !== d.live!.client && m.cursor && m.role !== 'viewer')
    .map(({ m, color }) => ({ name: m.name, color, sec: m.cursor!.sec, para: m.cursor!.lo, ...(m.cursor!.cell ? { cell: m.cursor!.cell } : {}) }));
  studioNow?.setPeers?.(peers);
}

// 접속자: 들어온 순서대로 한 사람 한 줄(얼굴 · 이름 · 권한 · 상태). 고치고 있는 사람은 얼굴에 초록 점과 '8쪽 편집'(누르면 그 자리로).
// 얼굴 색은 이름으로 정해 편집기 이름표·목록 얼굴과 같다 (사용자 요청 2026-11-04, 화면 현대화 2026-11-26)
function renderRoom(d: OpenDoc, state: RoomState | null) {
  if (!d.live || !state) {
    ui.presence.hidden = true;
    return;
  }
  const seen = new Set<string>();
  const members = state.members.filter((m) => !seen.has(m.client) && seen.add(m.client));
  ui.presence.dataset.count = String(members.length);
  ui.presence.replaceChildren(...members.map((m) => {
    const editing = !!m.cursor && m.role !== 'viewer';
    const color = colorOf(m.name);
    const row = document.createElement('div');
    row.className = 'row';
    row.classList.toggle('editing', editing);
    row.classList.toggle('me', m.client === d.live!.client);
    row.style.setProperty('--c', color);
    const face = avatar(m.name, color);
    face.classList.toggle('on', editing);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = m.name;
    const role = document.createElement('span');
    role.className = 'role';
    role.textContent = ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role;
    const tag = document.createElement(editing ? 'button' : 'span');
    tag.className = 'tag';
    const where = document.createElement('span');
    where.className = 'where';
    const what = document.createElement('span');
    what.className = 'state';
    what.textContent = m.role === 'viewer' ? '읽기' : editing ? '편집' : '보기';
    tag.append(where, what);
    if (editing && m.cursor) {
      const page = studioNow?.pageOf?.(m.cursor.sec, m.cursor.lo, m.cursor.cell);
      if (page != null) where.textContent = `${page + 1}쪽`;
      const c = m.cursor;
      (tag as HTMLButtonElement).type = 'button';
      tag.title = `${m.name}님이 고치고 있는 자리로 가기`;
      tag.addEventListener('click', () => studioNow?.reveal?.(c.sec, c.lo, c.cell));
    }
    row.append(face, name, role, tag);
    return row;
  }));
  ui.presence.hidden = false;
  if (d.notice && d.notice.until > Date.now()) ui.message.textContent = d.notice.text;
  setListEditors(d.path, openDocEditors());
}

// 문서 카드: 형식 아이콘(HWP·HWPX·HML)과 폴더
function showDocCard(d: OpenDoc) {
  const kind = d.convertsHml ? 'hml' : d.format;
  ui.docType.dataset.kind = kind;
  ui.docType.textContent = kind.toUpperCase();
  ui.docType.hidden = false;
  const folder = d.path.includes('/') ? d.path.slice(0, d.path.lastIndexOf('/')) : '';
  const top = isMaster ? '문서 폴더' : '공유 폴더';
  ui.docWhere.textContent = folder ? `${top} / ${folder.split('/').join(' / ')}` : top;
}

// 이 탭에서 마지막으로 연 문서·폴더·스크롤 위치. 회원 관리에 다녀오거나 새로 고치면 다시 연다 (사용자 보고 2026-11-03:
// 회원 관리에서 '문서로 돌아가기'를 누르면 처음 화면이 나왔다). 탭마다 따로(sessionStorage), 같은 회원일 때만
const LAST_DOC_KEY = 'hwpro-last-doc';
interface LastDoc { user: string; path: string; dir: string; scroll: number }
const studioScroller = async () => (await editorReady).element.contentDocument?.getElementById('scroll-container') ?? null;
async function rememberDoc() {
  try {
    if (!doc) sessionStorage.removeItem(LAST_DOC_KEY);
    else {
      const last: LastDoc = { user: me.id, path: doc.path, dir: currentDir, scroll: (await studioScroller())?.scrollTop ?? 0 };
      sessionStorage.setItem(LAST_DOC_KEY, JSON.stringify(last));
    }
  } catch {
    // 저장소를 못 쓰면 되살리지 않는다
  }
}
async function restoreLastDoc() {
  let last: LastDoc | null = null;
  try {
    last = JSON.parse(sessionStorage.getItem(LAST_DOC_KEY) ?? 'null');
  } catch {
    return;
  }
  if (!last || last.user !== me.id) return;
  if (last.dir) await renderList(last.dir);
  await openDoc(last.path);
  if (doc?.path !== last.path) {
    try { sessionStorage.removeItem(LAST_DOC_KEY); } catch { /* 저장소를 못 쓰는 환경 */ }
    return;
  }
  // 쪽을 다 배치한 뒤에야 그 자리까지 스크롤할 수 있어서 몇 번 나눠 맞춘다
  for (const wait of [0, 150, 500]) {
    await new Promise((r) => setTimeout(r, wait));
    const scroller = await studioScroller();
    if (scroller) scroller.scrollTop = last.scroll;
  }
}

// 탭을 닫으면 커서(문단 잠금)를 바로 거둔다 (못 보내도 서버가 30초 뒤 거둔다)
window.addEventListener('pagehide', () => {
  rememberDoc();
  const d = doc;
  if (d?.live && d.mode === 'edit') {
    fetch(`/api/live/cursor?path=${encodeURIComponent(d.path)}&client=${d.live.client}&rev=0`, {
      method: 'POST', headers: APP, body: JSON.stringify({ cursor: null }), keepalive: true,
    }).catch(() => {});
  }
});

ui.closeDoc.onclick = () => closeDoc('저장하지 못한 변경이 있습니다. 그래도 닫을까요?');
ui.confirm.onclick = () => saver?.confirm();
ui.overwrite.onclick = () => saver?.overwrite();
ui.reload.onclick = () => {
  if (confirm('디스크의 내용을 다시 불러옵니다. 이 화면에서 저장하지 못한 변경은 사라집니다. 계속할까요?')) {
    saver = null;
    openDoc(currentPath);
  }
};
window.addEventListener('beforeunload', (e) => {
  if (saver?.hasUnsaved || doc?.co?.hasPending) e.preventDefault();
});

// 로그인이 끊기면(로그아웃·사용 중지·비밀번호 초기화) 로그인 창을 다시 띄운다.
// 같은 회원·같은 권한으로 다시 들어오면 자동 저장이 이어서 저장하고, 아니면 처음부터 다시 연다
// 같은 아이디로 다른 창·PC에서 로그인해 끊겼으면 그 이유를 보인다(사용자 요청 2026-11-03). 다시 들어오면 문서 방에도 다시 들어간다
let relogin: Promise<void> | null = null;
onUnauthorized((notice) => {
  relogin ??= ensureSignedIn(notice ?? '로그인이 끊겼습니다. 다시 로그인하세요.').then((user) => {
    relogin = null;
    if (user.id !== me.id || user.role !== me.role) {
      saver = null;
      location.reload();
    } else if (doc?.live && currentPath) {
      openDoc(currentPath);
    }
  });
});

// 서버에 요청할 일이 없어도 로그인이 끊기면(같은 아이디로 다른 탭·PC에서 로그인 등) 바로 로그인 창을 띄운다
watchSession((replaced) => reportUnauthorized(401, replaced ? { error: 'LOGGED_IN_ELSEWHERE', message: REPLACED_NOTICE } : { error: 'LOGIN_REQUIRED' }));

// 회원 관리·설정으로 가기 전에 고친 내용을 저장한다. 돌아오면 이 문서를 다시 연다
for (const [link, to, name] of [[ui.adminLink, '/admin.html', '회원 관리'], [ui.settingsLink, '/admin.html#settings', '설정']] as const) {
  link.addEventListener('click', async (e) => {
    e.preventDefault();
    const sent = doc?.co ? await doc.co.flush().catch(() => false) : true;
    if ((!sent || (saver && !(await saver.flush().catch(() => false)))) && !confirm(`저장하지 못한 변경이 있습니다. 그래도 ${name}(으)로 갈까요?`)) return;
    await rememberDoc();
    location.assign(to);
  });
}

// 진단 화면은 새 탭으로 열리므로 이 탭의 번호를 넘겨 같은 로그인으로 보게 한다

ui.logoutBtn.onclick = async () => {
  if (!(await leaveDoc('저장하지 못한 변경이 있습니다. 그래도 로그아웃할까요?'))) return;
  await logout().catch(() => {});
  location.reload();
};
ui.passwordBtn.onclick = async () => {
  if (await changePasswordForm({ forced: false })) say('비밀번호를 바꿨습니다. 다른 기기의 로그인은 끊었습니다.', 'ok');
};

// 새 문서: 이름을 받아 지금 보는 폴더에 빈 문서를 만들고 바로 연다(자동 저장된다). 사용자 요청 2026-11-10, 지금 폴더는 2026-11-27
ui.newBtn.onclick = async () => {
  const name = prompt('새 문서 이름 (확장자를 빼면 .hwp, .hwpx로 쓰면 HWPX로 만듭니다)', '새 문서');
  if (name === null) return;
  ui.message.textContent = '새 문서를 만드는 중…';
  try {
    const dir = currentDir;
    const path = await newDoc(name, dir);
    await renderList(dir);
    ui.message.textContent = '';
    await openDoc(path);
  } catch (e) {
    say(`새 문서를 만들지 못했습니다. ${(e as Error).message}`, 'error');
  }
};
ui.importBtn.onclick = () => ui.importFile.click();
// 빈 화면의 빠른 단추 (마스터)
$('ph-new').onclick = () => ui.newBtn.click();
renderRecent();
pruneRecent();
$('ph-import').onclick = () => ui.importBtn.click();
// 다른 문서를 누가 고치고 있는지 목록 얼굴을 서버 알림으로 바로 고친다 (지금 연 문서는 방 상태로 바로). 다시 붙으면 한 번 다시 받는다
// 지금 보는 폴더의 문서가 바뀌면(다른 사람이 지움·가져옴·새로 만듦, 탐색기로 복사) 목록을 다시 받는다. 처음 화면이면 최근 문서도 정리 (사용자 보고 2026-12-01)
watchEditors((path, editors) => { if (path !== currentPath) setListEditors(path, editors); }, () => { refreshListEditors(); renderList(currentDir); }, (dir) => {
  if (dir === currentDir) renderList(currentDir);
  if (!ui.placeholder.hidden) pruneRecent();
}, showRequests);
// 마스터: 기다리는 회원 등록 요청 수를 회원 관리 아이콘에 붙이고, 새로 오면 알린다 (H39)
let requestCount = 0;
function showRequests(count: number) {
  if (count > requestCount) toast(`회원 등록 요청이 ${count}건 있습니다. 왼쪽 아래 회원 관리에서 승인하세요.`, 'info');
  requestCount = count;
  if (count) ui.adminLink.dataset.count = String(count);
  else delete ui.adminLink.dataset.count;
  ui.adminLink.title = count ? `회원 관리 (등록 요청 ${count}건)` : '회원 관리';
}
ui.importFile.onchange = () => {
  const file = ui.importFile.files?.[0];
  ui.importFile.value = '';
  if (file) importFromPc(file);
};
async function importFromPc(file: File) {
  ui.message.textContent = '가져오는 중…';
  try {
    const dir = currentDir; // 지금 보고 있는 폴더로 넣는다(공유 폴더를 보며 가져오면 공유 폴더에)
    const path = await importDoc(file, dir);
    await renderList(dir);
    await openDoc(path);
  } catch (e) {
    say(`가져오지 못했습니다. ${(e as Error).message}`, 'error');
  }
}

// 탐색기에서 문서를 끌어다 놓으면 [가져오기]와 같이 넣는다(마스터·편집자, 편집기 위에 놓아도). 사용자 요청 2026-11-26, 편집자는 2026-12-19(H34).
// 열람자면 놓아도 아무 일 없게 막는다(브라우저가 그 파일로 넘어가 hwpRo 화면을 잃지 않게)
const dropHint = $('drop-hint');
const draggingFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
function watchDrop(win: Window) {
  win.addEventListener('dragenter', (e) => { if (!readOnly && draggingFiles(e)) dropHint.hidden = false; }, true);
}
watchDrop(window);
window.addEventListener('dragover', (e) => { if (draggingFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  if (readOnly) say('열람자는 문서를 가져올 수 없습니다.', 'warn');
});
dropHint.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; });
dropHint.addEventListener('dragleave', () => { dropHint.hidden = true; });
dropHint.addEventListener('drop', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dropHint.hidden = true;
  const files = [...(e.dataTransfer?.files ?? [])];
  const doc = files.find((f) => /\.hwpx?$/i.test(f.name));
  if (!doc) say('가져올 수 있는 문서는 .hwp·.hwpx 입니다.', 'warn');
  else {
    if (files.length > 1) say(`한 번에 하나씩 가져옵니다. '${doc.name}'을(를) 가져옵니다.`, 'info');
    importFromPc(doc);
  }
});

await renderList('');
try {
  const editor = await editorReady;
  editorReadyNow = editor;
  if (!readOnly && editor.element.contentWindow) watchDrop(editor.element.contentWindow); // 편집기 위로 끌고 들어와도 안내를 띄운다
  if (editor.element.contentWindow) guardEditorFocus(editor.element.contentWindow);
  studioNow = await studio();
  // 편집기 둘레(도구 막대·바탕)도 hwpRo 화면 색을 따른다. 문서 종이는 늘 흰색 (화면 현대화 2026-11-26)
  const editorTheme = (c: ThemeChoice) => studioNow?.setTheme?.(c === 'auto' ? 'system' : c);
  // 편집기의 어두운 색은 회색 계열이라, 왼쪽 패널(시안 B 남색)과 같은 계열로 바꿔 둔다(편집기 파일은 그대로, 종이는 흰색)
  const studioDoc = editor.element.contentDocument;
  if (studioDoc && !studioDoc.getElementById('hwpro-dark')) {
    const style = studioDoc.createElement('style');
    style.id = 'hwpro-dark';
    style.textContent = `:root[data-theme-effective="dark"] {
      --ui-bg: #121a2e; --ui-bg-light: #16203a; --ui-surface: #16203a; --ui-surface-raised: #1d2842; --ui-surface-muted: #121a2e;
      --ui-border: #2c3a58; --ui-border-light: #34446a; --ui-border-subtle: #24304a; --ui-border-strong: #3f5280;
      --ui-text: #e8ecf4; --ui-text-secondary: #cbd3e1; --ui-text-muted: #a3adc0; --ui-text-hint: #8b95a8;
      --ui-hover: #1d2842; --ui-hover-strong: #243154; --ui-active: #2b3a60; --ui-selected: #1e2c52;
      --ui-menu-open: #4f7cff; --ui-menu-open-border: #7b9cff; --ui-toolbar-bg-start: #172138; --ui-toolbar-bg-end: #121a2e;
      --ui-accent-bg: #1e2c52; --ui-accent-bg-light: #24356a; --ui-link: #a9c2ff; --focus-ring: #7b9cff;
      --doc-workspace: #0b1222; --doc-shadow: rgba(0, 0, 0, 0.55);
    }`;
    studioDoc.head.append(style);
  }
  editorTheme(themeChoice());
  onThemeChange(editorTheme);
  try {
    editor.onDocumentChanged(() => saverTick());
  } catch {
    // 변경 이벤트를 지원하지 않는 studio라도 아래의 주기적 확인으로 동작한다
  }
  setInterval(() => saverTick(), 1000);
  setInterval(() => pushTick().catch(() => {}), 250);
  await installOldHangulFont();
  engineInitError = editorEngineError();
  if (engineInitError && (await resetEditorCacheOnce())) await new Promise(() => {}); // 새로 고치는 중
  if (!engineInitError) {
    try { sessionStorage.removeItem(RESET_KEY); } catch { /* 저장소를 못 쓰는 환경 */ }
  }
  ui.placeholderText.textContent = engineInitError ? engineErrorHelp(engineInitError) : '왼쪽 목록에서 문서를 고르거나, 새 문서·가져오기로 시작하세요.';
  ui.placeholderQuick.hidden = !!engineInitError || readOnly;
  document.body.dataset.ready = 'true';
  if (!engineInitError) await restoreLastDoc();
} catch (e) {
  ui.placeholderText.textContent = `편집기를 불러오지 못했습니다. 서버 기록(작업 폴더의 logs\\server.log 또는 서버 창)을 확인하고 hwpRo를 다시 켜세요. (${(e as Error).message})`;
}
