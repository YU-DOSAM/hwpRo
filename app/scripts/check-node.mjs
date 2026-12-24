// 설치된 Node.js가 알려진 보안 결함을 고친 버전인지 확인한다 (run.bat이 서버를 켜기 전에 부른다)
// 2026-12 보안 업데이트: JSON.parse 메모리 손상(CVE-2026-143945, 26 줄만, 원격 코드 실행)과 12-09 정기 보안판(HTTP/2·TLS).
// 고친 버전은 22.24.0, 24.24.0, 26.15.1. 20·23·25는 지원이 끝나 고친 버전이 없다.
// 종료 코드 0: 괜찮음, 1: 업데이트 필요
const FIXED = { 22: [22, 24, 0], 24: [24, 24, 0], 26: [26, 15, 1] };
const RECOMMENDED = '26.15.1 이상 (LTS)';

const now = process.versions.node.split('.').map(Number);
const fixed = FIXED[now[0]];
const atLeast = (a, b) => a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] >= b[2];
const newerLine = now[0] > 26 && now[0] % 2 === 0; // 26보다 새 LTS 줄은 이 결함이 고쳐진 뒤 나온다

if (newerLine || (fixed && atLeast(now, fixed))) {
  console.log(`     Node.js ${process.versions.node} (보안 업데이트 적용됨)`);
  process.exit(0);
}
const need = fixed ? `${fixed.join('.')} 이상` : `지원이 끝난 줄이라 고친 버전이 없습니다. ${RECOMMENDED}`;
console.log('');
console.log(`[보안 경고] 지금 Node.js ${process.versions.node}에는 밖에서 서버를 멈추거나 코드를 실행할 수 있는 보안 결함이 있습니다.`);
console.log(`            필요한 버전: ${need}`);
console.log('            업데이트: 관리자 명령 창에서  winget upgrade OpenJS.NodeJS.LTS');
console.log('                      (winget이 없으면 https://nodejs.org 에서 LTS를 받아 설치)');
console.log('            업데이트한 뒤 이 창을 닫고 run.bat을 다시 실행하세요.');
process.exit(1);
