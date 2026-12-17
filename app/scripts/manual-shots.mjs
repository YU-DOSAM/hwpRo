// 사용 설명서 그림(manual/images)을 다시 찍는다: 시험용 서버를 띄워 e2e/manual-shots.spec.ts 만 돌린다. 화면을 바꾼 뒤 돌린다
import { spawnSync } from 'node:child_process';

const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['playwright', 'test', 'e2e/manual-shots.spec.ts', '--reporter=line'], {
  stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, HWPRO_MANUAL_SHOTS: '1' },
});
process.exit(r.status ?? 1);
