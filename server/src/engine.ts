// Node에서 rhwp wasm 엔진을 한 번만 초기화해 돌려주는 모듈
import { readFileSync } from 'node:fs';
import * as rhwp from '../../vendor/rhwp/pkg/rhwp.js';

let ready = false;

export function loadEngine(): typeof rhwp {
  if (!ready) {
    rhwp.initSync({ module: readFileSync(new URL('../../vendor/rhwp/pkg/rhwp_bg.wasm', import.meta.url)) });
    ready = true;
  }
  return rhwp;
}
