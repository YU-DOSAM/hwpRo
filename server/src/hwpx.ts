// HWPX(zip) 안 Contents/header.xml 을 꺼내 한/글 변경 기록이 있는지, 변경 추적을 켜 두었는지 본다
import { inflateRawSync } from 'node:zlib';

/** zip 에서 한 항목을 꺼낸다. zip 이 아니거나 없으면 null (ZIP64 는 다루지 않는다) */
function zipEntry(bytes: Uint8Array, name: string): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 끝에서 중앙 목차 끝 표시(EOCD)를 찾는다. 뒤에 주석이 붙을 수 있어 최대 64KB 앞까지 본다
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const want = new TextEncoder().encode(name);
  for (let n = 0; n < count && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; n++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const skip = nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const here = bytes.subarray(at + 46, at + 46 + nameLen);
    if (here.length === want.length && here.every((b, i) => b === want[i])) {
      if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) return null;
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) return data;
      return method === 8 ? new Uint8Array(inflateRawSync(data)) : null;
    }
    at += 46 + skip;
  }
  return null;
}

/** HWPX 머리(Contents/header.xml) 글. zip 이 아니거나 깨졌으면 null(깨진 zip 은 엔진이 열 때 따로 막는다) */
function headerXml(bytes: Uint8Array): string | null {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null;
  try {
    const header = zipEntry(bytes, 'Contents/header.xml');
    return header ? new TextDecoder().decode(header) : null;
  } catch {
    return null;
  }
}

/** 한/글 변경 기록(넣기·지우기)이 든 HWPX 인가. 엔진이 저장하면 기록이 사라지고 지운 글이 보통 글로 되살아난다 (2026-12-04 확인) */
export const hwpxTracksChanges = (bytes: Uint8Array) => /<hh:trackChange\s/.test(headerXml(bytes) ?? '');

/** 한/글에서 「변경 추적」을 켜 둔 HWPX 인가(기록이 있든 없든). <hh:trackchageConfig flags> 의 비트 0 (꺼 둔 문서 56, 켜 둔 문서 57 — 2026-12-11) */
export function hwpxTrackingOn(bytes: Uint8Array): boolean {
  const m = /<hh:trackchageConfig\s+flags="(\d+)"/.exec(headerXml(bytes) ?? '');
  return !!m && (Number(m[1]) & 1) === 1;
}
