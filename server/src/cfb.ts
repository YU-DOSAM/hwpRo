// HWP(복합 문서, CFB) 파일의 끝이 잘렸는지 파일 안 목차·할당표만으로 판단한다. 지난번 기록이 없는 첫 열기에서도 쓴다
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

// HWP 파일 머리(FileHeader 스트림)의 속성 비트를 읽는다. HWP(CFB)가 아니거나 머리를 찾지 못하면 null
// (비트 2 배포용, 비트 14 변경 추적). 앞 40바이트만 쓰므로 스트림 첫 섹터만 찾아간다
export function hwpFileFlags(bytes: Uint8Array): number | null {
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
    const chain = (start: number) => {
      const ids: number[] = [];
      for (let id = start; id <= MAX_REGSECT && ids.length <= fat.length * per; ) {
        ids.push(id);
        const f = fat[Math.floor(id / per)];
        if (f === undefined) return ids;
        id = view.getUint32((f + 1) * size + (id % per) * 4, true);
      }
      return ids;
    };
    const dir = chain(view.getUint32(0x30, true));
    const entry = (i: number) => (dir[Math.floor((i * 128) / size)] + 1) * size + ((i * 128) % size);
    for (let i = 0; i < (dir.length * size) / 128; i++) {
      const o = entry(i);
      if (bytes[o + 0x42] !== 2) continue;
      let name = '';
      for (let k = 0; k < view.getUint16(o + 0x40, true) - 2; k += 2) name += String.fromCharCode(view.getUint16(o + k, true));
      if (name !== 'FileHeader') continue;
      const start = view.getUint32(o + 0x74, true);
      let at = (start + 1) * size;
      // 기준 크기보다 작은 스트림은 뿌리(0번 항목)의 큰 사슬 안 작은 섹터에 들어 있다
      if (view.getUint32(o + 0x78, true) < view.getUint32(0x38, true)) {
        const off = start * (1 << view.getUint16(0x20, true));
        const sect = chain(view.getUint32(entry(0) + 0x74, true))[Math.floor(off / size)];
        if (sect === undefined) return null;
        at = (sect + 1) * size + (off % size);
      }
      if (new TextDecoder().decode(bytes.subarray(at, at + 17)) !== 'HWP Document File') return null;
      return view.getUint32(at + 36, true);
    }
    return null;
  } catch (e) {
    if (e instanceof RangeError) return null; // 머리가 가리키는 자리가 파일 밖
    throw e;
  }
}

/** 한/글에서 변경 추적이 켜진 HWP 문서인가 (파일 머리 비트 14) */
export const hwpTracksChanges = (bytes: Uint8Array) => ((hwpFileFlags(bytes) ?? 0) & 0x4000) !== 0;
