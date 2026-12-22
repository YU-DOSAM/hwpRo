// HTTPS 회원 출입구의 평문 처리: 같은 포트로 온 http 를 엿봐, 쪽을 열면 이 기기의 인증서를 확인해 https 로 넘기거나 넣는 차례를 보이고(/ca 도), 나머지는 https 로 돌려보낸다
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Server, Socket } from 'node:net';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

type Mode = 'auto' | 'ca';

/**
 * http 첫 쪽과 /ca 쪽. 브라우저가 이 기기에서 https 가 경고 없이 열리는지 뒤에서 시험한다(믿지 않는 인증서면 fetch 가 실패한다).
 * 열리면 auto 는 바로 https 로 넘기고, ca 는 「이미 들어 있음」을 보인다. 안 열리면 이 기기에 맞는 인증서 넣는 차례를 보인다
 */
const page = (mode: Mode, target: string, caName: string) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>hwpRo 사내 인증서</title>
<style>
body { margin: 0; font: 16px/1.6 -apple-system, 'Malgun Gothic', sans-serif; color: #1f2937; background: #f4f6fa; }
main { max-width: 560px; margin: 0 auto; padding: 16px; }
h1 { font-size: 20px; color: #1e3a8a; } h2 { font-size: 16px; margin: 18px 0 4px; }
.btn { display: block; box-sizing: border-box; width: 100%; text-align: center; padding: 14px; border-radius: 10px; border: 0; background: #2b59c3; color: #fff; text-decoration: none; font: inherit; font-weight: 600; margin: 10px 0; cursor: pointer; }
.btn.sub { background: #fff; color: #2b59c3; border: 1px solid #2b59c3; }
#status { padding: 10px 12px; border-radius: 8px; background: #e8eefb; }
#status[data-state="ok"] { background: #e6f6ec; color: #166534; } #status[data-state="fail"] { background: #fff4e0; color: #92400e; }
ol { padding-left: 22px; margin: 4px 0; } li { margin: 2px 0; } details { margin-top: 18px; } summary { cursor: pointer; color: #2b59c3; }
</style></head><body><main>
<h1>hwpRo</h1>
<p id="status" data-state="check">이 기기에서 hwpRo 를 안전하게 열 수 있는지 확인하는 중…</p>
<div id="ok" hidden><a class="btn" href="${esc(target)}">hwpRo 열기</a></div>
<div id="guide" hidden>
<p>처음 한 번, 이 기기(PC·폰마다)에 <b>사내 인증서</b>를 넣어야 hwpRo 가 경고 없이 열립니다.</p>
<section data-os="windows"><h2>PC(Windows)</h2>
<a class="btn" href="/ca/windows.cmd">① 「인증서 넣기」 파일 받기</a>
<ol><li>받은 파일을 엽니다. 「Windows의 PC 보호」가 나오면 「추가 정보」 › 「실행」을 누릅니다.</li><li>「이 인증서를 설치하시겠습니까?」에서 「예」를 누릅니다.</li><li>브라우저를 모두 닫았다가 다시 열고 이 주소로 다시 옵니다.</li></ol>
<details><summary>파일을 열 수 없으면(손으로 넣기)</summary><ol><li><a href="/ca.cer">인증서(${esc(caName)})</a>를 받아 두 번 눌러 「인증서 설치」.</li><li>「현재 사용자」 › 「모든 인증서를 다음 저장소에 저장」 › 「신뢰할 수 있는 루트 인증 기관」.</li><li>브라우저를 모두 닫았다가 다시 엽니다.</li></ol></details></section>
<section data-os="android"><h2>안드로이드</h2>
<a class="btn" href="/ca.cer">① 인증서 받기</a>
<ol><li>설정 검색창에 「인증서」를 넣어 「CA 인증서」를 고릅니다(삼성: 설정 › 보안 및 개인정보 보호 › 기타 보안 설정 › 기기에 저장된 인증서 설치 › CA 인증서).</li><li>경고에서 「설치」를 누르고 받은 ${esc(caName)} 을 고릅니다.</li></ol></section>
<section data-os="ios"><h2>아이폰·아이패드</h2>
<a class="btn" href="/ca.cer">① 인증서 받기</a>
<ol><li>사파리로 이 쪽을 열고 위 단추를 누른 뒤 「허용」을 누릅니다.</li><li>설정 › 일반 › VPN 및 기기 관리 › 「hwpRo 사내 인증 기관」 › 설치.</li><li>설정 › 일반 › 정보 › 인증서 신뢰 설정 › 「hwpRo 사내 인증 기관」을 켭니다. 이것까지 켜야 열립니다.</li></ol></section>
<button class="btn sub" id="again" type="button">② 다 했으면 다시 확인</button>
<details id="others"><summary>다른 기기의 차례 보기</summary></details>
</div>
<script>
(() => {
  const MODE = ${JSON.stringify(mode)}, TARGET = ${JSON.stringify(target)};
  const $ = (id) => document.getElementById(id);
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : /Windows/.test(ua) ? 'windows' : '';
  // 이 기기에 맞는 차례만 앞에 두고, 나머지는 「다른 기기의 차례 보기」 안으로
  for (const sec of document.querySelectorAll('section[data-os]')) if (os && sec.dataset.os !== os) $('others').append(sec);
  if (!os) $('others').hidden = true;
  async function check(again) {
    $('status').dataset.state = 'check';
    $('status').textContent = '이 기기에서 hwpRo 를 안전하게 열 수 있는지 확인하는 중…';
    let ok = false;
    try {
      await fetch('https://' + location.host + '/api/health', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      ok = true;
    } catch {}
    if (ok && MODE === 'auto') return location.replace(TARGET);
    $('status').dataset.state = ok ? 'ok' : 'fail';
    $('status').textContent = ok ? '이 기기에는 사내 인증서가 들어 있습니다. 바로 열 수 있습니다.' : '이 기기에는 아직 사내 인증서가 없습니다.' + (again && os === 'ios' ? ' 설치했다면 「인증서 신뢰 설정」까지 켰는지 보세요(아래 3번).' : '');
    $('ok').hidden = !ok;
    $('guide').hidden = ok;
  }
  $('again').onclick = () => check(true);
  check();
})();
</script>
</main></body></html>`;

/** Windows 「인증서 넣기」 파일: 사내 인증 기관을 지금 사용자의 「신뢰할 수 있는 루트」에 넣는다(관리자 권한 없이, Windows 가 한 번 묻는다) */
export function windowsCmd(der: Buffer): string {
  const b64 = der.toString('base64').match(/.{1,64}/g) ?? [];
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title hwpRo 사내 인증서 넣기',
    'echo hwpRo 사내 인증서를 이 PC(지금 사용자)에 넣습니다.',
    'echo Windows 가 "이 인증서를 설치하시겠습니까?" 하고 물으면 [예]를 누르세요.',
    'echo.',
    'set "F=%TEMP%\\hwpRo-root-%RANDOM%.cer"',
    '> "%F%" echo -----BEGIN CERTIFICATE-----',
    ...b64.map((l) => `>> "%F%" echo ${l}`),
    '>> "%F%" echo -----END CERTIFICATE-----',
    'certutil -user -addstore Root "%F%" >nul',
    // certutil 의 실패 코드는 음수라 「if errorlevel 1」 로는 못 잡는다
    'if not "%errorlevel%"=="0" (',
    '  echo 넣지 못했습니다. [예]를 누르지 않았다면 다시 실행하세요.',
    ') else (',
    '  echo 넣었습니다. 브라우저를 모두 닫았다가 다시 열고 hwpRo 주소로 다시 가세요.',
    ')',
    'del "%F%" >nul 2>&1',
    'echo.',
    'pause',
    '',
  ].join('\r\n');
}

/**
 * 평문 http 요청. /ca·/ca.cer·/ca/windows.cmd 는 내주고, 쪽을 여는 요청(GET·html)은 첫 쪽(인증서 확인 → https)으로,
 * 나머지(API·파일)는 같은 주소의 https 로 301
 */
export function plainHandler(o: { caFile: string | null }) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? '');
    const url = req.url ?? '/';
    const path = url.split('?')[0];
    if (!host) return void res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('https:// 로 여세요.');
    const html = (mode: Mode, target: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(mode, target, o.caFile!.replace(/^.*[\\/]/, '')));
    if (path === '/ca' || path === '/ca.cer' || path === '/ca/windows.cmd') {
      // 사내 인증 기관(.cer)은 공개해도 되는 것이다. 기관 열쇠(hwpRo-root.pfx·.key)와 server.pfx 는 내주지 않는다
      if (!o.caFile) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('사내 인증서 파일이 없습니다. 마스터 PC 의 시작 메뉴 › hwpRo › HTTPS 인증서로 다시 만드세요.');
      const caName = o.caFile.replace(/^.*[\\/]/, '');
      if (path === '/ca.cer') {
        return void res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': `attachment; filename="${caName}"`, 'cache-control': 'no-store' }).end(readFileSync(o.caFile));
      }
      if (path === '/ca/windows.cmd') {
        return void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="hwpRo-root.cmd"', 'cache-control': 'no-store' }).end(windowsCmd(readFileSync(o.caFile)));
      }
      return void html('ca', `https://${host}/`);
    }
    if (o.caFile && req.method === 'GET' && !path.startsWith('/api/') && String(req.headers.accept ?? '').includes('text/html')) return void html('auto', `https://${host}${url}`);
    res.writeHead(301, { Location: `https://${host}${url}` }).end();
  };
}

/** listen 전에 부른다. TLS 서버의 연결 처리를 엿보기 뒤로 옮기고, 첫 바이트가 TLS(22)가 아니면 평문 서버로 넘긴다 */
export function splitPlainHttp(server: Server, handler: ReturnType<typeof plainHandler>): void {
  const tls = server.listeners('connection') as Array<(s: Socket) => void>;
  server.removeAllListeners('connection');
  const plain = createServer(handler);
  server.on('connection', (sock: Socket) => {
    // 넘기기 전에 끊긴 연결의 오류가 서버를 넘어뜨리지 않게. 넘긴 뒤는 TLS·HTTP 가 제 것을 단다
    const drop = () => sock.destroy();
    sock.once('error', drop);
    sock.once('readable', function peek() {
      const b = sock.read(1) as Buffer | null;
      if (!b) return void sock.once('readable', peek);
      sock.removeListener('error', drop);
      sock.unshift(b);
      if (b[0] === 22) for (const l of tls) l.call(server, sock);
      else plain.emit('connection', sock);
    });
  });
}
