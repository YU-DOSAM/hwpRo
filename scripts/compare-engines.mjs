// 두 엔진 빌드(pkg 폴더)로 시험 문서를 열어 쪽 수·쪽 SVG·저장 바이트가 같은지 비교한다 (체크리스트 [68])
// node scripts/compare-engines.mjs <옛 pkg 폴더> [새 pkg 폴더, 기본 vendor/rhwp/pkg]
// 옛 빌드 꺼내기 예: git show <커밋>:vendor/rhwp/pkg/rhwp.js > 폴더/rhwp.js (rhwp_bg.wasm도 같이)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { workDirOf } from './workdir.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const [oldDir, newDir = join(root, 'vendor/rhwp/pkg')] = process.argv.slice(2);
if (!oldDir) { console.error('옛 pkg 폴더를 주세요'); process.exit(2); }
const load = async (dir) => {
  const m = await import(pathToFileURL(join(dir, 'rhwp.js')).href);
  m.initSync({ module: readFileSync(join(dir, 'rhwp_bg.wasm')) });
  return m;
};
const A = await load(oldDir);
const B = await load(newDir);
const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
let pages = 0, samePages = 0, bad = 0;
// 실제 기관 문서는 저장소 밖 작업 폴더의 fixtures-private (2026-12-01)
for (const d of [join(root, 'fixtures/samples'), process.env.HWPRO_PRIVATE_FIXTURES || join(workDirOf(), 'fixtures-private')]) {
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d)) {
    if (!/\.(hwp|hwpx|hml)$/i.test(f) || /broken|password/.test(f)) continue;
    const bytes = new Uint8Array(readFileSync(join(d, f)));
    const a = new A.HwpDocument(bytes), b = new B.HwpDocument(bytes);
    const diff = [];
    for (let p = 0; p < Math.min(a.pageCount(), b.pageCount()); p++) { pages++; if (a.renderPageSvg(p) === b.renderPageSvg(p)) samePages++; else diff.push(p); }
    const saves = ['exportHwp', 'exportHwpx'].filter((k) => !same(a[k](), b[k]()));
    const ok = a.pageCount() === b.pageCount() && !diff.length && !saves.length;
    if (!ok) bad++;
    console.log(`${ok ? '같음' : '다름'} ${d}/${f} 쪽 ${a.pageCount()}→${b.pageCount()}${diff.length ? ` 다른 쪽 ${diff.slice(0, 10).join(',')}` : ''}${saves.length ? ` 저장 다름 ${saves.join(',')}` : ''}`);
    a.free(); b.free();
  }
}
console.log(`쪽 ${pages}개 중 ${samePages}개 같음, 다른 문서 ${bad}개`);
process.exit(bad ? 1 : 0);
