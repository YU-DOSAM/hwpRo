// backup.bat: 작업 폴더의 문서·회원 자료를 지금 한 벌 백업하고 오래된 백업을 지운다
import { existsSync } from 'node:fs';
import { backupWorkDir, KEEP_DAYS, KEEP_MIN, mb, workDirOf } from './workdir.mjs';

const work = workDirOf();
if (!existsSync(work)) {
  console.log(`[오류] 작업 폴더가 없습니다: ${work}`);
  process.exit(1);
}
try {
  const { out, size, pruned } = backupWorkDir(work);
  console.log(`  백업     ${out}  (${mb(size)})`);
  console.log(`  지운 것  ${pruned.length}벌  (${KEEP_DAYS}일 넘은 것, 최근 ${KEEP_MIN}벌은 남김)`);
} catch (e) {
  console.log(`[오류] 백업하지 못했습니다. ${e.message}`);
  process.exit(1);
}
