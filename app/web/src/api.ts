// 로컬 서버 API(문서 파일·로그인·회원 관리) 호출. 모든 요청에 보안 입구가 요구하는 전용 헤더를 붙인다
import type { PutResult } from './autosave.ts';
import { APP } from './tab.ts';

// editors: 지금 그 문서를 고치고 있는 사람 이름 (목록의 얼굴 동그라미)
export interface Entry { name: string; path: string; kind: 'dir' | 'file'; editors?: string[]; size?: number; mtime?: number; mine?: boolean }
// before는 지난번 기록(없으면 null), cut은 HWP 안 목차가 가리키는 자리보다 파일이 짧다는 뜻
export interface Suspect { before: { size: number; pages: number } | null; now: { size: number; pages: number }; cut?: boolean }

// 로그인이 끊겼을 때(401) 화면이 로그인 창을 다시 띄우도록 알린다. 같은 아이디로 다른 곳에서 로그인해 끊겼으면 그 안내도 함께
let unauthorized: ((notice?: string) => void) | null = null;
export const onUnauthorized = (handler: (notice?: string) => void) => { unauthorized = handler; };
export function reportUnauthorized(status: number, body: { error?: string; message?: string }) {
  if (status !== 401) return;
  if (body.error === 'LOGGED_IN_ELSEWHERE') unauthorized?.(body.message);
  else if (body.error === 'LOGIN_REQUIRED') unauthorized?.();
}

async function fail(res: Response): Promise<never> {
  const body = await res.json().catch(() => ({ message: res.statusText }));
  reportUnauthorized(res.status, body);
  throw new Error(body.message ?? `오류 ${res.status}`);
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? APP : { ...APP, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) await fail(res);
  return res.json();
}

export type Role = 'master' | 'editor' | 'viewer';
export interface User {
  id: string; name: string; role: Role; status: 'active' | 'disabled'; mustChange: boolean;
  tempExpiresAt?: number; memo?: string; createdAt: number; lastLoginAt?: number;
}
export const ROLE_LABEL: Record<Role, string> = { master: '마스터', editor: '편집자', viewer: '열람자' };

// local: 마스터 PC의 출입구(127.0.0.1)로 들어왔는지. 회원 출입구(같은 네트워크)면 false
// replaced: 같은 아이디로 다른 창·PC에서 로그인해서 이 탭이 끊겼다
export const authStatus = () => call<{ setupNeeded: boolean; user: User | null; local: boolean; replaced?: boolean }>('GET', '/api/auth/status');
export const setupMaster = (password: string) => call<{ user: User }>('POST', '/api/auth/setup', { password });
export const login = (id: string, password: string) => call<{ user: User }>('POST', '/api/auth/login', { id, password });
export const logout = () => call<{ ok: true }>('POST', '/api/auth/logout');
/** 회원 등록 요청(회원 출입구에서만). 마스터가 승인하면 이 아이디·비밀번호로 로그인한다 */
export const requestMember = (input: { id: string; name: string; memo: string; password: string }) => call<{ ok: true }>('POST', '/api/auth/request', input);
export const changePassword = (current: string, next: string) => call<{ user: User }>('POST', '/api/auth/password', { current, next });

// 회원 관리 (마스터만)
const userUrl = (id: string) => `/api/users/${encodeURIComponent(id)}`;
export const listUsers = () => call<{ users: User[] }>('GET', '/api/users');
export const createUser = (input: { id: string; name: string; role: Role; memo?: string }) =>
  call<{ user: User; tempPassword: string }>('POST', '/api/users', input);
export const updateUser = (id: string, patch: Partial<Pick<User, 'name' | 'role' | 'memo' | 'status'>>) =>
  call<{ user: User }>('PATCH', userUrl(id), patch);
export const resetUser = (id: string) => call<{ user: User; tempPassword: string }>('POST', `${userUrl(id)}/reset`);
export const deleteUser = (id: string) => call<{ ok: true }>('DELETE', userUrl(id));
// 회원 등록 요청 (마스터만)
export interface MemberRequest { id: string; name: string; memo?: string; from: string; at: number }
const requestUrl = (id: string) => `/api/requests/${encodeURIComponent(id)}`;
export const listRequests = () => call<{ requests: MemberRequest[] }>('GET', '/api/requests');
export const approveRequest = (id: string, role: Role) => call<{ user: User }>('POST', `${requestUrl(id)}/approve`, { role });
export const rejectRequest = (id: string) => call<{ ok: true }>('DELETE', requestUrl(id));
// 회원 안내문에 쓸 회원 출입구 주소. 회원 출입구를 열지 않았으면 빈 목록
export const serverInfo = () => call<{ lanUrls: string[]; certGuide: boolean }>('GET', '/api/server-info');

// 마스터 화면 '설정' (마스터 PC 에서만): 문서 폴더·HTTPS 인증서. 바꾸면 서버가 새 설정으로 다시 켜진다(restarting)
export interface Settings {
  workDir: string; docsDir: string; defaultDocsDir: string; docsCustom: boolean; docsReady: boolean; sharedDir: string;
  lanPort: number | null; cert: { names: string[]; validTo: string | null; spanDays: number | null; rootKey: boolean } | null; localNames: string[]; openers: string[];
  canPick: boolean;
}
export const getSettings = () => call<Settings>('GET', '/api/settings');
export const setDocsDir = (input: { path: string } | { reset: true }) => call<{ docsDir: string; restarting: boolean }>('POST', '/api/settings/docs-dir', input);
export const pickDocsDir = () => call<{ path: string | null }>('POST', '/api/settings/pick-folder');
export const remakeCert = (extra: string[]) => call<{ names: string[]; rootKept: boolean; restarting: boolean }>('POST', '/api/settings/cert', { extra });

export async function listDir(dir: string): Promise<{ root: string; entries: Entry[] }> {
  const res = await fetch(`/api/files?dir=${encodeURIComponent(dir)}`, { headers: APP });
  if (!res.ok) await fail(res);
  return res.json();
}

// PC의 문서를 문서 폴더의 dir(지금 보고 있는 폴더)에 복사해 넣고, 들어간 경로를 돌려준다
export async function importDoc(file: File, dir = ''): Promise<string> {
  const res = await fetch(`/api/import?name=${encodeURIComponent(file.name)}&dir=${encodeURIComponent(dir)}`, { method: 'POST', headers: APP, body: file });
  if (!res.ok) await fail(res);
  return (await res.json()).path;
}

// 빈 문서를 문서 폴더에 만든다(확장자가 없으면 .hwp). 같은 이름이 있으면 서버가 '(2)'를 붙인다. 들어간 경로를 돌려준다
export async function newDoc(name: string, dir = ''): Promise<string> {
  const res = await fetch(`/api/new?name=${encodeURIComponent(name)}&dir=${encodeURIComponent(dir)}`, { method: 'POST', headers: APP });
  if (!res.ok) await fail(res);
  return (await res.json()).path;
}

// 문서를 목록에서 지운다 (서버가 휴지통 폴더로 옮긴다). 옮겨 간 경로를 돌려준다
export async function trashDoc(path: string): Promise<string | null> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { method: 'DELETE', headers: APP });
  if (!res.ok) await fail(res);
  return (await res.json()).trashedTo;
}

export async function readDoc(path: string) {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { headers: APP, cache: 'no-store' });
  if (!res.ok) await fail(res);
  const suspect = res.headers.get('x-hwpro-suspect');
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    etag: res.headers.get('etag') ?? '',
    suspect: suspect ? (JSON.parse(suspect) as Suspect) : null,
    tracked: res.headers.get('x-hwpro-tracked') === '1', // 한/글 변경 기록이 든 문서 → 보기만
    trackingOn: res.headers.get('x-hwpro-tracking-on') === '1', // 변경 추적만 켜 두고 기록은 없는 문서 → 고칠 수 있고 알리기만
  };
}

// client: 문서 방의 클라이언트 번호. 편집권을 가진 사람이 있으면 서버는 그 사람의 저장만 받는다 (P3)
export async function writeDoc(path: string, bytes: Uint8Array, etag: string, opts: { confirm?: boolean; force?: boolean }, client?: string, caret?: number[] | null, rev?: number): Promise<PutResult> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, {
    method: 'PUT',
    headers: {
      ...APP,
      'if-match': etag,
      ...(client ? { 'x-hwpro-client': client } : {}),
      ...(caret ? { 'x-hwpro-caret': caret.join(',') } : {}),
      ...(rev !== undefined ? { 'x-hwpro-rev': String(rev) } : {}),
      ...(opts.confirm ? { 'x-hwpro-confirm': '1' } : {}),
      ...(opts.force ? { 'x-hwpro-force': '1' } : {}),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  if (res.ok) return { ok: true, etag: res.headers.get('etag') ?? '' };
  const body = await res.json().catch(() => ({}));
  reportUnauthorized(res.status, body);
  return { ok: false, status: res.status, code: body.error ?? 'UNKNOWN', message: body.message ?? `오류 ${res.status}` };
}
