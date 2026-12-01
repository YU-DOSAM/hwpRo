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
