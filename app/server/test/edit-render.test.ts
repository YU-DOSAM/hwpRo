// 글자를 넣었다 지운 뒤에도 쪽 나눔·표 행 나눔(deepRFP 수정) 결과가 원본과 같은지 문서마다 확인한다 (체크리스트 [66])
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';
import { fixtureUrl } from './helpers.ts';

const rhwp = loadEngine();
type Doc = InstanceType<typeof rhwp.HwpDocument>;
type Run = { paraIdx?: number; cellIdx?: number; x: number; y: number; text: string };

// 두 쪽의 글 조각이 같은 문단·같은 글이고 위치 차이가 0.3px 이하인지 본다. 0.1px 반올림 차이는 같은 것으로 본다
function samePage(a: Doc, b: Doc, page: number): boolean {
  const ra = JSON.parse(a.getPageTextLayout(page)).runs as Run[];
  const rb = JSON.parse(b.getPageTextLayout(page)).runs as Run[];
  if (ra.length !== rb.length) return false;
  return ra.every((r, i) => {
    const o = rb[i];
    return r.paraIdx === o.paraIdx && r.cellIdx === o.cellIdx && r.text === o.text && Math.abs(r.x - o.x) <= 0.3 && Math.abs(r.y - o.y) <= 0.3;
  });
}

// 본문 0구역의 비율 위치(0.1·0.5·0.9)에서 글이 있는 문단을 고른다
function pickParas(doc: Doc): number[] {
  const n = doc.getParagraphCount(0);
  const out: number[] = [];
  for (const at of [0.1, 0.5, 0.9]) {
    let p = Math.floor(n * at);
    while (p < n && doc.getParagraphLength(0, p) === 0) p++;
    if (p < n) out.push(p);
  }
  return out;
}

// 원본과 위치가 다른 쪽 번호
function changedPages(bytes: Uint8Array, para: number): { before: number; after: number; pages: number[] } {
  const a = new rhwp.HwpDocument(bytes);
  const b = new rhwp.HwpDocument(bytes);
  const len = b.getParagraphLength(0, para);
  b.insertText(0, para, len, '가');
  b.deleteText(0, para, len, 1);
  const before = a.pageCount();
  const after = b.pageCount();
  const pages: number[] = [];
  for (let p = 0; p < Math.min(before, after); p++) if (!samePage(a, b, p)) pages.push(p);
  a.free();
  b.free();
  return { before, after, pages };
}

const file = (rel: string) => fixtureUrl(rel);

// 알려진 차이. 이 밖의 쪽이 달라지면 실패한다. SO-SUEOP 103번 문단은 엔진 패치 0053 으로 풀렸다(2026-12-30)
// footnote-01 4번 문단은 처음 열 때 한/글과 같고, 고치면 0.25px 차이로 둘째 줄 첫 글자가 올라간다([401])
const KNOWN: Record<string, Record<number, number[]>> = { 'samples/footnote-01.hwp': { 4: [0] } };

const DOCS = [
  'samples/biz_plan.hwp',
  'samples/footnote-01.hwp',
  'samples/issue7333-footer-picture.hwp',
  'samples/SO-SUEOP.hwp',
  'samples/SO-SUEOP.hwpx',
  'samples/tac-under-table.hwp',
  'samples/test-image.hwp',
  'private/gangwon.hwpx',
  'private/gongyoung.hwpx',
  'private/klid.hwpx',
  'private/nfds-rfp-original.hwpx',
  'private/post.hwpx',
  'private/ssis.hwpx',
  'private/voucher.hwpx',
];

describe('편집 뒤 쪽 나눔·표 행 나눔 유지 (글자를 넣었다 지우기)', () => {
  for (const rel of DOCS) {
    it.skipIf(!existsSync(file(rel)))(rel, () => {
      const bytes = new Uint8Array(readFileSync(file(rel)));
      const probe = new rhwp.HwpDocument(bytes);
      const paras = pickParas(probe);
      probe.free();
      expect(paras.length).toBeGreaterThan(0);
      for (const para of paras) {
        const r = changedPages(bytes, para);
        expect({ para, pages: r.after }).toEqual({ para, pages: r.before });
        expect({ para, changed: r.pages }).toEqual({ para, changed: KNOWN[rel]?.[para] ?? [] });
      }
    }, 600_000);
  }
});
