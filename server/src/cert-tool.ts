// HTTPS 인증서 도구(hwpRo.exe --cert, 시작 메뉴 › HTTPS 인증서)와 설치 때 자동 준비(--cert-auto). 바뀌었으면 true (부르는 쪽이 서버를 다시 켠다)
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { certNames, checkNames, findBujaroCert, loadTls, makeCert, useBujaroCert, type BujaroCert } from './cert.ts';
import type { Config } from './config.ts';
import { lanAddresses } from './main.ts';

/** 이 PC 를 부르는 이름: PC 이름(영문일 때만)·localhost·127.0.0.1·네트워크 IP */
export const localNames = () => [...new Set([hostname(), 'localhost', '127.0.0.1', ...lanAddresses()])].filter((n) => !checkNames([n]));

const namesOf = (b: BujaroCert) => certNames(readFileSync(b.pfx), b.passphrase);

/** bujaRo 인증서를 그대로 쓸 수 있나: 이 PC 의 첫 네트워크 IP(회원 안내문 주소)가 들어 있어야 한다 */
async function bujaroFits(b: BujaroCert): Promise<string[] | null> {
  const names = await namesOf(b);
  const main = lanAddresses()[0];
  return names && (!main || names.includes(main)) ? names : null;
}

/** 설치 때: 회원 출입구가 켜져 있고 인증서가 없으면 준비한다(bujaRo 것이 맞으면 그것, 아니면 새로) */
export async function autoCert(config: Config, script: string): Promise<boolean> {
  if (config.lanPort === null || existsSync(join(config.certDir, 'cert.json'))) return false;
  const b = findBujaroCert();
  if (b && (await bujaroFits(b))) {
    useBujaroCert(config.certDir, b);
    console.log(`bujaRo 사내 인증서를 함께 씁니다 → ${config.certDir}`);
  } else {
    await makeCert({ script, dir: config.certDir, names: localNames() });
    console.log(`hwpRo 사내 인증서를 만들었습니다 → ${config.certDir}`);
  }
  return true;
}

/** 시작 메뉴 도구: 지금 인증서를 보이고, 새로 만들기(바깥 주소 더하기) 또는 bujaRo 것 쓰기 */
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
    if (now) console.log(`지금 인증서: ${now.from === 'bujaRo' ? 'bujaRo 인증서를 함께 씀' : 'hwpRo 가 만든 것'}\n  든 이름: ${nowNames.join(', ') || '(읽지 못함)'}`);
    else console.log('지금 인증서: 없음 (회원 출입구가 http)');
    console.log(`이 PC 이름·IP: ${local.join(', ')}`);
    const missing = local.filter((n) => now && !nowNames.includes(n));
    if (missing.length) console.log(`  ※ 지금 인증서에 없는 이 PC 의 이름·IP: ${missing.join(', ')} (IP 가 바뀌었거나 PC 를 옮겼으면 새로 만드세요)`);
    const b = findBujaroCert();
    const bNames = b ? await namesOf(b) : null;
    if (b) console.log(`\nbujaRo 사내 인증서를 찾았습니다: ${b.pfx}\n  든 이름: ${bNames?.join(', ') ?? '(읽지 못함)'}`);
    console.log('\n1) hwpRo 인증서 새로 만들기 (바깥 주소를 더할 수 있습니다)');
    if (b && bNames) console.log('2) bujaRo 인증서 함께 쓰기 (이미 bujaRo 인증서를 넣은 PC·폰은 할 일이 없습니다)');
    console.log('0) 그만두기');
    const pick = await ask('번호: ');
    if (pick === '2' && b && bNames) {
      useBujaroCert(config.certDir, b);
      console.log('\nbujaRo 인증서를 함께 쓰게 했습니다.');
      return true;
    }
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
    await makeCert({ script, dir: config.certDir, names });
    console.log(`만들었습니다. 든 이름: ${names.join(', ')}`);
    console.log(`회원 PC·폰은 http://${lanAddresses()[0] ?? hostname()}:${config.lanPort}/ca 에서 새 인증서를 다시 넣어야 합니다. 이전 인증서는 ${config.certDir} 의 「이전-…」 폴더에 있습니다.`);
    return true;
  } finally {
    rl.close();
  }
}
