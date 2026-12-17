// [hwpRo] 찾아가기(Alt+G)에서 문서에 표시된 쪽 번호를 실제 쪽 순서로 바꾼다 (사용자 요청 2026-11-03)
/**
 * [hwpRo] 표시 쪽 번호 n이 찍힌 쪽(0부터 센 순서). 같은 번호가 여러 번 나오면(표지 1·2쪽 뒤 본문을 1쪽부터 다시 매김)
 * 가장 긴 번호 흐름(대개 본문)에 있는 쪽을 고른다. 없으면 -1
 */
export function pageIndexOfPrinted(numbers: number[], n: number): number {
  let best = -1;
  let bestRun = -1;
  let runStart = 0;
  for (let i = 0; i <= numbers.length; i++) {
    if (i === numbers.length || (i > 0 && numbers[i] !== numbers[i - 1] + 1)) {
      // [runStart, i) 가 번호가 1씩 이어지는 한 흐름
      const at = numbers.slice(runStart, i).indexOf(n);
      if (at >= 0 && i - runStart > bestRun) {
        best = runStart + at;
        bestRun = i - runStart;
      }
      runStart = i;
    }
  }
  return best;
}
