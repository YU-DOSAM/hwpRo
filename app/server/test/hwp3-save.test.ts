// HWP3 문서를 HWP 로 저장해도 단 나눔과 머리말(벌어진 글·밑줄)이 한/글에서 그대로 보이게 적히는지 확인한다 (엔진 패치 0047)
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cfbStream } from '../src/cfb.ts';
import { loadEngine } from '../src/engine.ts';
import { fixture } from './helpers.ts';

type Rec = { tag: number; level: number; data: Buffer };
const PARA_SHAPE = 25, PARA_HEADER = 66, PARA_TEXT = 67, CTRL_HEADER = 71, LIST_HEADER = 72, SHAPE = 76;

function records(bytes: Uint8Array, stream: string): Rec[] {
  const b = inflateRawSync(cfbStream(bytes, stream)!);
  const out: Rec[] = [];
  for (let at = 0; at < b.length; ) {
    const h = b.readUInt32LE(at);
    let len = h >>> 20;
    at += 4;
    if (len === 0xfff) { len = b.readUInt32LE(at); at += 4; }
    out.push({ tag: h & 0x3ff, level: (h >>> 10) & 0x3ff, data: b.subarray(at, at + len) });
    at += len;
  }
  return out;
}
const ctrlId = (r: Rec) => [...r.data.subarray(0, 4).toString('latin1')].reverse().join('');

describe('HWP3 문서를 HWP 로 저장', () => {
  // SO-SUEOP.hwp: 머리말에 양쪽으로 벌어진 글과 밑줄, 끝의 해답 부분은 2단. 한/글 2024 로 46쪽
  const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(fixture('SO-SUEOP.hwp'))));
  const saved = doc.exportHwp();
  doc.free();
  const body = records(saved, 'Section0');

  it('2단이 시작하는 문단은 단 정의를 글보다 먼저 두고 단 나눔 표시를 한다', () => {
    const cols = body.flatMap((r, i) => (r.tag === CTRL_HEADER && r.level === 1 && ctrlId(r) === 'cold' && ((r.data.readUInt16LE(4) >> 2) & 0xff) === 2 ? [i] : []));
    expect(cols.length).toBeGreaterThan(0);
    for (const i of cols) {
      const at = body.findLastIndex((r, k) => k < i && r.tag === PARA_HEADER && r.level === 0);
      const text = body.slice(at, i).find((r) => r.tag === PARA_TEXT)!;
      expect(text.data.readUInt16LE(0)).toBe(2); // 구역·단 정의 글자가 맨 앞
      expect(body[at].data[11] & 0x02).toBe(0x02); // 다단 나누기
    }
  });

  it('머리말은 상자 크기가 있고, 글은 나눔 정렬, 밑줄은 실선이다', () => {
    const head = body.findIndex((r) => r.tag === CTRL_HEADER && ctrlId(r) === 'head');
    const list = body[head + 1];
    expect(list.tag).toBe(LIST_HEADER);
    expect([list.data.readUInt32LE(8), list.data.readUInt32LE(12)]).toEqual([42520, 3600]); // 한/글 저장본과 같은 너비·높이
    const shapes = records(saved, 'DocInfo').filter((r) => r.tag === PARA_SHAPE);
    const align = (shapes[body[head + 2].data.readUInt16LE(8)].data.readUInt32LE(0) >> 2) & 7;
    expect(align).toBe(5);
    const line = body.slice(head).find((r) => r.tag === SHAPE && r.data.toString('latin1', 0, 4) === 'nil$')!;
    expect(line.data.readUInt32LE(20)).toBe(42520); // 원래 너비 — 0 이면 한/글이 그리지 않는다
    expect(line.data.readUInt32LE(204) & 0x3f).toBe(1); // 선 종류: 실선
  });
});
