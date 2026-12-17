// E2E 서버와 테스트가 함께 쓰는 임시 작업 폴더 위치와 포트
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';

export const E2E_WORK_DIR = join(tmpdir(), 'hwpro-e2e');
export const E2E_DOCS = join(E2E_WORK_DIR, 'hwpRo-docs');
export const E2E_PORT = 4180;
export const E2E_LAN_PORT = 4181; // 회원 출입구 (같은 네트워크의 다른 PC 역할)
// 실제처럼 사설 IP로 들어온다. 127.0.0.1은 브라우저가 '안전한 주소'로 봐서 crypto.subtle 같은 기능이 열려 있어,
// 사무실 IP(http)에서만 나는 문제를 놓쳤다 (사용자 보고 2026-11-04). 사설 IP가 없는 기계에서만 127.0.0.1
const LAN_IP = Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address ?? '127.0.0.1';
export const E2E_LAN_URL = `http://${LAN_IP}:${E2E_LAN_PORT}`;
// 첫 테스트(setup.spec.ts)가 화면에서 정하는 마스터 비밀번호와, 그 로그인을 다른 테스트가 이어 쓰는 파일
export const E2E_MASTER_PW = 'e2e-master-pass';
export const E2E_MASTER_STATE = join(E2E_WORK_DIR, 'master-state.json');
