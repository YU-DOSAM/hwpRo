// HTTPS 인증서 도구(hwpRo.exe --cert, 시작 메뉴 › HTTPS 인증서)와 설치 때 자동 준비(--cert-auto). 바뀌었으면 true (부르는 쪽이 서버를 다시 켠다)
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { certNames, certSpanDays, checkNames, hasRootKey, loadTls, makeCert } from './cert.ts';
import type { Config } from './config.ts';
import { lanAddresses } from './main.ts';

/** 이 PC 를 부르는 이름: PC 이름(영문일 때만)·localhost·127.0.0.1·네트워크 IP */
export const localNames = () => [...new Set([hostname(), 'localhost', '127.0.0.1', ...lanAddresses()])].filter((n) => !checkNames([n]));

/** 설치 때: 회원 출입구가 켜져 있고 인증서가 없으면 이 PC 의 이름·IP 로 새로 만든다 */
export async function autoCert(config: Config, script: string): Promise<boolean> {
  if (config.lanPort === null || existsSync(join(config.certDir, 'cert.json'))) return false;
  await makeCert({ script, dir: config.certDir, names: localNames() });
  console.log(`hwpRo 사내 인증서를 만들었습니다 → ${config.certDir}`);
  return true;
}

/** 시작 메뉴 도구: 지금 인증서를 보이고, 새로 만든다(바깥 주소 더하기) */
export async function certTool(config: Config, script: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (q: string) => {
    process.stdout.write(q);
    const r = await lines.next();
    if (!process.stdin.isTTY) process.stdout.write('\n');
    return r.done ? '' : r.value.trim();
  };
  try {
    console.log('hwpRo HTTPS 인증서 (회원 출입구)\n');
    if (config.lanPort === null) {
      console.log('회원 출입구가 꺼져 있어 HTTPS 를 쓰지 않습니다. 다른 PC 에서 들어오게 하려면 hwpRo 를 다시 설치하며 「다른 PC 허용」을 고르세요.');
      return false;
    }
    const local = localNames();
    const now = loadTls(config.certDir);
    const nowNames = now ? ((await certNames(now.pfx, now.passphrase)) ?? []) : [];
    if (now) console.log(`지금 인증서 든 이름: ${nowNames.join(', ') || '(읽지 못함)'}`);
    if (now && ((await certSpanDays(now.pfx, now.passphrase)) ?? 0) > 825) console.log('  ※ 이 인증서는 기간이 길어(825일 넘음) 아이폰이 믿지 않습니다. 새로 만드세요.');
    else console.log('지금 인증서: 없음 (회원 출입구가 http)');
    console.log(`이 PC 이름·IP: ${local.join(', ')}`);
    const missing = local.filter((n) => now && !nowNames.includes(n));
    if (missing.length) console.log(`  ※ 지금 인증서에 없는 이 PC 의 이름·IP: ${missing.join(', ')} (IP 가 바뀌었거나 PC 를 옮겼으면 새로 만드세요)`);
    console.log(hasRootKey(config.certDir) ? '  사내 인증 기관 열쇠가 있어, 새로 만들어도 회원 PC·폰은 다시 넣지 않아도 됩니다.' : '  새로 만들면 회원 PC·폰마다 인증서를 다시 넣어야 합니다.');
    console.log('\n1) 인증서 새로 만들기 (바깥 주소를 더할 수 있습니다)');
    console.log('0) 그만두기');
    const pick = await ask('번호: ');
    if (pick !== '1') {
      console.log('바꾸지 않았습니다.');
      return false;
    }
    const kept = nowNames.filter((n) => !local.includes(n));
    console.log('\n인터넷에서 들어오게 하려면 공유기 바깥 주소(공인 IP·도메인)를 더합니다. 이 PC 는 그 주소를 알 수 없습니다.');
    const typed = await ask(`바깥 주소를 쉼표로 적으세요${kept.length ? ` (Enter: 지금 것 그대로 ${kept.join(', ')}, - : 빼기)` : ' (없으면 Enter)'}: `);
    const extra = typed === '-' ? [] : typed ? typed.split(/[,\s]+/).filter(Boolean) : kept;
    const names = [...new Set([...local, ...extra])];
    const bad = checkNames(names);
    if (bad) {
      console.log(bad);
      return false;
    }
    console.log('\n만드는 중...');
    const { rootKept } = await makeCert({ script, dir: config.certDir, names });
    console.log(`만들었습니다. 든 이름: ${names.join(', ')}`);
    if (rootKept) console.log('사내 인증 기관은 그대로라 회원 PC·폰은 그대로 씁니다.');
    else console.log(`회원 PC·폰은 http://${lanAddresses()[0] ?? hostname()}:${config.lanPort}/ca 에서 ${now ? '새 인증서를 다시' : '인증서를'} 넣어야 합니다.${now ? ` 이전 인증서는 ${config.certDir} 의 「이전-…」 폴더에 있습니다.` : ''}`);
    return true;
  } finally {
    rl.close();
  }
}
