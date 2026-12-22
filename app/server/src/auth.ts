// 회원(아이디·비밀번호)과 로그인 세션을 관리한다. 비밀번호와 세션 ID는 해시로만 저장하고, 회원 관리 사건은 감사 로그에 남긴다
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import type { Config } from './config.ts';
import { HttpError } from './paths.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

export type Role = 'master' | 'editor' | 'viewer';
export const MASTER_ID = 'Master';
export const ROLES: Role[] = ['master', 'editor', 'viewer'];

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;   // 로그인 유지 기간
const TEMP_PASSWORD_MS = 7 * 24 * 60 * 60 * 1000; // 임시 비밀번호 유효 기간 (사용자 결정 2026-10-27)
const MAX_FAILS = 5;                            // 한 곳(IP)에서 한 아이디로 이만큼 틀리면
const LOCK_MS = 5 * 60 * 1000;                  // 그곳에서 그 아이디를 이 시간 동안 잠근다
const MIN_PASSWORD = 8;
const REQUEST_MS = 14 * 24 * 60 * 60 * 1000;     // 회원 등록 요청을 두는 기간. 지나면 저절로 없어진다 (H39)
const MAX_REQUESTS = 30;                        // 기다리는 요청을 이만큼까지만 받는다(회원 출입구는 인터넷에 열려 있을 수 있다)
const SCRYPT = { N: 16384, r: 8, p: 1, len: 32 };

interface StoredUser {
  id: string;            // 표시용 아이디 (대소문자 보존)
  name: string;
  role: Role;
  status: 'active' | 'disabled';
  password: string;      // scrypt$N$r$p$salt$hash
  mustChange: boolean;   // 임시 비밀번호로만 들어올 수 있는 상태
  tempExpiresAt?: number;
  memo?: string;
  createdAt: number;
  lastLoginAt?: number;
}

/** 회원 등록 요청. 비밀번호는 요청한 사람이 정하고(해시로만 둔다), 마스터가 승인하면 그대로 회원이 된다 */
interface StoredRequest { id: string; name: string; memo?: string; password: string; from: string; at: number }
export type PublicRequest = Omit<StoredRequest, 'password'>;

export interface PublicUser {
  id: string;
  name: string;
  role: Role;
  status: 'active' | 'disabled';
  mustChange: boolean;
  tempExpiresAt?: number;
  memo?: string;
  createdAt: number;
  lastLoginAt?: number;
}

const keyOf = (id: string) => id.trim().toLowerCase();
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const ID_PATTERN = /^[A-Za-z0-9._-]{2,32}$/;
const TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeTempPassword(length = 10): string {
  let out = '';
  for (let i = 0; i < length; i++) out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return out;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.len, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function checkNewPassword(password: string) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new HttpError(400, 'WEAK_PASSWORD', `비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다.`);
  }
  if (password.length > 200) throw new HttpError(400, 'WEAK_PASSWORD', '비밀번호가 너무 깁니다.');
}

function toPublic(u: StoredUser): PublicUser {
  const { id, name, role, status, mustChange, tempExpiresAt, memo, createdAt, lastLoginAt } = u;
  return { id, name, role, status, mustChange, tempExpiresAt, memo, createdAt, lastLoginAt };
}

async function writeJsonAtomic(file: string, data: unknown) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 1));
  await rename(tmp, file);
}

export class Auth {
  private config: Config;
  private now: () => number;
  private users = new Map<string, StoredUser>();          // 키: 소문자 아이디
  private requests = new Map<string, StoredRequest>();    // 키: 소문자 아이디. users.json 에 함께 둔다(승인이 한 번에 저장되게)
  private sessions = new Map<string, { user: string; expiresAt: number }>(); // 키: 세션 ID의 해시
  // 로그인 잠금은 아이디+접속한 곳(IP) 단위다. 바깥 사람이 남의 아이디를 일부러 틀려도 그 사람의 곳에서만 잠기고, 본인은 제 곳에서 그대로 들어온다
  // (사용자 결정 2026-12-10). 메모리에만 둔다: 서버를 다시 켜면 풀린다. 키: '소문자 아이디|곳'
  private locks = new Map<string, { fails: number; until?: number }>();
  private queue: Promise<unknown> = Promise.resolve();
  private dummyHash = '';
  // 같은 아이디로 다른 창·다른 PC에서 로그인해서 끊긴 세션(해시) → 이 기록을 지울 때. 끊긴 창에 이유를 알려 주려고 잠시 둔다
  private replaced = new Map<string, number>();
  // 세션이 끊길 때(로그아웃·중복 로그인·사용 중지·비밀번호 초기화 등) 부른다. 서버가 그 세션의 알림 스트림을 닫는다
  onSessionsDropped: ((keys: string[]) => void) | null = null;
  // 기다리는 등록 요청 수가 바뀔 때 부른다. 서버가 마스터 화면에 알린다
  onRequests: ((count: number) => void) | null = null;

  constructor(config: Config, now: () => number = Date.now) {
    this.config = config;
    this.now = now;
  }

  async init() {
    try {
      const saved = JSON.parse(await readFile(this.config.usersFile, 'utf8')) as { users: StoredUser[]; requests?: StoredRequest[] };
      for (const u of saved.users ?? []) this.users.set(keyOf(u.id), u);
      for (const r of saved.requests ?? []) this.requests.set(keyOf(r.id), r);
    } catch {
      // 처음 실행이면 회원이 없다 (마스터 첫 설정을 기다린다)
    }
    try {
      const saved = JSON.parse(await readFile(this.config.sessionsFile, 'utf8')) as Record<string, { user: string; expiresAt: number }>;
      for (const [k, v] of Object.entries(saved)) if (v.expiresAt > this.now()) this.sessions.set(k, v);
    } catch {
      // 세션 파일이 없거나 깨졌으면 모두 다시 로그인한다
    }
    this.dummyHash = await hashPassword(makeTempPassword());
  }

  // 회원·세션 파일 변경은 한 줄로 세워 차례로 처리한다 (동시에 들어온 변경이 섞이지 않게)
  private serialize<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  private saveUsers() {
    return writeJsonAtomic(this.config.usersFile, { version: 1, users: [...this.users.values()], requests: [...this.requests.values()] });
  }

  private saveSessions() {
    return writeJsonAtomic(this.config.sessionsFile, Object.fromEntries(this.sessions));
  }

  /** 기록 한 줄 (로그인·회원 관리, 설정 바꾸기도 여기에 남긴다) */
  async audit(actor: string, action: string, detail: Record<string, unknown> = {}) {
    const line = JSON.stringify({ at: new Date(this.now()).toISOString(), actor, action, ...detail });
    await mkdir(dirname(this.config.auditFile), { recursive: true });
    await appendFile(this.config.auditFile, `${line}\n`);
  }

  private dropSessionsOf(userKey: string, except?: string) {
    const keys: string[] = [];
    for (const [k, v] of this.sessions) {
      if (v.user === userKey && k !== except) {
        this.sessions.delete(k);
        keys.push(k);
      }
    }
    if (keys.length) this.onSessionsDropped?.(keys);
    return keys.length > 0;
  }

  private findOr404(id: string): StoredUser {
    const user = this.users.get(keyOf(id));
    if (!user) throw new HttpError(404, 'NO_USER', '없는 회원입니다.');
    return user;
  }

  needsSetup(): boolean {
    return !this.users.has(keyOf(MASTER_ID));
  }

  // 처음 실행할 때 마스터 PC에서만 부른다 (서버가 루프백 접속인지 확인한다)
  setupMaster(password: string) {
    return this.serialize(async () => {
      if (!this.needsSetup()) throw new HttpError(409, 'ALREADY_SET_UP', '마스터 비밀번호가 이미 정해져 있습니다.');
      checkNewPassword(password);
      this.users.set(keyOf(MASTER_ID), {
        id: MASTER_ID, name: '마스터', role: 'master', status: 'active',
        password: await hashPassword(password), mustChange: false, createdAt: this.now(),
      });
      await this.saveUsers();
      await this.audit(MASTER_ID, 'setup');
    });
  }

  // 그 아이디의 잠금을 모든 곳에서 푼다(비밀번호 재설정·초기화)
  private unlock(id: string) {
    for (const k of this.locks.keys()) if (k.startsWith(`${keyOf(id)}|`)) this.locks.delete(k);
  }

  // 마스터가 비밀번호를 잊었을 때 마스터 PC의 명령(reset-master)으로만 부른다. 회원 목록은 그대로 두고,
  // 마스터의 기존 로그인은 모두 끊고 잠금도 푼다
  resetMasterPassword(password: string) {
    return this.serialize(async () => {
      const master = this.users.get(keyOf(MASTER_ID));
      if (!master) throw new HttpError(404, 'NO_MASTER', '마스터가 아직 없습니다. hwpRo를 켜서(바탕화면 hwpRo 아이콘, 또는 run.bat) 처음 설정을 하세요.');
      checkNewPassword(password);
      master.password = await hashPassword(password);
      master.mustChange = false;
      this.unlock(MASTER_ID);
      this.dropSessionsOf(keyOf(MASTER_ID));
      await this.saveUsers();
      await this.saveSessions();
      await this.audit('local-console', 'master-reset', { target: MASTER_ID });
    });
  }

  // 없는 아이디와 틀린 비밀번호는 같은 말로 답한다 (아이디가 있는지 알려 주지 않는다)
  // from은 감사 로그에 남길 접속한 곳 (회원 출입구면 IP, 마스터 PC면 local)
  login(id: string, password: string, from = 'local') {
    return this.serialize(async () => {
      const invalid = () => new HttpError(401, 'INVALID_LOGIN', '아이디 또는 비밀번호가 맞지 않습니다.');
      const user = this.users.get(keyOf(String(id ?? '')));
      if (!user) {
        // 등록을 요청하고 기다리는 사람이면 그렇다고 알린다. 비밀번호까지 맞을 때만(남이 요청이 있는지 알아낼 수 없게)
        const asked = this.liveRequest(String(id ?? ''));
        const matched = await verifyPassword(String(password ?? ''), asked?.password ?? this.dummyHash); // 걸리는 시간을 맞춘다
        if (asked && matched) throw new HttpError(403, 'REQUEST_PENDING', '마스터가 아직 등록 요청을 승인하지 않았습니다. 승인되면 이 아이디와 비밀번호로 로그인할 수 있습니다.');
        await this.audit(String(id ?? '').slice(0, 40), 'login-fail', { reason: 'unknown', from });
        throw invalid();
      }
      const lockKey = `${keyOf(user.id)}|${from}`;
      const lock = this.locks.get(lockKey) ?? { fails: 0 };
      if (lock.until && lock.until > this.now()) {
        throw new HttpError(429, 'LOCKED', '로그인 실패가 이어져 잠시 잠겼습니다. 5분 뒤에 다시 시도하세요.');
      }
      if (!(await verifyPassword(String(password ?? ''), user.password))) {
        lock.fails += 1;
        if (lock.fails >= MAX_FAILS) {
          lock.fails = 0;
          lock.until = this.now() + LOCK_MS;
        }
        this.locks.set(lockKey, lock);
        await this.audit(user.id, 'login-fail', { reason: 'password', from });
        throw invalid();
      }
      if (user.status !== 'active') {
        await this.audit(user.id, 'login-fail', { reason: 'disabled', from });
        throw new HttpError(403, 'DISABLED', '사용이 중지된 아이디입니다. 마스터에게 문의하세요.');
      }
      if (user.mustChange && user.tempExpiresAt && user.tempExpiresAt < this.now()) {
        await this.audit(user.id, 'login-fail', { reason: 'temp-expired', from });
        throw new HttpError(403, 'TEMP_EXPIRED', '임시 비밀번호의 기한(7일)이 지났습니다. 마스터에게 비밀번호 초기화를 요청하세요.');
      }
      this.locks.delete(lockKey);
      user.lastLoginAt = this.now();
      // 한 아이디는 한 곳에서만 로그인한다(사용자 요청 2026-11-03). 다른 창·PC의 로그인은 끊고, 그 창에 이유를 알려 준다
      const before = [...this.sessions].filter(([, v]) => v.user === keyOf(user.id)).map(([k]) => k);
      for (const k of before) this.replaced.set(k, this.now() + SESSION_MS);
      this.dropSessionsOf(keyOf(user.id));
      for (const [k, until] of this.replaced) if (until <= this.now()) this.replaced.delete(k);
      const sid = randomBytes(32).toString('base64url');
      this.sessions.set(sha256(sid), { user: keyOf(user.id), expiresAt: this.now() + SESSION_MS });
      await this.saveUsers();
      await this.saveSessions();
      await this.audit(user.id, 'login', { from, ...(before.length ? { replaced: before.length } : {}) });
      return { sid, user: toPublic(user) };
    });
  }

  logout(sid: string) {
    return this.serialize(async () => {
      const key = sha256(sid);
      const s = this.sessions.get(key);
      if (!s) return;
      this.sessions.delete(key);
      this.onSessionsDropped?.([key]);
      await this.saveSessions();
      await this.audit(this.users.get(s.user)?.id ?? s.user, 'logout');
    });
  }

  // 같은 아이디로 다른 곳에서 로그인해서 끊긴 세션인지
  wasReplaced(sid: string | undefined): boolean {
    return !!sid && (this.replaced.get(sha256(sid)) ?? 0) > this.now();
  }

  // 알림 스트림을 세션별로 묶을 때 쓰는 열쇠 (세션 ID는 해시로만 다룬다)
  static sessionKey(sid: string): string {
    return sha256(sid);
  }

  // 세션이 살아 있고 회원이 사용 중일 때만 회원을 돌려준다
  userForSession(sid: string | undefined): PublicUser | null {
    if (!sid) return null;
    const s = this.sessions.get(sha256(sid));
    if (!s || s.expiresAt <= this.now()) return null;
    const user = this.users.get(s.user);
    if (!user || user.status !== 'active') return null;
    return toPublic(user);
  }

  // 자기 비밀번호를 바꾼다. 첫 접속(임시 비밀번호)이면 이 단계를 마쳐야 다른 기능을 쓸 수 있다
  changePassword(sid: string, current: string, next: string) {
    return this.serialize(async () => {
      const s = this.sessions.get(sha256(sid));
      const user = s && this.users.get(s.user);
      if (!user) throw new HttpError(401, 'LOGIN_REQUIRED', '로그인이 필요합니다.');
      if (!(await verifyPassword(String(current ?? ''), user.password))) {
        throw new HttpError(400, 'WRONG_PASSWORD', '지금 비밀번호가 맞지 않습니다.');
      }
      checkNewPassword(next);
      if (current === next) throw new HttpError(400, 'SAME_PASSWORD', '새 비밀번호는 지금 비밀번호와 달라야 합니다.');
      user.password = await hashPassword(next);
      user.mustChange = false;
      user.tempExpiresAt = undefined;
      this.dropSessionsOf(keyOf(user.id), sha256(sid)); // 다른 곳에 남은 로그인은 끊는다
      await this.saveUsers();
      await this.saveSessions();
      await this.audit(user.id, 'password-change');
    });
  }

  list(): PublicUser[] {
    return [...this.users.values()].map(toPublic).sort((a, b) => (a.role === 'master' ? -1 : b.role === 'master' ? 1 : a.id.localeCompare(b.id)));
  }

  // 회원을 만들고 임시 비밀번호를 돌려준다. 임시 비밀번호는 이때 한 번만 알 수 있다
  create(actor: string, input: { id: string; name: string; role: Role; memo?: string }) {
    return this.serialize(async () => {
      const id = String(input.id ?? '').trim();
      if (!ID_PATTERN.test(id)) throw new HttpError(400, 'BAD_ID', '아이디는 영문·숫자·. _ - 로 2~32자여야 합니다.');
      if (this.users.has(keyOf(id))) throw new HttpError(409, 'ID_TAKEN', '이미 있는 아이디입니다.');
      const name = String(input.name ?? '').trim();
      if (!name || name.length > 40) throw new HttpError(400, 'BAD_NAME', '성명을 1~40자로 넣으세요.');
      if (input.role !== 'editor' && input.role !== 'viewer') throw new HttpError(400, 'BAD_ROLE', '권한은 편집자 또는 열람자여야 합니다.');
      const temp = makeTempPassword();
      const user: StoredUser = {
        id, name, role: input.role, status: 'active', password: await hashPassword(temp), mustChange: true,
        tempExpiresAt: this.now() + TEMP_PASSWORD_MS, memo: String(input.memo ?? '').slice(0, 200) || undefined,
        createdAt: this.now(),
      };
      this.users.set(keyOf(id), user);
      const hadRequest = this.requests.delete(keyOf(id)); // 같은 아이디의 등록 요청은 이제 쓸모없다
      await this.saveUsers();
      await this.audit(actor, 'user-create', { target: id, role: user.role });
      if (hadRequest) this.onRequests?.(this.listRequests().length);
      return { user: toPublic(user), tempPassword: temp };
    });
  }

  private liveRequest(id: string): StoredRequest | undefined {
    const r = this.requests.get(keyOf(id));
    return r && r.at + REQUEST_MS > this.now() ? r : undefined;
  }

  listRequests(): PublicRequest[] {
    return [...this.requests.values()].filter((r) => this.liveRequest(r.id))
      .map(({ id, name, memo, from, at }) => ({ id, name, memo, from, at })).sort((a, b) => a.at - b.at);
  }

  // 회원 등록 요청 (로그인하지 않은 사람이 회원 출입구에서 부른다, H39)
  request(input: { id: string; name: string; memo?: string; password: string }, from: string) {
    return this.serialize(async () => {
      if (this.needsSetup()) throw new HttpError(409, 'NOT_READY', '아직 준비 중입니다. 마스터가 먼저 설정해야 합니다.');
      const id = String(input.id ?? '').trim();
      if (!ID_PATTERN.test(id)) throw new HttpError(400, 'BAD_ID', '아이디는 영문·숫자·. _ - 로 2~32자여야 합니다.');
      const name = String(input.name ?? '').trim();
      if (!name || name.length > 40) throw new HttpError(400, 'BAD_NAME', '성명을 1~40자로 넣으세요.');
      checkNewPassword(input.password);
      if (this.users.has(keyOf(id)) || this.liveRequest(id)) throw new HttpError(409, 'ID_TAKEN', '이미 쓰고 있거나 요청된 아이디입니다. 다른 아이디를 넣으세요.');
      for (const [k, r] of this.requests) if (!this.liveRequest(r.id)) this.requests.delete(k);
      if (this.requests.size >= MAX_REQUESTS) throw new HttpError(429, 'TOO_MANY_REQUESTS', '기다리는 등록 요청이 많아 지금은 받을 수 없습니다. 마스터에게 직접 알려 주세요.');
      this.requests.set(keyOf(id), {
        id, name, memo: String(input.memo ?? '').trim().slice(0, 200) || undefined,
        password: await hashPassword(input.password), from, at: this.now(),
      });
      await this.saveUsers();
      await this.audit(id, 'member-request', { from });
      this.onRequests?.(this.requests.size);
    });
  }

  // 승인: 요청한 사람이 정한 비밀번호 그대로 회원이 된다
  approveRequest(actor: string, id: string, role: Role) {
    return this.serialize(async () => {
      const r = this.liveRequest(id);
      if (!r) throw new HttpError(404, 'NO_REQUEST', '없는 등록 요청입니다. 이미 처리했거나 기한(14일)이 지났습니다.');
      if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'BAD_ROLE', '권한은 편집자 또는 열람자여야 합니다.');
      const user: StoredUser = { id: r.id, name: r.name, role, status: 'active', password: r.password, mustChange: false, memo: r.memo, createdAt: this.now() };
      this.users.set(keyOf(r.id), user);
      this.requests.delete(keyOf(r.id));
      await this.saveUsers();
      await this.audit(actor, 'request-approve', { target: r.id, role });
      this.onRequests?.(this.listRequests().length);
      return toPublic(user);
    });
  }

  rejectRequest(actor: string, id: string) {
    return this.serialize(async () => {
      if (!this.requests.delete(keyOf(id))) throw new HttpError(404, 'NO_REQUEST', '없는 등록 요청입니다. 이미 처리했거나 기한(14일)이 지났습니다.');
      await this.saveUsers();
      await this.audit(actor, 'request-reject', { target: id });
      this.onRequests?.(this.listRequests().length);
    });
  }

  update(actor: string, id: string, patch: { name?: string; role?: Role; memo?: string; status?: 'active' | 'disabled' }) {
    return this.serialize(async () => {
      const user = this.findOr404(id);
      const isMaster = keyOf(user.id) === keyOf(MASTER_ID);
      if (patch.name !== undefined) {
        const name = String(patch.name).trim();
        if (!name || name.length > 40) throw new HttpError(400, 'BAD_NAME', '성명을 1~40자로 넣으세요.');
        user.name = name;
      }
      if (patch.memo !== undefined) user.memo = String(patch.memo).slice(0, 200) || undefined;
      if (patch.role !== undefined && patch.role !== user.role) {
        if (isMaster) throw new HttpError(400, 'MASTER_FIXED', '마스터의 권한은 바꿀 수 없습니다.');
        if (patch.role !== 'editor' && patch.role !== 'viewer') throw new HttpError(400, 'BAD_ROLE', '권한은 편집자 또는 열람자여야 합니다.');
        user.role = patch.role;
      }
      let dropped = false;
      if (patch.status !== undefined && patch.status !== user.status) {
        if (isMaster) throw new HttpError(400, 'MASTER_FIXED', '마스터는 사용 중지할 수 없습니다.');
        if (patch.status !== 'active' && patch.status !== 'disabled') throw new HttpError(400, 'BAD_STATUS', '상태 값이 올바르지 않습니다.');
        user.status = patch.status;
        if (user.status === 'disabled') dropped = this.dropSessionsOf(keyOf(user.id));
      }
      await this.saveUsers();
      if (dropped) await this.saveSessions();
      await this.audit(actor, 'user-update', { target: user.id, changed: Object.keys(patch) });
      return toPublic(user);
    });
  }

  // 새 임시 비밀번호를 만들고 그 회원의 로그인을 모두 끊는다
  resetPassword(actor: string, id: string) {
    return this.serialize(async () => {
      const user = this.findOr404(id);
      if (keyOf(user.id) === keyOf(MASTER_ID)) throw new HttpError(400, 'MASTER_FIXED', '마스터 비밀번호는 여기서 초기화할 수 없습니다.');
      const temp = makeTempPassword();
      user.password = await hashPassword(temp);
      user.mustChange = true;
      user.tempExpiresAt = this.now() + TEMP_PASSWORD_MS;
      this.unlock(user.id);
      this.dropSessionsOf(keyOf(user.id));
      await this.saveUsers();
      await this.saveSessions();
      await this.audit(actor, 'password-reset', { target: user.id });
      return { user: toPublic(user), tempPassword: temp };
    });
  }

  remove(actor: string, id: string) {
    return this.serialize(async () => {
      const user = this.findOr404(id);
      if (keyOf(user.id) === keyOf(MASTER_ID)) throw new HttpError(400, 'MASTER_FIXED', '마스터는 삭제할 수 없습니다.');
      this.users.delete(keyOf(user.id));
      this.dropSessionsOf(keyOf(user.id));
      await this.saveUsers();
      await this.saveSessions();
      await this.audit(actor, 'user-delete', { target: user.id });
    });
  }
}
