// 머리말·꼬리말에서 떠 있는 그림 옆의 글(쪽 번호)이 그려지는지 확인한다 (engine/patches 0008, IeumOffice 0017)
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';

const rhwp = loadEngine();
const SAMPLE = new URL('../../fixtures/samples/issue7333-footer-picture.hwp', import.meta.url);

// 본문 영역(body-clip) 아래에 그려진 글자들
function footerText(svg: string): string {
  const clip = /<clipPath id="body-clip[^"]*"><rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/.exec(svg);
  const bottom = clip ? Number(clip[1]) + Number(clip[2]) : Infinity;
  return [...svg.matchAll(/<text [^>]*?y="([\d.]+)"[^>]*>([^<]*)</g)]
    .filter((m) => Number(m[1]) > bottom)
    .map((m) => m[2])
    .join('');
}

// 원본 #7333 표본: 꼬리말 문단에 떠 있는 그림과 쪽 번호가 함께 있다. 고치기 전에는 그림만 그리고 쪽 번호를 빠뜨렸다
it('꼬리말의 떠 있는 그림 옆 쪽 번호가 그려진다', () => {
  const doc = new rhwp.HwpDocument(new Uint8Array(readFileSync(SAMPLE)));
  try {
    expect(footerText(doc.renderPageSvg(1))).toBe('2');
    expect(footerText(doc.renderPageSvg(2))).toBe('3');
  } finally {
    doc.free();
  }
});
