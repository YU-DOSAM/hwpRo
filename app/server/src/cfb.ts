// HWP(복합 문서, CFB) 파일의 끝이 잘렸는지 파일 안 목차·할당표만으로 판단하고(지난번 기록이 없는 첫 열기에서도 쓴다), 파일 머리 속성과 변경 추적 설정을 읽는다
import { inflateRawSync } from 'node:zlib';

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAX_REGSECT = 0xfffffffa;

class Cut extends Error {}

// CFB가 아니거나 머리가 이상하면 false(판단하지 않음). 목차·스트림이 쓰는 섹터가 파일 밖에 있으면 true
export function cfbTruncated(bytes: Uint8Array): boolean {
  if (bytes.length < 512 || SIGNATURE.some((b, i) => bytes[i] !== b)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shift = view.getUint16(0x1e, true);
  if (shift !== 9 && shift !== 12) return false;
  const size = 1 << shift;
  const per = size / 4;
  const fatCount = view.getUint32(0x2c, true);
  const cutoff = view.getUint32(0x38, true);
  // 섹터 시작점이 파일 안에 있어야 한다. 마지막 섹터는 끝까지 차 있지 않아도 된다(짧게 쓰는 프로그램이 있다)
  const at = (id: number) => {
    const off = (id + 1) * size;
    if (off >= bytes.length) throw new Cut();
    return off;
  };
  const u32 = (off: number) => (off + 4 <= bytes.length ? view.getUint32(off, true) : (() => { throw new Cut(); })());

  try {
    // 할당표 섹터 목록: 머리의 109개, 넘치면 DIFAT 사슬을 따라간다
    const fat: number[] = [];
    for (let i = 0; i < Math.min(fatCount, 109); i++) fat.push(view.getUint32(0x4c + i * 4, true));
    for (let d = view.getUint32(0x44, true), n = 0; fat.length < fatCount && d <= MAX_REGSECT && n < 1 << 16; n++) {
      const base = at(d);
      for (let i = 0; i < per - 1 && fat.length < fatCount; i++) fat.push(u32(base + i * 4));
      d = u32(base + size - 4);
    }
    const next = (id: number) => {
      const f = Math.floor(id / per);
      if (f >= fat.length) throw new Cut();
      return u32(at(fat[f]) + (id % per) * 4);
    };
    // 사슬을 따라가며 섹터마다 파일 안인지 본다. 고리(순환)는 섹터 수만큼만 돈다
    const walk = (start: number, visit?: (off: number) => void) => {
      for (let id = start, n = 0; id <= MAX_REGSECT; n++) {
        if (n > fat.length * per) return;
        const off = at(id);
        visit?.(off);
        id = next(id);
      }
    };

    walk(view.getUint32(0x3c, true)); // 작은 스트림 할당표
    const entries: { type: number; start: number; size: number }[] = [];
    walk(view.getUint32(0x30, true), (off) => {
      for (let e = 0; e < size / 128; e++) {
        const o = off + e * 128;
        entries.push({ type: bytes[o + 0x42] ?? 0, start: u32(o + 0x74), size: u32(o + 0x78) });
      }
    });
    for (const e of entries) {
      // 뿌리(5)는 작은 스트림들을 담은 큰 사슬, 스트림(2)은 기준 크기 이상일 때만 큰 섹터를 쓴다
      if (e.type === 5 || (e.type === 2 && e.size >= cutoff)) walk(e.start);
    }
    return false;
  } catch (e) {
    if (e instanceof Cut) return true;
    throw e;
  }
}

/** CFB 안 스트림 하나를 통째로 읽는다(큰 섹터·작은 섹터 모두). CFB 가 아니거나 없거나 깨졌으면 null */
export function cfbStream(bytes: Uint8Array, want: string): Uint8Array | null {
  if (bytes.length < 512 || SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const size = 1 << view.getUint16(0x1e, true);
    const per = size / 4;
    const fatCount = view.getUint32(0x2c, true);
    const fat: number[] = [];
    for (let i = 0; i < Math.min(fatCount, 109); i++) fat.push(view.getUint32(0x4c + i * 4, true));
    for (let d = view.getUint32(0x44, true), n = 0; fat.length < fatCount && d <= MAX_REGSECT && n < 1 << 16; n++) {
      const base = (d + 1) * size;
      for (let i = 0; i < per - 1 && fat.length < fatCount; i++) fat.push(view.getUint32(base + i * 4, true));
      d = view.getUint32(base + size - 4, true);
    }
    const next = (id: number) => {
      const f = fat[Math.floor(id / per)];
      return f === undefined ? MAX_REGSECT + 1 : view.getUint32((f + 1) * size + (id % per) * 4, true);
    };
    const chain = (start: number) => {
      const ids: number[] = [];
      for (let id = start; id <= MAX_REGSECT && ids.length <= fat.length * per; id = next(id)) ids.push(id);
      return ids;
    };
    const join = (ids: number[], len: number) => {
      const out = new Uint8Array(Math.min(len, ids.length * size));
      ids.forEach((id, k) => { if (k * size < out.length) out.set(bytes.subarray((id + 1) * size, (id + 1) * size + Math.min(size, out.length - k * size)), k * size); });
      return out;
    };
    const dir = chain(view.getUint32(0x30, true));
    const entry = (i: number) => (dir[Math.floor((i * 128) / size)] + 1) * size + ((i * 128) % size);
    for (let i = 0; i < (dir.length * size) / 128; i++) {
      const o = entry(i);
      if (bytes[o + 0x42] !== 2) continue;
      let name = '';
      for (let k = 0; k < view.getUint16(o + 0x40, true) - 2; k += 2) name += String.fromCharCode(view.getUint16(o + k, true));
      if (name !== want) continue;
      const start = view.getUint32(o + 0x74, true);
      const len = view.getUint32(o + 0x78, true);
      if (len >= view.getUint32(0x38, true)) return join(chain(start), len);
      // 기준 크기보다 작은 스트림은 뿌리(0번 항목)의 큰 사슬(작은 섹터 저장소) 안에 작은 섹터 사슬로 들어 있다
      const mini = 1 << view.getUint16(0x20, true);
      const store = chain(view.getUint32(entry(0) + 0x74, true));
      const miniFat = join(chain(view.getUint32(0x3c, true)), view.getUint32(0x40, true) * size);
      const mf = new DataView(miniFat.buffer, miniFat.byteOffset, miniFat.byteLength);
      const out = new Uint8Array(len);
      for (let id = start, at = 0; at < len && id <= MAX_REGSECT; id = (id + 1) * 4 <= mf.byteLength ? mf.getUint32(id * 4, true) : MAX_REGSECT + 1) {
        const off = id * mini;
        const sect = store[Math.floor(off / size)];
        if (sect === undefined) return null;
        const from = (sect + 1) * size + (off % size);
        out.set(bytes.subarray(from, from + Math.min(mini, len - at)), at);
        at += mini;
      }
      return out;
    }
    return null;
  } catch (e) {
    if (e instanceof RangeError) return null; // 머리가 가리키는 자리가 파일 밖
    throw e;
  }
}

// HWP 파일 머리(FileHeader 스트림)의 속성 비트를 읽는다. HWP(CFB)가 아니거나 머리를 찾지 못하면 null
// (비트 0 압축, 비트 1 암호, 비트 2 배포용, 비트 14 변경 추적 문서)
export function hwpFileFlags(bytes: Uint8Array): number | null {
  const head = cfbStream(bytes, 'FileHeader');
  if (!head || head.length < 40 || new TextDecoder().decode(head.subarray(0, 17)) !== 'HWP Document File') return null;
  return new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(36, true);
}

/** 한/글에서 변경 기록이 든 HWP 문서인가 (파일 머리 비트 14) */
export const hwpTracksChanges = (bytes: Uint8Array) => ((hwpFileFlags(bytes) ?? 0) & 0x4000) !== 0;

const HWPTAG_TRACKCHANGE = 0x10 + 16;
/**
 * 한/글에서 「변경 추적」을 켜 둔 HWP 인가(기록이 있든 없든). DocInfo 의 변경 추적 설정 레코드 첫 4바이트의 비트 0.
 * 꺼 둔 문서는 56, 켜고 저장한 문서는 57 이었다(2026-12-11, 사용자 견본·문서 858건). 암호 문서·못 읽으면 false
 */
export function hwpTrackingOn(bytes: Uint8Array): boolean {
  const flags = hwpFileFlags(bytes);
  if (flags === null || flags & 0x2) return false;
  let info = cfbStream(bytes, 'DocInfo');
  if (!info) return false;
  try {
    if (flags & 0x1) info = new Uint8Array(inflateRawSync(info));
  } catch {
    return false;
  }
  const view = new DataView(info.buffer, info.byteOffset, info.byteLength);
  for (let at = 0; at + 4 <= info.length; ) {
    const h = view.getUint32(at, true);
    let len = h >>> 20;
    at += 4;
    if (len === 0xfff) {
      if (at + 4 > info.length) return false;
      len = view.getUint32(at, true);
      at += 4;
    }
    if ((h & 0x3ff) === HWPTAG_TRACKCHANGE && len >= 4 && at + 4 <= info.length) return (view.getUint32(at, true) & 1) !== 0;
    at += len;
  }
  return false;
}
