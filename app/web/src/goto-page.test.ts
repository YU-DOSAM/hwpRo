// 찾아가기(Alt+G)의 표시 쪽 번호 → 실제 쪽 고르기 (편집기 studio에 넣은 hwpRo 수정, 사용자 요청 2026-11-03)
import { describe, expect, it } from 'vitest';
import { pageIndexOfPrinted } from '../../vendor/rhwp/rhwp-studio/src/ui/goto-page-number.ts';

describe('표시 쪽 번호로 찾아가기', () => {
  it('표지 두 쪽 뒤 본문을 1쪽부터 다시 매긴 문서에서 1은 본문 첫 쪽(셋째 쪽)이다', () => {
    const biz = [1, 2, 1, 2, 3, 4]; // biz_plan.hwp
    expect(pageIndexOfPrinted(biz, 1)).toBe(2);
    expect(pageIndexOfPrinted(biz, 4)).toBe(5);
    expect(pageIndexOfPrinted(biz, 5)).toBe(-1);
  });
  it('번호가 이어지는 문서는 종전과 같다(n → n번째 쪽)', () => {
    expect(pageIndexOfPrinted([1, 2, 3, 4], 3)).toBe(2);
  });
  it('시작 번호가 1이 아니면(예: 4쪽부터) 그 번호로 찾는다', () => {
    expect(pageIndexOfPrinted([4, 5, 6], 4)).toBe(0);
    expect(pageIndexOfPrinted([4, 5, 6], 1)).toBe(-1);
  });
  it('표지가 1쪽짜리 흐름 여러 개여도 가장 긴 흐름을 고른다', () => {
    expect(pageIndexOfPrinted([1, 1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 6, 7], 2)).toBe(7);
  });
});
