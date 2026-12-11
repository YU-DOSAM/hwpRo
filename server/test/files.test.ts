// 문서 목록·읽기와 안전한 쓰기(충돌 감지, 검증, 백업, 원자적 교체, 잘린 파일 감지)를 확인한다
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { loadEngine } from '../src/engine.ts';
import { DocStore, etagOf, inspect } from '../src/files.ts';
import { fixture, tempConfig } from './helpers.ts';

let config: Config;
let store: DocStore;
const FILE = 'footnote-01.hwp';
const TRACKED = 'issue5169_viewtext_changetracking.hwp'; // 한/글 변경 추적이 켜진 문서
const TRACKED_X = 'issue5169_changetracking.hwpx'; // 같은 문서를 한/글이 변경 기록째 HWPX 로 저장한 것
const onDisk = () => new Uint8Array(readFileSync(join(config.docsRoot, FILE)));

// 엔진으로 문서를 열어 셋째 문단("개념") 앞에 글자를 넣고 HWP로 내보낸다. 첫 문단은 길이가 0이라 넣은 글자가 쪽 텍스트에 나오지 않는다
function edited(bytes: Uint8Array, text = 'hwpRo '): Uint8Array {
  const doc = new (loadEngine().HwpDocument)(bytes);
  doc.insertText(0, 2, 0, text);
  const out = doc.exportHwp();
  doc.free();
  return out;
}

beforeEach(async () => {
  config = tempConfig({ keepBackups: 3 });
  store = new DocStore(config);
  await store.init();
});

describe('목록', () => {
  it('폴더가 먼저, 문서만 보이고 숨김 파일과 다른 확장자는 빠진다', async () => {
    const entries = await store.list('');
    expect(entries.map((e) => `${e.kind}:${e.name}`)).toEqual(['dir:하위 폴더', 'file:footnote-01.hwp']);
  });
  it('문서에는 크기와 고친 때가 붙는다(목록의 \'3일 전\'), 폴더에는 없다', async () => {
    const entries = await store.list('');
    const file = entries.find((e) => e.kind === 'file')!;
    expect(file.size).toBeGreaterThan(1000);
    expect(Math.abs(Date.now() - file.mtime!)).toBeLessThan(365 * 86_400_000 * 50);
    expect(entries.find((e) => e.kind === 'dir')!.mtime).toBeUndefined();
  });
  it('하위 폴더 목록의 경로는 루트 기준이다', async () => {
    expect((await store.list('하위 폴더'))[0].path).toBe('하위 폴더/긴 문서 이름 SO-SUEOP.hwpx');
  });
});

describe('목록에서 지우기 (휴지통으로 옮김)', () => {
  it('파일을 휴지통 폴더로 옮기고 목록에서 빠진다. 내용은 그대로다', async () => {
    const before = onDisk();
    const to = await store.trash(FILE);
    expect(to.startsWith(config.trashDir)).toBe(true);
    expect(to.endsWith(` ${FILE}`)).toBe(true);
    expect(new Uint8Array(readFileSync(to))).toEqual(before);
    expect(existsSync(join(config.docsRoot, FILE))).toBe(false);
    expect((await store.list('')).map((e) => e.name)).toEqual(['하위 폴더']);
  });
  it('하위 폴더의 문서도 지울 수 있다', async () => {
    await store.trash('하위 폴더/긴 문서 이름 SO-SUEOP.hwpx');
    expect(await store.list('하위 폴더')).toEqual([]);
  });
  it('같은 이름으로 다시 가져온 작은 문서가 잘린 파일로 오인되지 않는다 (크기·쪽 수 기록도 지움)', async () => {
    await store.read(FILE);
    await store.trash(FILE);
    writeFileSync(join(config.docsRoot, FILE), readFileSync(fixture('hwp-img-001.hwp')));
    expect((await store.read(FILE)).suspect).toBeNull();
    const again = new DocStore(config);
    await again.init();
    expect((await again.read(FILE)).suspect).toBeNull();
  });
  it('폴더, 문서가 아닌 파일, 폴더 밖 경로, 없는 파일은 거부한다', async () => {
    await expect(store.trash('하위 폴더')).rejects.toMatchObject({ status: 400 });
    await expect(store.trash('memo.txt')).rejects.toMatchObject({ status: 400 });
    await expect(store.trash('../state.hwp')).rejects.toMatchObject({ status: 400 });
    await expect(store.trash('없는 문서.hwp')).rejects.toMatchObject({ status: 404 });
    expect(existsSync(join(config.docsRoot, 'memo.txt'))).toBe(true);
  });
});

describe('읽기', () => {
  it('바이트, ETag, 쪽 수를 돌려준다', async () => {
    const doc = await store.read(FILE);
    expect(doc.pages).toBe(6);
    expect(doc.etag).toBe(etagOf(onDisk()));
    expect(doc.suspect).toBeNull();
  });
  it('열 수 없는 문서는 422', async () => {
    writeFileSync(join(config.docsRoot, 'broken.hwp'), 'not a hwp');
    await expect(store.read('broken.hwp')).rejects.toMatchObject({ status: 422 });
  });
  it('지난번보다 절반 넘게 줄어든 파일은 잘린 파일로 의심한다', async () => {
    await store.read(FILE);
    const full = onDisk();
    writeFileSync(join(config.docsRoot, FILE), full.slice(0, full.length / 2));
    const doc = await store.read(FILE);
    expect(doc.suspect).toMatchObject({ before: { pages: 6 }, now: { pages: 1 } });
  });
  it('처음 여는 파일도 HWP 안 목차보다 짧으면 잘린 파일로 의심한다 (지난번 기록 없음)', async () => {
    const full = onDisk();
    writeFileSync(join(config.docsRoot, FILE), full.slice(0, full.length / 2));
    const doc = await store.read(FILE);
    expect(doc.suspect).toMatchObject({ before: null, now: { pages: 1 }, cut: true });
  });
  it('변경 추적 문서(HWP·HWPX)는 tracked 로 알리고, 보통 문서는 아니다', async () => {
    for (const name of [TRACKED, TRACKED_X]) {
      writeFileSync(join(config.docsRoot, name), readFileSync(fixture(name)));
      expect((await store.read(name)).tracked).toBe(true);
    }
    expect((await store.read(FILE)).tracked).toBe(false);
  });
  // 변경 추적만 켜 두고 기록은 없는 문서는 막지 않고 알리기만 한다 (사용자 결정 2026-12-11)
  it('변경 추적만 켜진 문서(HWP·HWPX)는 trackingOn, 기록이 든 문서·보통 문서는 아니다', async () => {
    for (const name of ['trackchange-on-norecord.hwp', 'trackchange-on-norecord.hwpx']) {
      writeFileSync(join(config.docsRoot, name), readFileSync(fixture(name)));
      expect(await store.read(name)).toMatchObject({ tracked: false, trackingOn: true });
    }
    writeFileSync(join(config.docsRoot, TRACKED_X), readFileSync(fixture(TRACKED_X)));
    expect(await store.read(TRACKED_X)).toMatchObject({ tracked: true, trackingOn: false });
    expect((await store.read(FILE)).trackingOn).toBe(false);
  });
  it('온전한 파일을 처음 열면 의심하지 않는다', async () => {
    expect((await store.read(FILE)).suspect).toBeNull();
  });
  it('잘린 파일 의심은 서버를 다시 켜도 유지된다 (상태 파일)', async () => {
    await store.read(FILE);
    const full = onDisk();
    writeFileSync(join(config.docsRoot, FILE), full.slice(0, full.length / 2));
    const again = new DocStore(config);
    await again.init();
    expect((await again.read(FILE)).suspect).not.toBeNull();
  });
});

describe('가져오기', () => {
  it('문서 폴더 맨 위에 복사하고, 같은 이름이면 (2)를 붙이며 덮어쓰지 않는다', async () => {
    const bytes = new Uint8Array(readFileSync(fixture('hwp-img-001.hwp')));
    expect(await store.import('그림 문서.hwp', bytes)).toBe('그림 문서.hwp');
    expect(await store.import('그림 문서.hwp', bytes)).toBe('그림 문서 (2).hwp');
    expect(await store.import(FILE, bytes)).toBe('footnote-01 (2).hwp');
    expect(onDisk()).not.toEqual(bytes);
  });
  it('지금 보는 폴더(dir)에 넣고 그 폴더 기준 경로를 돌려준다. 문서 폴더 밖은 막는다 (사용자 보고 2026-11-27: 공유 폴더에서 가져와도 맨 위로 갔다)', async () => {
    const bytes = new Uint8Array(readFileSync(fixture('hwp-img-001.hwp')));
    mkdirSync(join(config.docsRoot, '공유'), { recursive: true });
    expect(await store.import('넣을 문서.hwp', bytes, '공유')).toBe('공유/넣을 문서.hwp');
    expect(existsSync(join(config.docsRoot, '공유', '넣을 문서.hwp'))).toBe(true);
    expect(existsSync(join(config.docsRoot, '넣을 문서.hwp'))).toBe(false);
    await expect(store.import('밖.hwp', bytes, '..')).rejects.toBeDefined();
    await expect(store.import('없는.hwp', bytes, '없는 폴더')).rejects.toBeDefined();
  });
  it('경로가 붙은 이름은 파일 이름만 쓴다', async () => {
    const bytes = new Uint8Array(readFileSync(fixture('hwp-img-001.hwp')));
    expect(await store.import('C:\\Users\\me\\..\\a.hwp', bytes)).toBe('a.hwp');
    expect(await store.import('../../b.hwp', bytes)).toBe('b.hwp');
  });
  it.each([['문서가 아닌 확장자', 'memo.txt'], ['숨김 파일', '.x.hwp'], ['금지 문자', 'a?.hwp'], ['빈 이름', '']])('%s → 400', async (_n, name) => {
    await expect(store.import(name, new Uint8Array(readFileSync(fixture('hwp-img-001.hwp'))))).rejects.toMatchObject({ status: 400 });
  });
  it('열 수 없는 문서는 422이고 파일이 생기지 않는다', async () => {
    await expect(store.import('깨진.hwp', new TextEncoder().encode('garbage'))).rejects.toMatchObject({ status: 422 });
    expect(existsSync(join(config.docsRoot, '깨진.hwp'))).toBe(false);
  });
});

describe('쓰기', () => {
  it('If-Match가 없으면 428', async () => {
    await expect(store.write(FILE, edited(onDisk()), {})).rejects.toMatchObject({ status: 428 });
  });

  it('ETag가 다르면 409이고 파일은 그대로다', async () => {
    const before = onDisk();
    await expect(store.write(FILE, edited(before), { ifMatch: '"other"' })).rejects.toMatchObject({ status: 409 });
    expect(onDisk()).toEqual(before);
  });

  it.each([TRACKED, TRACKED_X])('변경 추적 문서는 덮어쓰기·확인으로도 저장하지 않는다 (403, 파일 그대로): %s', async (name) => {
    const before = new Uint8Array(readFileSync(fixture(name)));
    writeFileSync(join(config.docsRoot, name), before);
    const doc = new (loadEngine().HwpDocument)(before);
    const out = name.endsWith('.hwpx') ? doc.exportHwpx() : doc.exportHwp();
    doc.free();
    await expect(store.write(name, out, { ifMatch: etagOf(before) })).rejects.toMatchObject({ status: 403, code: 'TRACKED' });
    await expect(store.write(name, out, { force: true, confirm: true })).rejects.toMatchObject({ status: 403, code: 'TRACKED' });
    expect(new Uint8Array(readFileSync(join(config.docsRoot, name)))).toEqual(before);
  });

  it('정상 저장: 내용이 바뀌고, 새 ETag를 돌려주고, 백업이 생긴다', async () => {
    const before = onDisk();
    const next = edited(before);
    const saved = await store.write(FILE, next, { ifMatch: etagOf(before) });
    expect(onDisk()).toEqual(next);
    expect(saved.etag).toBe(etagOf(next));
    const backups = readdirSync(join(config.backupDir, FILE));
    expect(backups).toHaveLength(1);
    expect(new Uint8Array(readFileSync(join(config.backupDir, FILE, backups[0])))).toEqual(before);
  });

  it('백업은 파일마다 정해진 개수만 남는다', async () => {
    for (let i = 0; i < 5; i++) {
      const cur = onDisk();
      await store.write(FILE, edited(cur, `${i}`), { ifMatch: etagOf(cur) });
    }
    expect(readdirSync(join(config.backupDir, FILE))).toHaveLength(3);
  });

  it('올바른 문서가 아니면 422이고 파일은 그대로다', async () => {
    const before = onDisk();
    await expect(store.write(FILE, new TextEncoder().encode('garbage'), { ifMatch: etagOf(before) })).rejects.toMatchObject({ status: 422, code: 'INVALID_DOCUMENT' });
    expect(onDisk()).toEqual(before);
  });

  it('쪽 수가 절반 넘게 줄면 422 PAGE_DROP, 확인하면 저장된다', async () => {
    const before = onDisk();
    const onePage = new Uint8Array(readFileSync(fixture('hwp-img-001.hwp')));
    await expect(store.write(FILE, onePage, { ifMatch: etagOf(before) })).rejects.toMatchObject({ code: 'PAGE_DROP' });
    expect(onDisk()).toEqual(before);
    await store.write(FILE, onePage, { ifMatch: etagOf(before), confirm: true });
    expect(onDisk()).toEqual(onePage);
  });

  // HWP3 문서의 개체 자리표(U+FFFC)는 HWP로 저장하면 실제 컨트롤로 바뀌어 글자로는 사라진다. 개체 손실이 아니다
  it('HWP3 문서(SO-SUEOP.hwp)를 HWP로 저장해도 개체 손실로 막지 않는다', async () => {
    const name = 'SO-SUEOP.hwp';
    writeFileSync(join(config.docsRoot, name), readFileSync(fixture(name)));
    const original = new Uint8Array(readFileSync(join(config.docsRoot, name)));
    const doc = new (loadEngine().HwpDocument)(original);
    const exported = doc.exportHwp();
    doc.free();
    expect(inspect(exported)?.objects).toBe(inspect(original)?.objects);
    await store.write(name, exported, { ifMatch: etagOf(original) });
  });

  it('저장하면 개체가 사라지는 경우 422 OBJECT_DROP, 확인하면 저장된다 (표 하나를 지운 저장본)', async () => {
    const name = 'SO-SUEOP.hwp';
    writeFileSync(join(config.docsRoot, name), readFileSync(fixture(name)));
    const original = new Uint8Array(readFileSync(join(config.docsRoot, name)));
    const doc = new (loadEngine().HwpDocument)(original);
    expect(JSON.parse(doc.deleteTableControl(0, 18, 2)).ok).toBe(true);
    const exported = doc.exportHwp();
    doc.free();
    expect(inspect(exported)?.objects).toBe(inspect(original)!.objects - 1);
    await expect(store.write(name, exported, { ifMatch: etagOf(original) })).rejects.toMatchObject({ code: 'OBJECT_DROP' });
    await store.write(name, exported, { ifMatch: etagOf(original), confirm: true });
  });

  it('개체 합계가 같아도 한 종류가 줄면 422 OBJECT_DROP (표 하나를 지우고 그림 하나를 넣은 저장본)', async () => {
    // 문서 첫 문단에 붙이다 단 정의·쪽 번호 위치가 빠지고 표·그림이 늘어 합계 검사를 지나간 일이 있었다 (2026-11-06)
    const name = 'SO-SUEOP.hwp';
    writeFileSync(join(config.docsRoot, name), readFileSync(fixture(name)));
    const original = new Uint8Array(readFileSync(join(config.docsRoot, name)));
    const doc = new (loadEngine().HwpDocument)(original);
    expect(JSON.parse(doc.deleteTableControl(0, 18, 2)).ok).toBe(true);
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    expect(JSON.parse(doc.insertPicture(0, 2, 0, '', png, 3000, 3000, 1, 1, 'png', '')).ok).toBe(true);
    const exported = doc.exportHwp();
    doc.free();
    expect(inspect(exported)?.objects).toBe(inspect(original)!.objects);
    await expect(store.write(name, exported, { ifMatch: etagOf(original) })).rejects.toMatchObject({ code: 'OBJECT_DROP', message: expect.stringContaining('표 1개') });
  });

  it('교체 직전에 실패해도 원본이 온전하고 임시 파일이 남지 않는다', async () => {
    const before = onDisk();
    store.beforeRename = () => { throw new Error('디스크 오류 흉내'); };
    await expect(store.write(FILE, edited(before), { ifMatch: etagOf(before) })).rejects.toMatchObject({ status: 500 });
    expect(onDisk()).toEqual(before);
    expect(readdirSync(config.docsRoot).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  // 한/글이 파일을 열고 있으면 자동 저장이 5초마다 다시 시도한다. 글에 임시 파일 이름이 들어가면 시도마다 알림이 새로 쌓인다
  it('파일이 잠겨 쓰지 못하면 다시 시도해도 같은 글(오류 코드만, 임시 파일 경로 없이)을 낸다', async () => {
    const before = onDisk();
    store.beforeRename = () => { throw Object.assign(new Error(`EPERM: operation not permitted, rename '${join(config.docsRoot, '.x.hwpro-1234abcd.tmp')}'`), { code: 'EPERM' }); };
    const fail = () => store.write(FILE, edited(before), { ifMatch: etagOf(before) }).then(() => '', (e: Error) => e.message);
    const [a, b] = [await fail(), await fail()];
    expect(a).toBe(b);
    expect(a).toContain('(EPERM)');
    expect(a).not.toContain('.tmp');
  });

  // 어느 요청이 먼저 잠금을 잡을지는 경로 확인(비동기)의 완료 순서에 달려 있다. 순서는 보지 않고 결과만 본다
  it('같은 파일에 동시에 들어온 저장은 하나씩 처리된다 (하나는 저장, 다른 하나는 409)', async () => {
    const before = onDisk();
    const a = edited(before, 'A');
    const b = edited(before, 'B');
    const results = await Promise.allSettled([
      store.write(FILE, a, { ifMatch: etagOf(before) }),
      store.write(FILE, b, { ifMatch: etagOf(before) }),
    ]);
    const won = results.findIndex((r) => r.status === 'fulfilled');
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(lost.reason).toMatchObject({ status: 409 });
    expect(onDisk()).toEqual(won === 0 ? a : b);
  });

  it('force면 ETag가 달라도 저장하고, 그때도 백업한다', async () => {
    const before = onDisk();
    await store.write(FILE, edited(before), { force: true });
    expect(existsSync(join(config.backupDir, FILE))).toBe(true);
  });

  it('저장 후 다시 열면 넣은 글자가 있다', async () => {
    const before = onDisk();
    await store.write(FILE, edited(before, '왕복확인 '), { ifMatch: etagOf(before) });
    const doc = new (loadEngine().HwpDocument)(onDisk());
    expect(doc.getPageText(0)).toContain('왕복확인');
    doc.free();
  });
});
