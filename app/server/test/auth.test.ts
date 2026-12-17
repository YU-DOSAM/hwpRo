// 회원·비밀번호·세션 모듈: 해시, 로그인, 잠금, 임시 비밀번호와 첫 접속 변경, 마스터 보호, 즉시 차단, 감사 로그
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Auth, hashPassword, makeTempPassword, MASTER_ID, verifyPassword } from '../src/auth.ts';
import type { Config } from '../src/config.ts';
import { tempConfig } from './helpers.ts';

let config: Config;
let clock = 1_800_000_000_000;
let auth: Auth;
const MASTER_PW = 'master-pass-1';

beforeEach(async () => {
  config = tempConfig();
  clock = 1_800_000_000_000;
  auth = new Auth(config, () => clock);
  await auth.init();
});

async function withMaster() {
  await auth.setupMaster(MASTER_PW);
  return (await auth.login('Master', MASTER_PW)).sid;
}

describe('비밀번호 해시', () => {
  it('같은 비밀번호도 매번 다른 해시가 되고, 원문은 남지 않는다', async () => {
    const a = await hashPassword('secret-123');
    const b = await hashPassword('secret-123');
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret-123');
    expect(await verifyPassword('secret-123', a)).toBe(true);
    expect(await verifyPassword('secret-124', a)).toBe(false);
  });
  it('임시 비밀번호는 헷갈리는 글자(0 O 1 l I)를 쓰지 않는다', () => {
    for (let i = 0; i < 50; i++) expect(makeTempPassword()).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{10}$/);
  });
});

describe('마스터 첫 설정', () => {
  it('처음에는 설정이 필요하고, 한 번만 할 수 있다', async () => {
    expect(auth.needsSetup()).toBe(true);
    await auth.setupMaster(MASTER_PW);
    expect(auth.needsSetup()).toBe(false);
    await expect(auth.setupMaster('another-pass')).rejects.toMatchObject({ code: 'ALREADY_SET_UP' });
  });
  it('8자보다 짧은 비밀번호는 거부한다', async () => {
    await expect(auth.setupMaster('short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
  });
  it('아이디는 대소문자를 가리지 않는다 (master로도 로그인)', async () => {
    await auth.setupMaster(MASTER_PW);
    expect((await auth.login('master', MASTER_PW)).user.role).toBe('master');
  });
});

describe('로그인', () => {
  it('없는 아이디와 틀린 비밀번호는 같은 오류다', async () => {
    await auth.setupMaster(MASTER_PW);
    const a = await auth.login('nobody', 'x').catch((e) => e);
    const b = await auth.login('Master', 'wrong-pass').catch((e) => e);
    expect(a.code).toBe('INVALID_LOGIN');
    expect(b.code).toBe('INVALID_LOGIN');
    expect(a.message).toBe(b.message);
  });
  it('5번 틀리면 5분 잠기고, 그동안은 맞는 비밀번호도 안 되며, 5분 뒤에는 된다', async () => {
    await auth.setupMaster(MASTER_PW);
    for (let i = 0; i < 5; i++) await auth.login('Master', 'wrong-pass').catch(() => {});
    await expect(auth.login('Master', MASTER_PW)).rejects.toMatchObject({ code: 'LOCKED' });
    clock += 5 * 60 * 1000 + 1;
    expect((await auth.login('Master', MASTER_PW)).user.id).toBe(MASTER_ID);
  });
  it('잠금은 아이디+곳(IP) 단위: 한 곳에서 5번 틀려도 다른 곳의 같은 아이디, 그곳의 다른 아이디는 그대로 들어온다', async () => {
    await auth.setupMaster(MASTER_PW);
    const { tempPassword } = await auth.create('Master', { id: 'kim', name: '김철수', role: 'editor' });
    for (let i = 0; i < 5; i++) await auth.login('kim', 'wrong-pass', '203.0.113.9').catch(() => {});
    await expect(auth.login('kim', tempPassword, '203.0.113.9')).rejects.toMatchObject({ code: 'LOCKED' });
    expect((await auth.login('kim', tempPassword, '192.168.0.20')).user.id).toBe('kim');
    expect((await auth.login('Master', MASTER_PW, '203.0.113.9')).user.id).toBe(MASTER_ID);
    // 초기화하면 모든 곳의 잠금이 풀린다
    const { tempPassword: next } = await auth.resetPassword('Master', 'kim');
    expect((await auth.login('kim', next, '203.0.113.9')).user.id).toBe('kim');
  });
  it('세션은 7일 뒤 끝나고, 로그아웃하면 바로 끝난다', async () => {
    const sid = await withMaster();
    expect(auth.userForSession(sid)?.id).toBe(MASTER_ID);
    await auth.logout(sid);
    expect(auth.userForSession(sid)).toBeNull();
    const sid2 = (await auth.login('Master', MASTER_PW)).sid;
    clock += 7 * 24 * 60 * 60 * 1000 + 1;
    expect(auth.userForSession(sid2)).toBeNull();
  });
  it('서버를 다시 켜도 로그인이 유지된다 (세션 파일), 파일에는 세션 ID 원문이 없다', async () => {
    const sid = await withMaster();
    const again = new Auth(config, () => clock);
    await again.init();
    expect(again.userForSession(sid)?.id).toBe(MASTER_ID);
    expect(readFileSync(config.sessionsFile, 'utf8')).not.toContain(sid);
  });
});

describe('회원 추가와 첫 접속', () => {
  it('회원을 만들면 임시 비밀번호를 한 번 주고, 첫 접속 뒤 비밀번호를 바꿔야 한다', async () => {
    await withMaster();
    const { user, tempPassword } = await auth.create('Master', { id: 'kim', name: '김철수', role: 'editor' });
    expect(user.mustChange).toBe(true);
    expect(readFileSync(config.usersFile, 'utf8')).not.toContain(tempPassword);
    const { sid } = await auth.login('kim', tempPassword);
    expect(auth.userForSession(sid)?.mustChange).toBe(true);
    await expect(auth.changePassword(sid, tempPassword, tempPassword)).rejects.toMatchObject({ code: 'SAME_PASSWORD' });
    await expect(auth.changePassword(sid, tempPassword, 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
    await expect(auth.changePassword(sid, 'wrong-temp', 'new-pass-123')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    await auth.changePassword(sid, tempPassword, 'new-pass-123');
    expect(auth.userForSession(sid)?.mustChange).toBe(false);
    await expect(auth.login('kim', tempPassword)).rejects.toMatchObject({ code: 'INVALID_LOGIN' });
    expect((await auth.login('kim', 'new-pass-123')).user.name).toBe('김철수');
  });
  it('임시 비밀번호는 7일이 지나면 쓸 수 없다', async () => {
    await withMaster();
    const { tempPassword } = await auth.create('Master', { id: 'lee', name: '이영희', role: 'viewer' });
    clock += 7 * 24 * 60 * 60 * 1000 + 1;
    await expect(auth.login('lee', tempPassword)).rejects.toMatchObject({ code: 'TEMP_EXPIRED' });
  });
  it('아이디 형식, 중복(대소문자 무시), 권한 값을 검사한다', async () => {
    await withMaster();
    await auth.create('Master', { id: 'park', name: '박', role: 'editor' });
    await expect(auth.create('Master', { id: 'PARK', name: '박2', role: 'editor' })).rejects.toMatchObject({ code: 'ID_TAKEN' });
    await expect(auth.create('Master', { id: 'master', name: 'x', role: 'editor' })).rejects.toMatchObject({ code: 'ID_TAKEN' });
    await expect(auth.create('Master', { id: '한글아이디', name: 'x', role: 'editor' })).rejects.toMatchObject({ code: 'BAD_ID' });
    await expect(auth.create('Master', { id: 'ok-id', name: 'x', role: 'master' as never })).rejects.toMatchObject({ code: 'BAD_ROLE' });
    await expect(auth.create('Master', { id: 'ok-id', name: '', role: 'viewer' })).rejects.toMatchObject({ code: 'BAD_NAME' });
  });
});

describe('회원 관리와 즉시 차단', () => {
  it('사용 중지·비밀번호 초기화·삭제하면 그 회원의 기존 로그인이 바로 끊긴다', async () => {
    await withMaster();
    for (const [id, action] of [['a1', 'disable'], ['a2', 'reset'], ['a3', 'delete']] as const) {
      const { tempPassword } = await auth.create('Master', { id, name: id, role: 'editor' });
      const { sid } = await auth.login(id, tempPassword);
      await auth.changePassword(sid, tempPassword, 'pass-for-' + id);
      expect(auth.userForSession(sid)).not.toBeNull();
      if (action === 'disable') await auth.update('Master', id, { status: 'disabled' });
      if (action === 'reset') await auth.resetPassword('Master', id);
      if (action === 'delete') await auth.remove('Master', id);
      expect(auth.userForSession(sid), `${action} 뒤`).toBeNull();
    }
    await expect(auth.login('a1', 'pass-for-a1')).rejects.toMatchObject({ code: 'DISABLED' });
  });
  it('마스터는 삭제·사용 중지·강등·비밀번호 초기화할 수 없다', async () => {
    await withMaster();
    await expect(auth.remove('Master', 'Master')).rejects.toMatchObject({ code: 'MASTER_FIXED' });
    await expect(auth.update('Master', 'master', { status: 'disabled' })).rejects.toMatchObject({ code: 'MASTER_FIXED' });
    await expect(auth.update('Master', 'Master', { role: 'viewer' })).rejects.toMatchObject({ code: 'MASTER_FIXED' });
    await expect(auth.resetPassword('Master', 'Master')).rejects.toMatchObject({ code: 'MASTER_FIXED' });
  });
  it('권한·성명·메모를 바꿀 수 있다', async () => {
    await withMaster();
    await auth.create('Master', { id: 'choi', name: '최', role: 'viewer' });
    const u = await auth.update('Master', 'CHOI', { role: 'editor', name: '최민수', memo: '기획팀' });
    expect(u).toMatchObject({ id: 'choi', role: 'editor', name: '최민수', memo: '기획팀' });
  });
  it('동시에 들어온 회원 추가가 섞이지 않는다', async () => {
    await withMaster();
    await Promise.all(Array.from({ length: 10 }, (_, i) => auth.create('Master', { id: `u${i}`, name: `회원${i}`, role: 'viewer' })));
    const again = new Auth(config, () => clock);
    await again.init();
    expect(again.list().length).toBe(11);
  });
});

describe('마스터 비밀번호 재설정 (마스터 PC 명령)', () => {
  it('회원은 그대로 두고, 옛 비밀번호와 마스터의 기존 로그인을 끊고, 잠금을 푼다', async () => {
    const sid = await withMaster();
    const { tempPassword } = await auth.create('Master', { id: 'kim', name: '김철수', role: 'editor' });
    const member = (await auth.login('kim', tempPassword)).sid;
    for (let i = 0; i < 5; i++) await auth.login('Master', 'wrong-pass').catch(() => {});
    await expect(auth.login('Master', MASTER_PW)).rejects.toMatchObject({ code: 'LOCKED' });

    await auth.resetMasterPassword('new-master-pass');
    expect(auth.userForSession(sid)).toBeNull();
    expect(auth.userForSession(member)?.id).toBe('kim');
    await expect(auth.login('Master', MASTER_PW)).rejects.toMatchObject({ code: 'INVALID_LOGIN' });
    expect((await auth.login('Master', 'new-master-pass')).user.role).toBe('master');
    expect(auth.list().map((u) => u.id)).toEqual(expect.arrayContaining(['Master', 'kim']));

    const again = new Auth(config, () => clock);
    await again.init();
    expect((await again.login('master', 'new-master-pass')).user.id).toBe(MASTER_ID);
    const log = readFileSync(config.auditFile, 'utf8');
    expect(log).toContain('"action":"master-reset"');
    expect(log).not.toContain('new-master-pass');
  });
  it('마스터가 아직 없거나 비밀번호가 짧으면 거절한다', async () => {
    await expect(auth.resetMasterPassword('new-master-pass')).rejects.toMatchObject({ code: 'NO_MASTER' });
    await auth.setupMaster(MASTER_PW);
    await expect(auth.resetMasterPassword('short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
  });
});

describe('감사 로그', () => {
  it('로그인·회원 관리 사건이 남고 비밀번호는 남지 않는다', async () => {
    await withMaster();
    const { tempPassword } = await auth.create('Master', { id: 'jung', name: '정', role: 'editor' });
    await auth.login('jung', 'wrong-pass').catch(() => {});
    await auth.resetPassword('Master', 'jung');
    await auth.remove('Master', 'jung');
    const log = readFileSync(config.auditFile, 'utf8');
    for (const action of ['setup', 'login', 'user-create', 'login-fail', 'password-reset', 'user-delete']) expect(log).toContain(`"action":"${action}"`);
    expect(log).not.toContain(MASTER_PW);
    expect(log).not.toContain(tempPassword);
  });
});
