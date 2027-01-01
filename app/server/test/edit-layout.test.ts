// 편집 후 다시 배치(reflow)된 문단의 모양이 원본과 같은지 확인한다 (engine/patches/0001로 고친 내어쓰기 문제의 회귀 테스트)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Doc = InstanceType<typeof rhwp.HwpDocument>;
const POST = fixtureUrl('private/post.hwpx');

// 한 문단의 줄마다 시작 위치(x)를 쪽 텍스트 배치에서 뽑는다
function lineStarts(doc: Doc, para: number): number[] {
  const page = JSON.parse(doc.getPageOfPosition(0, para)).page;
  const runs = JSON.parse(doc.getPageTextLayout(page)).runs as { paraIdx: number; x: number; y: number; cellIdx?: number }[];
  const byLine = new Map<number, number>();
  for (const r of runs.filter((r) => r.paraIdx === para && r.cellIdx === undefined)) {
    const y = Math.round(r.y);
    byLine.set(y, Math.min(byLine.get(y) ?? Infinity, r.x));
  }
  return [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => Math.round(x * 10) / 10);
}

// 문단 끝에 글자를 넣었다가 바로 지운다. 내용은 그대로이므로 모양도 그대로여야 한다
function noopEdit(doc: Doc, para: number) {
  const len = doc.getParagraphLength(0, para);
  doc.insertText(0, para, len, '가');
  doc.deleteText(0, para, len, 1);
}

describe.skipIf(!existsSync(POST))('편집 후 문단 모양 (post.hwpx 40번 문단, ❍ 글머리 + 내어쓰기 -40.7pt)', () => {
  const bytes = () => new Uint8Array(readFileSync(POST));

  it('원본은 둘째 줄부터 내어쓰기만큼 들어가 있다', () => {
    const doc = new rhwp.HwpDocument(bytes());
    expect(lineStarts(doc, 40)).toEqual([75.6, 116.3, 116.3]);
    doc.free();
  });

  // 사용자 보고(2026-10-26): 글자를 넣었다 지우면 내어쓰기가 사라지고 저장한 파일에도 남던 문제
  it('글자를 넣었다 지워도 줄 시작 위치가 그대로다', () => {
    const doc = new rhwp.HwpDocument(bytes());
    noopEdit(doc, 40);
    expect(lineStarts(doc, 40)).toEqual([75.6, 116.3, 116.3]);
    doc.free();
  });

  it('그 상태로 저장하고 다시 열어도 줄 시작 위치가 그대로다', () => {
    const doc = new rhwp.HwpDocument(bytes());
    noopEdit(doc, 40);
    const again = new rhwp.HwpDocument(doc.exportHwpx());
    expect(lineStarts(again, 40)).toEqual([75.6, 116.3, 116.3]);
    doc.free();
    again.free();
  });
});

const NFDS = (name: string) => fixtureUrl(`private/nfds-rfp-${name}.hwpx`);

describe.skipIf(!existsSync(NFDS('original')))('사용자 보고 문서 (소방청 RFP 39번 문단, ❍ 글머리 + 내어쓰기 -40.1pt)', () => {
  const open = (name: string) => new rhwp.HwpDocument(new Uint8Array(readFileSync(NFDS(name))));

  it('원본은 둘째 줄이 내어쓰기만큼 들어가 있다', () => {
    expect(lineStarts(open('original'), 39)).toEqual([75.6, 115.7]);
  });

  // 고치기 전 엔진으로 저장된 파일 그대로의 기록이다 (한컴오피스에서도 같게 보임)
  it('고치기 전 엔진으로 편집·저장한 사용자 파일은 둘째 줄이 첫 줄과 같은 위치다', () => {
    expect(lineStarts(open('edited'), 39)).toEqual([75.6, 75.6]);
  });

  it('글자를 넣었다 지워도 원본과 같다', () => {
    const doc = open('original');
    noopEdit(doc, 39);
    expect(lineStarts(doc, 39)).toEqual([75.6, 115.7]);
  });
});

// 문단 끝에서 지운 뒤 앞줄까지 다시 나누면, 엔진과 한글의 글자 폭 차이로 한글이 나눈 앞줄 경계가 바뀌어
// 줄 수가 달라졌다 (engine/patches/0003, 사용자 진단 2026-10-27). 넣었다 지우면 줄 수가 그대로여야 한다
describe('편집 후 줄 수 유지 (문단 끝에서 글자를 넣었다 지우기)', () => {
  const cases = [
    ['samples/HWP5-nopassword-123456.hwpx', [49, 50, 63]],
    ['private/nfds-rfp-original.hwpx', [64, 163, 166, 242, 281, 288, 289]],
  ] as const;
  for (const [name, paras] of cases) {
    const url = fixtureUrl(name);
    it.skipIf(!existsSync(url)).each(paras)(`${name} %i번 문단`, (para) => {
      const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(url)));
      const before = lineStarts(doc, para);
      noopEdit(doc, para);
      expect(lineStarts(doc, para)).toEqual(before);
      doc.free();
    });
  }
});

// 줄 끝에 걸친 글을 지우면 다음 줄의 시작만 지운 자리로 당겨져 앞줄이 짧게 남았다 (engine/patches/0071)
it('줄 끝에 걸친 글을 지워도 줄이 짧게 남지 않는다', () => {
  const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(fixtureUrl('samples/HWP5-nopassword-123456.hwpx'))));
  try {
    const line = (at: number) => JSON.parse(doc.getLineInfo(0, 63, at)) as { charStart: number; charEnd: number };
    const { charEnd } = line(0);
    expect(line(charEnd + 1).charStart).toBe(charEnd);
    doc.deleteText(0, 63, charEnd - 8, 16);
    expect(line(0).charEnd).toBeGreaterThan(charEnd - 5);
  } finally {
    doc.free();
  }
});

// 모든 테스트 문서의 여러 줄 본문 문단마다 글자를 넣었다 지운 뒤, 줄 시작 위치의 "종류"(첫 줄 위치, 이어지는 줄 위치)가
// 그대로인지 본다. 줄 수가 달라지는 문제(줄 나눔 폭 차이)는 별개라서 위치 종류만 비교한다.
describe('편집 후 들여쓰기·내어쓰기 유지 (문서 전체 훑기)', () => {
  const docs = ['samples', 'private'].flatMap((dir) => {
    const url = new URL('.', fixtureUrl(`${dir}/x`)); // 그 폴더
    if (!existsSync(url)) return [];
    return readdirSync(url)
      // exam_science.hwp(저장 보존 시험용)는 뺀다: 수식이 든 문단을 고치면 엔진이 줄을 다시 나눠 한컴 저장 줄과 줄 수가 달라진다(패치 전부터, 화면 문제로 따로 기록)
      .filter((f) => /\.hwpx?$/i.test(f) && !f.includes('-password-') && f !== 'broken.hwp' && !f.includes('edited') && f !== 'exam_science.hwp')
      .map((f) => [`${dir}/${f}`, new URL(f, url)] as const);
  });

  it.each(docs)('%s', (name, url) => {
    const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(url)));
    const changed: string[] = [];
    let checked = 0;
    try {
      for (let p = 0; p < doc.getParagraphCount(0) && checked < 60; p++) {
        if (doc.getParagraphLength(0, p) < 15) continue;
        // 한/글 2024 도 이 문단을 고치면 한 줄이 된다: 저장된 두 줄은 HWP3 로 열려 굵은 글을 넓게 셀 때 나뉜 것이다
        if (name === 'samples/SO-SUEOP.hwpx' && p === 196) continue;
        const before = lineStarts(doc, p);
        if (before.length < 2) continue;
        checked++;
        noopEdit(doc, p);
        const kinds = (xs: number[]) => `${xs[0]}|${[...new Set(xs.slice(1))].join(',')}`;
        const after = lineStarts(doc, p);
        if (kinds(before) !== kinds(after)) changed.push(`문단 ${p}: [${before}] → [${after}]`);
      }
    } finally {
      doc.free();
    }
    expect(changed).toEqual([]);
  }, 300_000);
});

// 원본 rhwp #7490이 함께 고친 다른 편집 경로(합치기 되돌리기·붙여넣기·서식·표 칸 안)에서도 내어쓰기가 그대로인지 본다 (체크리스트 [131])
describe.skipIf(!existsSync(POST))('다른 편집 경로의 내어쓰기 유지 (post.hwpx)', () => {
  const open = () => new rhwp.HwpDocument(new Uint8Array(readFileSync(POST)));
  const BODY = [75.6, 116.3, 116.3];
  const meta = (json: string) => {
    const m = JSON.parse(json).removedParaMeta;
    return m === undefined ? null : JSON.stringify(m);
  };

  it('다음 문단을 합쳤다가 되돌리면 두 문단 모두 원래 모양이다', () => {
    const doc = open();
    const len = doc.getParagraphLength(0, 40);
    doc.splitParagraph(0, 40, len, meta(doc.mergeParagraph(0, 41)));
    expect(lineStarts(doc, 40)).toEqual(BODY);
    expect(lineStarts(doc, 41)).toEqual([75.6, 121.6, 121.6]);
    doc.free();
  });

  it('앞 문단에 합쳤다가 되돌려도 원래 모양이다', () => {
    const doc = open();
    const len = doc.getParagraphLength(0, 39);
    doc.splitParagraph(0, 39, len, meta(doc.mergeParagraph(0, 40)));
    expect(lineStarts(doc, 40)).toEqual(BODY);
    doc.free();
  });

  it('다른 문단 글을 붙여넣었다 지워도 원래 모양이다', () => {
    const doc = open();
    const len = doc.getParagraphLength(0, 40);
    doc.copySelection(0, 2, 0, 2, 3);
    doc.pasteInternal(0, 40, len);
    doc.deleteText(0, 40, len, 3);
    expect(lineStarts(doc, 40)).toEqual(BODY);
    doc.free();
  });

  it('굵게를 켰다 꺼도 원래 모양이다', () => {
    const doc = open();
    const len = doc.getParagraphLength(0, 40);
    doc.applyCharFormat(0, 40, 0, len, JSON.stringify({ bold: true }));
    doc.applyCharFormat(0, 40, 0, len, JSON.stringify({ bold: false }));
    expect(lineStarts(doc, 40)).toEqual(BODY);
    doc.free();
  });

  // 26번 문단 표(컨트롤 1) 첫 칸의 4번 문단: 내어쓰기 -18.6pt
  describe('표 칸 안', () => {
    const [P, C, CELL, CP] = [26, 1, 0, 4];
    const cellStarts = (doc: Doc) => {
      const page = JSON.parse(doc.getPageOfPosition(0, P)).page;
      const runs = JSON.parse(doc.getPageTextLayout(page)).runs as { parentParaIdx?: number; cellIdx?: number; cellParaIdx?: number; x: number; y: number }[];
      const byLine = new Map<number, number>();
      for (const r of runs.filter((r) => r.parentParaIdx === P && r.cellIdx === CELL && r.cellParaIdx === CP)) {
        const y = Math.round(r.y);
        byLine.set(y, Math.min(byLine.get(y) ?? Infinity, r.x));
      }
      return [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => Math.round(x * 10) / 10);
    };
    // 첫 줄 폭 567px 은 한/글 2024 PDF 실측과 같다(엔진 패치 0054, 그 전에는 가운뎃점을 넓게 재 572px)
    // 두 줄의 시작 차이 95.3px 도 같은 PDF 실측이다(엔진 패치 0065, 그 전에는 가운뎃점 ‧ 를 넓게 재 94.3px)
    const CELL_LINES = [111.5, 206.8];

    it('원본 줄 시작 위치', () => {
      expect(cellStarts(open())).toEqual(CELL_LINES);
    });

    it('칸 안에서 굵게 켰다 끄기, 붙였다 지우기, 합쳤다 되돌리기 뒤에도 그대로다', () => {
      const doc = open();
      const len = doc.getCellParagraphLength(0, P, C, CELL, CP);
      doc.applyCharFormatInCell(0, P, C, CELL, CP, 0, len, JSON.stringify({ bold: true }));
      doc.applyCharFormatInCell(0, P, C, CELL, CP, 0, len, JSON.stringify({ bold: false }));
      expect(cellStarts(doc)).toEqual(CELL_LINES);
      doc.copySelectionInCell(0, P, C, CELL, CP, 0, CP, 3);
      doc.pasteInternalInCell(0, P, C, CELL, CP, len);
      doc.deleteTextInCell(0, P, C, CELL, CP, len, 3);
      expect(cellStarts(doc)).toEqual(CELL_LINES);
      doc.splitParagraphInCell(0, P, C, CELL, CP, len, meta(doc.mergeParagraphInCell(0, P, C, CELL, CP + 1)));
      expect(cellStarts(doc)).toEqual(CELL_LINES);
      doc.free();
    });
  });
});
