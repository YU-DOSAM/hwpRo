// rhwp wasm 엔진이 Node에서 문서를 열고, 렌더하고, 잘못된 입력을 거부하는지 확인한다
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../src/engine.ts';

const rhwp = loadEngine();
const sample = (name: string) => new Uint8Array(readFileSync(new URL(`../../fixtures/samples/${name}`, import.meta.url)));

describe('엔진 초기화', () => {
  it('version()이 비어 있지 않은 문자열을 돌려준다', () => {
    expect(rhwp.version()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('여러 번 불러도 같은 엔진을 쓴다', () => {
    expect(loadEngine()).toBe(rhwp);
  });
});

describe('문서 열기와 렌더', () => {
  const cases: [file: string, pages: number, text: string][] = [
    ['253E164F57A1BC6934-empty.hwp', 2, ''],
    ['HWP5-nopassword-123456.hwp', 24, '안내문'],
    ['HWP5-nopassword-123456.hwpx', 24, '안내문'], // 한컴·HWP판과 같다 (엔진 패치 0032, 종전 23쪽)
    ['SO-SUEOP.hwp', 46, ''],
    ['SO-SUEOP.hwpx', 46, ''],
    ['footnote-01.hwp', 6, '플라스틱'],
    ['hwp-img-001.hwp', 1, ''],
  ];

  it.each(cases)('%s → %i쪽', (file, pages, text) => {
    const doc = new rhwp.HwpDocument(sample(file));
    try {
      expect(doc.pageCount()).toBe(pages);
      const svg = doc.renderPageSvg(0);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
      expect(doc.getPageText(0)).toContain(text);
    } finally {
      doc.free();
    }
  });

  it('마지막 쪽까지 렌더된다', () => {
    const doc = new rhwp.HwpDocument(sample('footnote-01.hwp'));
    try {
      expect(doc.renderPageSvg(doc.pageCount() - 1).startsWith('<svg')).toBe(true);
    } finally {
      doc.free();
    }
  });
});

describe('잘못된 입력', () => {
  it('빈 파일은 EMPTY_FILE 오류로 거부한다', () => {
    expect(() => new rhwp.HwpDocument(new Uint8Array(0))).toThrow(/EMPTY_FILE/);
  });

  it('HWP가 아닌 파일은 UNSUPPORTED_FILE_FORMAT 오류로 거부한다', () => {
    expect(() => new rhwp.HwpDocument(sample('broken.hwp'))).toThrow(/UNSUPPORTED_FILE_FORMAT/);
  });

  it('앞부분만 남은 HWP는 헤더 오류로 거부한다', () => {
    const bytes = sample('footnote-01.hwp');
    expect(() => new rhwp.HwpDocument(bytes.slice(0, bytes.length / 10))).toThrow(/헤더 오류/);
  });

  it('잘린 HWPX는 거부한다', () => {
    const bytes = sample('SO-SUEOP.hwpx');
    expect(() => new rhwp.HwpDocument(bytes.slice(0, bytes.length / 2))).toThrow(/UNSUPPORTED_FILE_FORMAT/);
  });

  // 알려진 위험을 고정해 두는 테스트. 엔진이 고쳐지면 이 테스트가 실패하므로 그때 기대값을 바꾼다
  it('[알려진 위험] 절반만 남은 HWP가 오류 없이 1쪽짜리로 열린다', () => {
    const bytes = sample('footnote-01.hwp');
    const doc = new rhwp.HwpDocument(bytes.slice(0, bytes.length / 2));
    expect(doc.pageCount()).toBe(1);
    expect(JSON.parse(doc.getValidationWarnings()).count).toBe(0);
    doc.free();
  });

  it('오류가 난 뒤에도 엔진은 계속 쓸 수 있다', () => {
    expect(() => new rhwp.HwpDocument(sample('broken.hwp'))).toThrow();
    const doc = new rhwp.HwpDocument(sample('footnote-01.hwp'));
    expect(doc.pageCount()).toBe(6);
    doc.free();
  });
});

describe('암호 문서', () => {
  const locked = () => sample('HWP5-password-123456.hwpx');

  it('비밀번호 없이 열면 거부한다', () => {
    expect(() => new rhwp.HwpDocument(locked())).toThrow(/비밀번호/);
  });

  it('틀린 비밀번호는 거부한다', () => {
    expect(() => rhwp.HwpDocument.openWithPassword(locked(), 'wrong')).toThrow(/비밀번호/);
  });

  it('맞는 비밀번호로 열린다', () => {
    const doc = rhwp.HwpDocument.openWithPassword(locked(), '123456');
    expect(doc.pageCount()).toBe(24); // 암호 없는 판과 같다 (엔진 패치 0032, 종전 23쪽)
    doc.free();
  });
});

// [엔진 패치 0028] 한컴 사각 안 숫자(U+F02B1)는 한컴 함초롬 글리프를 실측한 모양으로 그린다 (사용자 확인 2026-11-09: 옆 글자보다 작음)
describe('네모 안 숫자 크기', () => {
  it('17pt(22.67px) 글자에서 테두리 사각형이 약 0.85em, 숫자가 약 0.86em 크기로 그려진다', () => {
    const doc = rhwp.HwpDocument.createEmpty();
    doc.createBlankDocument();
    doc.insertText(0, 0, 0, '\u{F02B1} 업무');
    doc.applyCharFormat(0, 0, 0, 4, JSON.stringify({ fontSize: 1700 }));
    const svg = doc.renderPageSvg(0);
    const em = 1700 / 100 * 96 / 72;
    const rect = svg.match(/<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)" fill="none" stroke="[^"]+" stroke-width="([\d.]+)"\/>/);
    expect(rect).not.toBeNull();
    expect(Number(rect![1]) / em).toBeCloseTo(0.85, 2);
    expect(Number(rect![2]) / em).toBeCloseTo(0.845, 2);
    expect(Number(rect![3]) / em).toBeCloseTo(0.048, 2);
    const digit = svg.match(/font-size="([\d.]+)"[^>]*text-anchor="middle"[^>]*>1<\/text>/);
    expect(Number(digit![1]) / em).toBeCloseTo(0.856, 2);
    doc.free();
  });
});

describe('HTML 붙여넣기 문단 여백', () => {
  it('margin-top/bottom·margin-left·text-indent 를 문단 위아래 간격과 내어쓰기로 옮긴다', () => {
    const doc = rhwp.HwpDocument.createEmpty();
    doc.createBlankDocument();
    // 한컴 클립보드가 적는 모양: 내어쓰기는 margin-left M + text-indent -M.
    // 첫 문단은 붙여넣는 자리 문단에 합쳐져 그 모양을 따르므로 앞에 한 문단을 둔다
    const html = '<p>앞</p><p style="margin-top:15.0pt;margin-bottom:5.0pt;margin-left:37.7pt;text-indent:-37.7pt;">가나다</p>'
      + '<p style="margin-top:20px;">라마바</p>';
    doc.pasteHtml(0, 0, 0, html);
    const a = JSON.parse(doc.getParaPropertiesAt(0, 1));
    expect(a.spacingBefore).toBeCloseTo(40, 0); // 15pt
    expect(a.spacingAfter).toBeCloseTo(13.3, 0); // 5pt
    expect(a.indent).toBeCloseTo(-50.3, 0); // -37.7pt
    expect(a.marginLeft).toBe(0);
    const b = JSON.parse(doc.getParaPropertiesAt(0, 2));
    expect(b.spacingBefore).toBeCloseTo(40, 0); // 20px = 15pt
    doc.free();
  });
});
