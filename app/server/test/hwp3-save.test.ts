// HWP3 문서를 HWP 로 저장해도 단 나눔과 머리말(벌어진 글·밑줄)이 한/글에서 그대로 보이게 적히는지, 도형이 든 문서가 한/글에서 열리게 적히는지 확인한다 (엔진 패치 0047·0048)
import { existsSync, readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cfbStream } from '../src/cfb.ts';
import { loadEngine } from '../src/engine.ts';
import { fixture, fixtureUrl } from './helpers.ts';

type Rec = { tag: number; level: number; data: Buffer };
const FACE_NAME = 19, NUMBERING = 23, PARA_SHAPE = 25, PARA_HEADER = 66, PARA_TEXT = 67, LINE_SEG = 69, CTRL_HEADER = 71, LIST_HEADER = 72;
const SHAPE = 76, LINE = 78, ELLIPSE = 80;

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
function saveAsHwp(url: URL): Uint8Array {
  const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(url)));
  const saved = doc.exportHwp();
  doc.free();
  return saved;
}
const ctrlId = (r: Rec) => [...r.data.subarray(0, 4).toString('latin1')].reverse().join('');

describe('HWP3 문서를 HWP 로 저장', () => {
  // SO-SUEOP.hwp: 머리말에 양쪽으로 벌어진 글과 밑줄, 끝의 해답 부분은 2단. 한/글 2024 로 46쪽
  const saved = saveAsHwp(fixture('SO-SUEOP.hwp'));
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

  it('글꼴은 한/글이 저장하는 전용 글꼴 이름과 종류로 적는다', () => {
    const faces = records(saved, 'DocInfo').filter((r) => r.tag === FACE_NAME)
      .map((r) => `${r.data.toString('utf16le', 3, 3 + r.data.readUInt16LE(1) * 2)}/${r.data[0] & 3}`);
    expect(faces).toContain('한양신명조/2');
    expect(faces.some((f) => f.startsWith('신명조/'))).toBe(false);
  });

  it('문단 스타일이 남고, 들여쓰기·번호가 붙은 줄에 표시를 한다', () => {
    const shapes = records(saved, 'DocInfo').filter((r) => r.tag === PARA_SHAPE);
    expect(new Set(body.filter((r) => r.tag === PARA_HEADER).map((r) => r.data[10])).size).toBeGreaterThan(10);
    let indent = 0;
    body.forEach((r, i) => {
      if (r.tag !== PARA_HEADER) return;
      const next = body.findIndex((x, k) => k > i && (x.tag === PARA_HEADER || x.tag === LINE_SEG));
      if (next < 0 || body[next].tag !== LINE_SEG) return;
      const shape = shapes[r.data.readUInt16LE(8)].data;
      const lines = body[next].data;
      for (let at = 0; at < lines.length; at += 36) {
        const want = at === 0 ? shape.readInt32LE(12) > 0 : shape.readInt32LE(12) < 0;
        expect((lines.readUInt32LE(at + 32) & (1 << 20)) !== 0).toBe(want);
        if (want) indent++;
      }
      expect((lines.readUInt32LE(32) & (1 << 21)) !== 0).toBe(((shape.readUInt32LE(0) >> 23) & 3) !== 0);
    });
    expect(indent).toBeGreaterThan(0);
    const heads = records(saved, 'DocInfo').find((r) => r.tag === NUMBERING)!.data;
    expect([heads.readUInt32LE(0) & 4, heads.readUInt32LE(8)]).toEqual([4, 0xffffffff]); // 번호 너비는 글자대로, 글자 모양은 문단대로
  });

  it('따옴표·화살표 같은 기호가 사라지지 않고, 탭 너비와 점선이 남는다', () => {
    const chars = new Map<number, number>();
    const tabs: number[][] = [];
    for (const { data } of body.filter((r) => r.tag === PARA_TEXT)) {
      for (let at = 0; at < data.length; ) {
        const ch = data.readUInt16LE(at);
        chars.set(ch, (chars.get(ch) ?? 0) + 1);
        if (ch === 9) tabs.push([data.readUInt32LE(at + 2), data.readUInt16LE(at + 6)]);
        at += ch < 32 && ![0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31].includes(ch) ? 16 : 2;
      }
    }
    // 개수는 한/글 2024 가 같은 문서를 HWP 로 저장한 것과 같다
    expect([...'“”—↳∣‧'].map((ch) => chars.get(ch.charCodeAt(0)))).toEqual([31, 32, 1, 18, 6, 4]);
    expect(tabs).toHaveLength(95);
    expect(tabs[0]).toEqual([35940, 3]);
    expect(tabs.every(([width]) => width > 0)).toBe(true);
  });

  it('강제 쪽 나눔은 원본에 있는 27곳뿐이다 (자연스러운 쪽 경계에는 넣지 않는다)', () => {
    expect(body.filter((r) => r.tag === PARA_HEADER && r.level === 0 && r.data[11] & 4)).toHaveLength(27); // 첫 문단을 빼면 한/글 저장본과 같은 자리. 고치기 전 39
  });
});

describe('한컴 전용 기호 표시 (엔진 패치 0050)', () => {
  it.each(['SO-SUEOP.hwp', 'SO-SUEOP.hwpx'])('%s: 책 이름을 싸는 겹낫표가 『』로 보인다', (name) => {
    const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(fixture(name))));
    const text = doc.renderPageSvg(24).replace(/<[^>]+>/g, '');
    doc.free();
    expect([...text].filter((ch) => '『』《》'.includes(ch)).join('')).toBe('『』'); // 전에는 HWP3 에서 사라지고 HWPX 에서 《》
  });
});

describe('도형이 든 HWP3 를 HWP 로 저장', () => {
  it('글상자가 딸린 타원: 좌표와 글상자 표시가 있다 (없으면 한/글이 열지 않는다)', () => {
    const body = records(saveAsHwp(fixture('hwp3-ellipse-empty-textbox.hwp')), 'Section0');
    const shape = body.find((r) => r.tag === SHAPE)!;
    expect(shape.data.readUInt32LE(36)).toBe(0x01080000);
    const e = body.find((r) => r.tag === ELLIPSE)!.data;
    expect([4, 8, 12, 16, 20, 24].map((at) => e.readInt32LE(at))).toEqual([7538, 7620, 7538, 0, 15076, 7620]);
  });

  const lines = fixtureUrl('private/extra/hwp3-curve.hwp');
  it.skipIf(!existsSync(lines))('선: 시작·끝점이 있고 화면에도 그려진다', () => {
    const body = records(saveAsHwp(lines), 'Section0').filter((r) => r.tag === LINE);
    expect(body).toHaveLength(35);
    for (const r of body) expect([0, 4, 8, 12].some((at) => r.data.readInt32LE(at) !== 0)).toBe(true);
    const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(lines)));
    const drawn = [...doc.renderPageSvg(0).matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)];
    doc.free();
    expect(drawn.length).toBeGreaterThan(35);
    for (const [, x1, y1, x2, y2] of drawn) expect(x1 !== x2 || y1 !== y2).toBe(true);
  });

  const links = fixtureUrl('private/extra/hwp3-sample16.hwp');
  it.skipIf(!existsSync(links))('투명 단추: 글 속 개체 자리마다 실체 기록이 있다 (없으면 한/글이 열지 않는다)', () => {
    const body = records(saveAsHwp(links), 'Section0');
    for (const r of body.filter((x) => x.tag === PARA_TEXT)) {
      for (let at = 0; at + 6 <= r.data.length; ) {
        const ch = r.data.readUInt16LE(at);
        if (ch === 11) expect(r.data.readUInt32LE(at + 2)).not.toBe(0);
        at += ch < 32 && ![0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31].includes(ch) ? 16 : 2;
      }
    }
    // 도형 기록의 판 번호가 0 인 것이 하나라도 있으면 한/글이 문서 전체를 열지 않는다
    const shapes = body.filter((r) => r.tag === SHAPE && r.level === 2);
    expect(shapes.length).toBeGreaterThan(0);
    expect(shapes.filter((r) => r.data.readUInt16LE(18) !== 1)).toEqual([]);
  });

  const hanging = fixtureUrl('private/extra/hwp3-hanging-form.hwp');
  it.skipIf(!existsSync(hanging))('내어쓰기 문단은 첫 줄이 왼쪽 여백에서 시작한다', () => {
    const doc = new (loadEngine().HwpDocument)(new Uint8Array(readFileSync(hanging)));
    const xs = [...doc.renderPageSvg(0).matchAll(/<text (?:x="|[^>]*translate\()([\d.]+)/g)].map((m) => Number(m[1]));
    doc.free();
    expect(Math.min(...xs)).toBeCloseTo(75.6, 0); // 고치기 전 129.3 — 한/글보다 54px 오른쪽
  });
});
