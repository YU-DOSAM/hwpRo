// P4a 전제 확인: 편집하는 사람(원본으로 연 문서)과 보는 사람(그 사람이 보낸 사본으로 연 문서)에 같은 엔진 호출을
// 같은 순서로 하면 내보낸 문서가 바이트까지 같다. 다르면 보는 사람은 저장 때마다 문서 전체로 맞춰야 한다
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixture } from './helpers.ts';

type Doc = InstanceType<ReturnType<typeof loadEngine>['HwpDocument']>;
type Call = [keyof Doc & string, ...unknown[]];

const open = (bytes: Uint8Array) => new (loadEngine().HwpDocument)(bytes);
const exportAs = (doc: Doc, format: 'hwp' | 'hwpx') => (format === 'hwpx' ? doc.exportHwpx() : doc.exportHwp());
const play = (doc: Doc, calls: Call[]) => {
  for (const [m, ...a] of calls) (doc[m] as (...args: unknown[]) => unknown).apply(doc, a);
};

// 글자 넣기·지우기, 문단 나누기·합치기, 글자·문단 서식 (편집기에서 가장 흔한 편집)
const EDITS: Call[] = [
  ['insertText', 0, 0, 0, '함께 고친 글 '],
  ['insertText', 0, 0, 7, '가나다'],
  ['deleteText', 0, 0, 2, 1],
  ['splitParagraph', 0, 0, 4],
  ['insertText', 0, 1, 0, '둘째 문단 '],
  ['applyCharFormat', 0, 1, 0, 3, JSON.stringify({ bold: true })],
  ['applyParaFormat', 0, 1, JSON.stringify({ alignment: 'center' })],
  ['mergeParagraph', 0, 1],
  ['insertText', 0, 0, 0, '\t'],
];

describe('같은 엔진 호출을 다시 하면 같은 문서가 된다', () => {
  for (const [name, format] of [['footnote-01.hwp', 'hwp'], ['HWP5-nopassword-123456.hwpx', 'hwpx']] as const) {
    it(`${name}: 원본으로 연 문서와 그 사본으로 연 문서에 같은 편집 → 내보내기가 같다 (${format})`, () => {
      const holder = open(new Uint8Array(readFileSync(fixture(name))));
      const viewer = open(exportAs(holder, format)); // 보는 사람은 편집하는 사람이 보낸 사본에서 시작한다
      play(holder, EDITS);
      play(viewer, EDITS);
      const a = exportAs(holder, format);
      const b = exportAs(viewer, format);
      holder.free();
      viewer.free();
      expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
    });
  }
});

// 알려진 한계: HML 원본으로 연 문서는 엔진이 HML 전용 줄 배치 규칙을 써서, HWP 사본으로 연 문서와 같은 편집을 해도 결과가 다르다.
// 그래서 hwpRo는 HML로 연 문서는 고친 내용만 보내기를 쓰지 않고 문서 전체를 보낸다(P3 방식). 엔진이 바뀌어 같아지면 이 시험이 알려 준다
it('HML 원본과 그 HWP 사본은 같은 편집 뒤 내보내기가 다르다 (HML 문서는 문서 전체로 보내는 이유)', () => {
  const holder = open(new Uint8Array(readFileSync(fixture('hml-law-center-like.hml'))));
  const viewer = open(holder.exportHwp());
  expect(Buffer.from(viewer.exportHwp()).equals(Buffer.from(holder.exportHwp()))).toBe(true); // 편집 전에는 같다
  play(holder, EDITS);
  play(viewer, EDITS);
  const same = Buffer.from(viewer.exportHwp()).equals(Buffer.from(holder.exportHwp()));
  holder.free();
  viewer.free();
  expect(same).toBe(false);
});

// 엔진 결정성(체크리스트 [307]): 씨앗을 정한 무작위 편집 300개를 원본으로 연 문서 둘과 사본으로 연 문서 하나에 같은 순서로 한다.
// 50개마다 세 문서의 내보내기가 바이트까지 같아야 한다. 엔진이 거부한 호출은 세 문서 모두에서 거부되어야 한다
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function randomCall(doc: Doc, r: () => number): Call {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const paras = doc.getParagraphCount(0);
  const p = Math.floor(r() * Math.min(paras, 40));
  const len = doc.getParagraphLength(0, p);
  const at = Math.floor(r() * (len + 1));
  switch (pick(['ins', 'ins', 'ins', 'del', 'split', 'merge', 'char', 'para'])) {
    case 'ins': return ['insertText', 0, p, at, pick(['가', '나다', ' ', 'hwpRo', '1.', '\t'])];
    case 'del': return ['deleteText', 0, p, Math.max(0, at - 1), len ? Math.min(2, len - Math.max(0, at - 1)) : 0];
    case 'split': return ['splitParagraph', 0, p, at];
    case 'merge': return ['mergeParagraph', 0, Math.max(1, p)];
    case 'char': return ['applyCharFormat', 0, p, 0, Math.max(1, Math.min(len, at)), JSON.stringify(pick([{ bold: true }, { bold: false }, { italic: true }, { underline: true }]))];
    default: return ['applyParaFormat', 0, p, JSON.stringify({ alignment: pick(['left', 'center', 'justify']) })];
  }
}

const tryPlay = (doc: Doc, call: Call) => {
  try {
    play(doc, [call]);
    return 'ok';
  } catch (e) {
    return `거부: ${(e as Error).message ?? e}`.slice(0, 80);
  }
};

describe('무작위 편집 300개 결정성', () => {
  for (const [name, format, seed] of [['footnote-01.hwp', 'hwp', 7], ['biz_plan.hwp', 'hwp', 11], ['HWP5-nopassword-123456.hwpx', 'hwpx', 13]] as const) {
    it(`${name} (${format}, 씨앗 ${seed})`, () => {
      const bytes = new Uint8Array(readFileSync(fixture(name)));
      const a = open(bytes);
      const b = open(bytes);
      const c = open(exportAs(a, format));
      const r = rng(seed);
      try {
        for (let i = 1; i <= 300; i++) {
          if (a.getParagraphCount(0) < 2) a.splitParagraph(0, 0, 0), b.splitParagraph(0, 0, 0), c.splitParagraph(0, 0, 0);
          const call = randomCall(a, r);
          const outs = [a, b, c].map((d) => tryPlay(d, call));
          expect({ i, call, outs }).toEqual({ i, call, outs: [outs[0], outs[0], outs[0]] });
          if (i % 50 === 0) {
            const x = Buffer.from(exportAs(a, format));
            expect({ i, b: Buffer.from(exportAs(b, format)).equals(x), c: Buffer.from(exportAs(c, format)).equals(x) }).toEqual({ i, b: true, c: true });
          }
        }
      } finally {
        a.free();
        b.free();
        c.free();
      }
    }, 300_000);
  }
});
