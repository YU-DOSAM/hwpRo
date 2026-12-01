// E2E용 서버. 매번 빈 임시 작업 폴더에 샘플 문서를 복사한 뒤 hwpRo 서버를 띄운다
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { E2E_LAN_PORT, E2E_WORK_DIR, E2E_PORT } from './workdir.ts';

rmSync(E2E_WORK_DIR, { recursive: true, force: true });
const docs = `${E2E_WORK_DIR}/hwpRo-docs`;
mkdirSync(`${docs}/하위 폴더`, { recursive: true });
mkdirSync(`${docs}/빈 폴더`, { recursive: true });
mkdirSync(`${docs}/공유`, { recursive: true });
for (const name of ['footnote-01.hwp', 'hwp-img-001.hwp', 'biz_plan.hwp']) {
  cpSync(new URL(`../fixtures/samples/${name}`, import.meta.url), `${docs}/${name}`);
}
cpSync(new URL('../fixtures/samples/HWP5-nopassword-123456.hwpx', import.meta.url), `${docs}/안내문.hwpx`);
cpSync(new URL('../fixtures/samples/HWP5-nopassword-123456.hwp', import.meta.url), `${docs}/하위 폴더/안내문.hwp`);
for (const name of ['편집자용.hwp', '열람자용.hwp']) cpSync(new URL('../fixtures/samples/footnote-01.hwp', import.meta.url), `${docs}/공유/${name}`);
// 이름은 .hwp인데 내용은 한컴 XML(HML)인 문서 (사용자 보고 2026-10-28, 행정안전부 고시 문서)
cpSync(new URL('../fixtures/samples/hml-aligns.hml', import.meta.url), `${docs}/공유/고시 HML.hwp`);
// 머리말·꼬리말·그림·쪽 번호가 있어 HML로는 다시 저장할 수 없는 문서 (같은 날 보고, 고치면 HWP로 저장)
cpSync(new URL('../fixtures/samples/hml-law-center-like.hml', import.meta.url), `${docs}/공유/고시 그림.hwp`);

const { loadConfig } = await import('../server/src/config.ts');
const { startServer } = await import('../server/src/main.ts');
// 편집권 자동 넘김·회수를 3초로 줄여 E2E가 기다리는 시간을 줄인다 (실제 기본값은 30초)
await startServer(loadConfig({ HWPRO_WORK_DIR: E2E_WORK_DIR, PORT: String(E2E_PORT), HWPRO_LAN_PORT: String(E2E_LAN_PORT), HWPRO_LIVE_GRACE_MS: '3000', HWPRO_LIVE_REQUEST_MS: '3000' }));
console.log(`E2E 서버 → http://127.0.0.1:${E2E_PORT} (${E2E_WORK_DIR})`);
