// clean.bat: 작업 폴더에서 필요 없는 것을 종류별로 보여 주고, 고른 것만 정리한다(먼저 한 벌 백업)
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { relative } from 'node:path';
import { applyClean, backupWorkDir, mb, planClean, sizeOf, workDirOf } from './workdir.mjs';

const work = workDirOf();
if (!existsSync(work)) {
  console.log(`[오류] 작업 폴더가 없습니다: ${work}`);
  process.exit(1);
}

const running = await fetch('http://127.0.0.1:8787/api/health', { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
if (running) console.log('  [안내] hwpRo 서버가 켜져 있습니다. 열어 둔 문서가 정리 대상이면 먼저 닫으세요.\n');

const groups = planClean(work);
if (groups.length === 0) {
  console.log('  정리할 것이 없습니다. 작업 폴더가 깨끗합니다.');
  process.exit(0);
}

const { out } = backupWorkDir(work);
console.log(`  정리 전에 한 벌 백업했습니다: ${out}\n`);

// 답을 한 줄씩 차례로 읽는다 (미리 들어온 줄도 잃지 않게)
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
const ask = async (q) => { process.stdout.write(q); const { value } = await lines.next(); return value ?? ''; };
for (const g of groups) {
  const size = g.paths.reduce((sum, p) => sum + sizeOf(p), 0);
  console.log(`■ ${g.title}  ${g.paths.length}개, ${mb(size)}`);
  for (const p of g.paths.slice(0, 10)) console.log(`    ${relative(work, p)}`);
  if (g.paths.length > 10) console.log(`    … 외 ${g.paths.length - 10}개`);
  const how = g.action === 'delete' ? '지울까요' : '휴지통(trash) 폴더로 옮길까요';
  const answer = (await ask(`  ${how}? (Y/N) `)).trim().toLowerCase();
  if (answer === 'y') {
    const dest = applyClean(work, g);
    console.log(dest ? `  → 옮겼습니다: ${dest}\n` : '  → 지웠습니다.\n');
  } else console.log('  → 그대로 둡니다.\n');
}
rl.close();
