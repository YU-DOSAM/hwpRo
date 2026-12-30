// 설치 파일 꾸러미와 결과를 둘 폴더. 저장소(OneDrive) 밖 작업 폴더의 dist 가 기본이다(사용자 요청 2026-12-01: 저장소 용량 줄이기).
// HWPRO_RELEASE_DIR 로 바꿀 수 있다
import { join } from 'node:path';
import { DEV_DIR } from '../scripts/workdir.mjs';

export const RELEASE = process.env.HWPRO_RELEASE_DIR || join(DEV_DIR, 'dist');
