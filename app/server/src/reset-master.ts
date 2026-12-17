// 마스터 비밀번호 재설정 명령(마스터 PC에서 실행). 켜져 있는 서버를 끄고, 새 비밀번호를 두 번 받아 바꾼다. 회원 목록은 그대로다
import { createInterface } from 'node:readline';
import { Auth } from './auth.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const base = `http://127.0.0.1:${config.port}`;

const isUp = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

// 서버는 회원 목록을 메모리에 들고 있다가 다시 저장하므로, 켜진 채로 파일을 바꾸면 덮어써진다. 그래서 먼저 끈다
async function stopServer(): Promise<boolean> {
  if (!(await isUp())) return true;
  console.log('켜져 있는 hwpRo 서버를 끕니다...');
  await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'x-hwpro': '1' }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (!(await isUp())) return true;
  }
  return false;
}

// 키보드로 칠 때는 글자를 화면에 보이지 않게 받는다. 파이프로 들어오면(테스트) 한 줄씩 읽는다
const piped = process.stdin.isTTY ? null : createInterface({ input: process.stdin })[Symbol.asyncIterator]();

async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  if (piped) {
    const line = await piped.next();
    process.stdout.write('\n');
    return line.done ? '' : line.value;
  }
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve) => {
    let value = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n취소했습니다.\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<number> {
  console.log('hwpRo 마스터 비밀번호 재설정');
  console.log(`작업 폴더의 회원 파일: ${config.usersFile}`);
  if (!(await stopServer())) {
    console.error('[오류] 서버가 꺼지지 않았습니다. 시작 메뉴의 "hwpRo 끄기"로 끈 뒤(run.bat 으로 쓰면 "hwpRo 서버" 창을 닫은 뒤) 다시 실행하세요.');
    return 1;
  }
  const auth = new Auth(config);
  await auth.init();
  if (auth.needsSetup()) {
    console.error('[안내] 마스터가 아직 없습니다. hwpRo를 켜면(바탕화면 hwpRo 아이콘, 또는 run.bat) 처음 설정 화면에서 비밀번호를 정할 수 있습니다.');
    return 1;
  }
  console.log('새 비밀번호를 입력하세요. 8자 이상이고, 입력한 글자는 화면에 보이지 않습니다.');
  for (let tries = 0; tries < 3; tries++) {
    const password = await askHidden('새 비밀번호: ');
    const confirm = await askHidden('한 번 더: ');
    if (password !== confirm) {
      console.log('두 비밀번호가 서로 다릅니다. 다시 입력하세요.');
      continue;
    }
    try {
      await auth.resetMasterPassword(password);
    } catch (e) {
      console.log(`${(e as Error).message} 다시 입력하세요.`);
      continue;
    }
    console.log('마스터 비밀번호를 바꿨습니다. 회원 목록은 그대로이고, 마스터의 기존 로그인은 모두 끊었습니다.');
    console.log('hwpRo를 다시 켠 뒤(설치판은 저절로 다시 켭니다. run.bat 으로 쓰면 run.bat 으로) 새 비밀번호로 로그인하세요.');
    return 0;
  }
  console.error('[오류] 세 번 실패해서 그만둡니다. 비밀번호는 바뀌지 않았습니다.');
  return 1;
}

process.exit(await main().catch((e) => {
  console.error('[오류]', e);
  return 1;
}));
