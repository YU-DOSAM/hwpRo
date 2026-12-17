// 요청으로 들어온 상대 경로를 작업 폴더 안의 실제 경로로 바꾼다. 폴더 밖으로 나가는 경로는 모두 거부한다
import { realpath, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const DOC_EXTENSIONS = ['.hwp', '.hwpx'];

export function isDocName(name: string): boolean {
  return DOC_EXTENSIONS.includes(extname(name).toLowerCase());
}

const sameCase = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

function inside(root: string, target: string): boolean {
  const r = sameCase(root);
  const t = sameCase(target);
  return t === r || t.startsWith(r.endsWith(sep) ? r : r + sep);
}

// kind가 'file'이면 HWP·HWPX 파일만, 'dir'이면 폴더만 허용한다
export async function resolveInRoot(root: string, rel: string, kind: 'file' | 'dir'): Promise<string> {
  const reject = () => new HttpError(400, 'BAD_PATH', '허용되지 않는 경로입니다.');
  if (rel.includes('\0')) throw reject();
  const normalized = rel.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) throw reject();
  const parts = normalized.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.includes('..')) throw reject();
  if (kind === 'file' && (parts.length === 0 || !isDocName(parts[parts.length - 1]))) throw reject();

  const rootReal = await realpath(root);
  let real: string;
  try {
    real = await realpath(join(rootReal, ...parts));
  } catch {
    throw new HttpError(404, 'NOT_FOUND', '파일이나 폴더가 없습니다.');
  }
  // 심볼릭 링크·정션으로 작업 폴더 밖을 가리키는 경우를 막는다
  if (!inside(rootReal, real)) throw reject();
  const info = await stat(real);
  if (kind === 'file' ? !info.isFile() : !info.isDirectory()) throw reject();
  return real;
}
