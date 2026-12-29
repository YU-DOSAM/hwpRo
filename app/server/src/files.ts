// 작업 폴더의 문서 목록·읽기·안전한 쓰기(검증 → 백업 → 임시 파일 교체)를 맡는다
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import type { Config } from './config.ts';
import { cfbTruncated, hwpTrackingOn, hwpTracksChanges } from './cfb.ts';
import { loadEngine } from './engine.ts';
import { hwpxTrackingOn, hwpxTracksChanges } from './hwpx.ts';
import { HttpError, isDocName, resolveInRoot } from './paths.ts';

// size·mtime: 문서의 크기(바이트)와 고친 때(ms). 목록에 '3일 전'으로 보인다
export interface Entry { name: string; path: string; kind: 'dir' | 'file'; size?: number; mtime?: number }
interface Known { size: number; pages: number }

const TRACKED_MESSAGE = '변경 추적이 켜진 문서라 보기만 됩니다. 지운 글은 빼고 최종본으로 보여 줍니다. 한/글에서 변경 추적을 끄고(변경 내용 적용) 저장한 뒤 다시 가져오세요.';
// 한/글 변경 추적 문서: HWP 는 저장본을 한/글이 열다 멈추고, HWPX 는 변경 기록이 사라진다 → 보기만. 엔진은 지운 글을 뺀 최종본을 보여 준다(패치 0052)
const tracksChanges = (bytes: Uint8Array) => hwpTracksChanges(bytes) || hwpxTracksChanges(bytes);
// 변경 추적만 켜 두고 기록은 없는 문서: 고칠 수 있지만 hwpRo 에서 고친 것은 변경 기록으로 남지 않는다고 알린다 (사용자 결정 2026-12-11)
const trackingOn = (bytes: Uint8Array) => hwpTrackingOn(bytes) || hwpxTrackingOn(bytes);

export const etagOf = (bytes: Uint8Array) => `"${createHash('sha256').update(bytes).digest('hex')}"`;

// 엔진으로 열어 쪽 수와 본문 문단의 컨트롤(표·그림·도형·머리말 등) 수, 그 종류별 수를 센다. 열리지 않으면 null
// 표 칸 안 개체는 세지 않는다(붙인 중첩 표를 되돌리기로 지울 때마다 확인을 묻게 된다)
// U+FFFC 글자 수로 세면 안 된다. HWP3의 개체 자리표라 HWP로 저장하면 정상적으로 사라지고, HWP5에는 아예 없다
export function inspect(bytes: Uint8Array): { pages: number; objects: number; kinds: Record<string, number> } | null {
  let doc;
  try {
    doc = new (loadEngine().HwpDocument)(bytes);
  } catch {
    return null;
  }
  try {
    let objects = 0;
    for (let s = 0; s < doc.getSectionCount(); s++) {
      for (let p = 0; p < doc.getParagraphCount(s); p++) {
        objects += JSON.parse(doc.getControlTextPositions(s, p)).length;
      }
    }
    const kinds: Record<string, number> = {};
    for (const c of JSON.parse(doc.getControls()) as { userDesc: string; ctrlId: string; list: number }[]) {
      if (c.list) continue;
      const k = c.userDesc || c.ctrlId;
      kinds[k] = (kinds[k] ?? 0) + 1;
    }
    return { pages: doc.pageCount(), objects, kinds };
  } finally {
    doc.free();
  }
}

const shrunk = (now: number, before: number) => now * 2 < before;

export class DocStore {
  private config: Config;
  private known = new Map<string, Known>();
  // 문서 키(문서 폴더 기준 경로) → 올리거나 새로 만든 편집자 아이디. 마스터가 넣은 문서는 없다(H34)
  private owners = new Map<string, string>();
  private locks = new Map<string, Promise<unknown>>();
  // 테스트에서 "교체 직전 실패"를 흉내 내기 위한 자리
  beforeRename: (() => void) | null = null;

  constructor(config: Config) {
    this.config = config;
  }

  async init() {
    // 설정에서 고른 문서 폴더는 만들지 않는다(늦게 붙는 드라이브면 없는 자리에 엉뚱하게 생긴다). 기본 폴더만 만든다
    if (!this.config.docsCustom) await mkdir(this.config.docsRoot, { recursive: true });
    await mkdir(this.config.backupDir, { recursive: true });
    try {
      const saved = JSON.parse(await readFile(this.config.stateFile, 'utf8')) as Record<string, Known>;
      this.known = new Map(Object.entries(saved));
    } catch {
      // 처음 실행이거나 상태 파일이 깨졌으면 빈 상태로 시작한다
    }
    try {
      this.owners = new Map(Object.entries(JSON.parse(await readFile(this.config.ownersFile, 'utf8')) as Record<string, string>));
    } catch {
      // 아직 없다
    }
  }

  /** 문서(문서 폴더 기준 경로)를 올리거나 만든 편집자. 마스터가 넣었거나 모르면 undefined */
  ownerOf(key: string): string | undefined {
    return this.owners.get(key);
  }

  /** 올린 사람을 적는다. null 이면 지운다(마스터가 넣은 문서) */
  async setOwner(key: string, userId: string | null) {
    if (userId) this.owners.set(key, userId);
    else if (!this.owners.delete(key)) return;
    await this.saveOwners();
  }

  private async saveOwners() {
    const tmp = `${this.config.ownersFile}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.owners)));
    await rename(tmp, this.config.ownersFile);
  }

  private async rel(real: string) {
    return relative(await resolveInRoot(this.config.docsRoot, '', 'dir'), real).replace(/\\/g, '/');
  }

  // 문서를 가리키는 하나뿐인 이름 (문서 폴더 기준 상대 경로, / 구분). 같은 문서를 마스터와 회원이 다른 경로로 열어도 같다
  async docKey(path: string) {
    return this.rel(await resolveInRoot(this.config.docsRoot, path, 'file'));
  }

  private async remember(real: string, info: Known) {
    this.known.set(await this.rel(real), info);
    await this.saveState();
  }

  private async saveState() {
    const tmp = `${this.config.stateFile}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.known)));
    await rename(tmp, this.config.stateFile);
  }

  async list(dir: string): Promise<Entry[]> {
    const real = await resolveInRoot(this.config.docsRoot, dir, 'dir');
    const base = await this.rel(real);
    const out: Entry[] = [];
    for (const d of await readdir(real, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
      const path = base ? `${base}/${d.name}` : d.name;
      if (d.isDirectory()) out.push({ name: d.name, path, kind: 'dir' });
      else if (d.isFile() && isDocName(d.name)) {
        const st = await stat(join(real, d.name)).catch(() => null);
        out.push(st ? { name: d.name, path, kind: 'file', size: st.size, mtime: Math.round(st.mtimeMs) } : { name: d.name, path, kind: 'file' });
      }
    }
    return out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'ko') : a.kind === 'dir' ? -1 : 1));
  }

  // PC의 다른 곳에 있는 문서를 문서 폴더의 dir(지금 보고 있는 폴더, 비면 맨 위)에 복사해 넣는다. 같은 이름이 있으면 " (2)"를 붙이고, 덮어쓰지 않는다.
  // 전에는 늘 맨 위에 넣어, 공유 폴더를 보며 가져와도 공유 폴더에 들어가지 않았다 (사용자 보고 2026-11-27)
  async import(name: string, bytes: Uint8Array, dir = ''): Promise<string> {
    const clean = name.replace(/^.*[\\/]/, '');
    if (!isDocName(clean) || /[<>:"|?*\x00-\x1f]/.test(clean) || clean.startsWith('.')) {
      throw new HttpError(400, 'BAD_NAME', 'HWP·HWPX 파일 이름이 아닙니다.');
    }
    if (inspect(bytes) === null) throw new HttpError(422, 'INVALID_DOCUMENT', '열 수 없는 문서입니다. 손상되었거나 HWP 문서가 아닙니다.');
    const root = await resolveInRoot(this.config.docsRoot, dir, 'dir');
    const ext = extname(clean);
    const stem = clean.slice(0, -ext.length);
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? clean : `${stem} (${n})${ext}`;
      try {
        await writeFile(join(root, candidate), bytes, { flag: 'wx' });
        return dir ? `${dir}/${candidate}` : candidate;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    throw new HttpError(409, 'NAME_TAKEN', '같은 이름의 문서가 너무 많습니다.');
  }

  // 문서를 목록에서 지운다. 실제로 지우지 않고 휴지통 폴더로 옮겨 되살릴 수 있게 한다.
  // 같은 이름으로 다시 가져온 문서가 잘린 파일로 오인되지 않도록 크기·쪽 수 기록도 지운다
  async trash(path: string): Promise<string> {
    const real = await resolveInRoot(this.config.docsRoot, path, 'file');
    return this.serialize(real, async () => {
      await mkdir(this.config.trashDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const target = join(this.config.trashDir, `${stamp} ${basename(real)}`);
      try {
        await rename(real, target).catch(async (e: NodeJS.ErrnoException) => {
          // 문서 폴더가 다른 드라이브(설정에서 고른 구글 드라이브 G: 등)면 이름 바꾸기로 못 옮긴다(EXDEV). 복사한 뒤 원본을 지운다
          if (e.code !== 'EXDEV') throw e;
          await copyFile(real, target, constants.COPYFILE_EXCL);
          await unlink(real).catch(async (err) => {
            await rm(target, { force: true }); // 원본을 못 지웠으면 복사본을 치우고 그대로 둔다
            throw err;
          });
        });
      } catch (e) {
        throw new HttpError(409, 'TRASH_FAILED', `휴지통으로 옮기지 못했습니다. 다른 프로그램(한컴오피스 등)이 파일을 열고 있는지 확인하세요. (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
      }
      const key = await this.rel(real);
      if (this.known.delete(key)) await this.saveState();
      if (this.owners.delete(key)) await this.saveOwners();
      return target;
    });
  }

  async rootPath() {
    return resolveInRoot(this.config.docsRoot, '', 'dir');
  }

  // suspect가 있으면 지난번보다 크기나 쪽 수가 절반 넘게 줄었거나, HWP 안 목차가 가리키는 자리보다 파일이 짧다는 뜻이다 (잘린 파일 의심)
  async read(path: string) {
    const real = await resolveInRoot(this.config.docsRoot, path, 'file');
    const bytes = new Uint8Array(await readFile(real));
    const pages = inspect(bytes)?.pages ?? null;
    if (pages === null) throw new HttpError(422, 'UNREADABLE', '문서를 열 수 없습니다. 손상되었거나 HWP 문서가 아닙니다.');
    const before = this.known.get(await this.rel(real));
    const cut = cfbTruncated(bytes);
    const suspect = cut || (before && (shrunk(bytes.length, before.size) || shrunk(pages, before.pages)))
      ? { before: before ?? null, now: { size: bytes.length, pages }, ...(cut ? { cut: true } : {}) }
      : null;
    if (!suspect) await this.remember(real, { size: bytes.length, pages });
    const tracked = tracksChanges(bytes);
    return { bytes, etag: etagOf(bytes), pages, suspect, tracked, trackingOn: !tracked && trackingOn(bytes) };
  }

  async write(path: string, bytes: Uint8Array, opts: { ifMatch?: string; force?: boolean; confirm?: boolean }) {
    const real = await resolveInRoot(this.config.docsRoot, path, 'file');
    return this.serialize(real, async () => {
      const current = new Uint8Array(await readFile(real));
      // 변경 추적 문서는 고치지 않고 저장해도 망가진다(HWP 2026-12-03, HWPX 2026-12-04 확인). 덮어쓰기로도 못 넘긴다
      if (tracksChanges(current)) throw new HttpError(403, 'TRACKED', TRACKED_MESSAGE);
      const currentEtag = etagOf(current);
      if (!opts.force) {
        if (!opts.ifMatch) throw new HttpError(428, 'IF_MATCH_REQUIRED', 'If-Match 헤더가 필요합니다.');
        if (opts.ifMatch !== currentEtag) {
          throw new HttpError(409, 'CONFLICT', '다른 곳에서 파일이 바뀌었습니다.');
        }
      }
      const next = inspect(bytes);
      if (next === null) throw new HttpError(422, 'INVALID_DOCUMENT', '저장하려는 내용이 올바른 문서가 아닙니다.');
      const before = inspect(current);
      if (!opts.confirm && before && shrunk(next.pages, before.pages)) {
        throw new HttpError(422, 'PAGE_DROP', `쪽 수가 ${before.pages}쪽에서 ${next.pages}쪽으로 크게 줄어듭니다. 확인이 필요합니다.`);
      }
      // 엔진이 HWP로 내보낼 때 글자처럼 놓인 개체를 조용히 빠뜨리는 경우가 있다 (SO-SUEOP.hwp에서 확인).
      // 종류별로 본다. 표·그림이 늘고 단 정의·쪽 번호 위치가 빠져 합계가 같았던 경우가 있었다(문서 첫 문단에 붙이기, 2026-11-06)
      const lost = before ? Object.entries(before.kinds).filter(([k, n]) => (next.kinds[k] ?? 0) < n).map(([k, n]) => `${k} ${n - (next.kinds[k] ?? 0)}개`) : [];
      if (!opts.confirm && lost.length) {
        throw new HttpError(422, 'OBJECT_DROP', `저장하면 문서 안의 개체가 사라집니다 (${lost.join(', ')}). 직접 지운 것이 아니라면 저장하지 마세요.`);
      }
      const pages = next.pages;
      await this.backup(real, current);
      await this.replace(real, bytes);
      await this.remember(real, { size: bytes.length, pages });
      return { etag: etagOf(bytes), pages };
    });
  }

  private async serialize<T>(key: string, job: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(job, job);
    const tail = run.catch(() => {});
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  private async backup(real: string, bytes: Uint8Array) {
    const dir = join(this.config.backupDir, await this.rel(real));
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await writeFile(join(dir, `${stamp}${extname(real)}`), bytes);
    const all = (await readdir(dir)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - this.config.keepBackups))) await unlink(join(dir, old));
  }

  // 같은 폴더의 임시 파일에 다 쓴 뒤 이름을 바꿔 교체한다. 도중에 실패해도 원본은 그대로 남는다
  private async replace(real: string, bytes: Uint8Array) {
    const tmp = join(dirname(real), `.${basename(real)}.hwpro-${randomBytes(4).toString('hex')}.tmp`);
    try {
      const handle = await open(tmp, 'wx');
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      this.beforeRename?.();
      await rename(tmp, real);
    } catch (e) {
      await rm(tmp, { force: true });
      if (e instanceof HttpError) throw e;
      // 글에 임시 파일 이름(시도마다 다름)을 넣지 않는다. 자동 저장이 다시 시도할 때마다 알림이 새로 쌓인다
      throw new HttpError(500, 'WRITE_FAILED', `파일을 쓰지 못했습니다. 다른 프로그램(한컴오피스 등)이 이 문서를 열고 있으면 닫아 주세요. 닫으면 저절로 다시 저장합니다. (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
    }
  }
}
