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

// 알려진 차이(2026-11-05 이 PC 빌드). 이 밖의 쪽이 달라지면 실패한다
// - SO-SUEOP 103: 고친 문단의 줄 끝 글자 하나가 다음 줄로 (알려진 한계 180)
// - issue7333 310: 쪽 끝의 빈 문단 311이 다음 쪽으로 넘어가 19~23쪽이 16~48px 내려간다 (24쪽부터 원래대로)
// - voucher 1257: 305쪽 끝 문단 1276의 둘째 줄이 다음 쪽으로 넘어가지 않는다 (306쪽이 한 줄 올라감)
const KNOWN: Record<string, Record<number, number[]>> = {
  'samples/SO-SUEOP.hwp': { 103: [3] },
  'samples/SO-SUEOP.hwpx': { 103: [3] },
  'samples/issue7333-footer-picture.hwp': { 310: [19, 20, 21, 22, 23] },
  'private/voucher.hwpx': { 1257: [305, 306] },
};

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
