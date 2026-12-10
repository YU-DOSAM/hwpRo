// HTTPS 회원 출입구의 평문 처리: 같은 포트로 온 http 를 엿봐 /ca(사내 인증서 받기 안내)는 내주고 나머지는 https 로 돌려보낸다 (bujaRo https-sniff·ca-page 방식)
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Server, Socket } from 'node:net';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const page = (httpsUrl: string, caName: string) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>hwpRo 사내 인증서 받기</title>
<style>
body { margin: 0; font: 16px/1.6 -apple-system, 'Malgun Gothic', sans-serif; color: #1f2937; background: #f4f6fa; }
main { max-width: 560px; margin: 0 auto; padding: 16px; }
h1 { font-size: 20px; color: #1e3a8a; } h2 { font-size: 16px; margin: 18px 0 4px; }
a.btn { display: block; text-align: center; padding: 14px; border-radius: 10px; background: #2b59c3; color: #fff; text-decoration: none; font-weight: 600; margin: 10px 0; }
a.btn.sub { background: #fff; color: #2b59c3; border: 1px solid #2b59c3; }
ol { padding-left: 22px; margin: 4px 0; } li { margin: 2px 0; }
</style></head><body><main>
<h1>hwpRo 사내 인증서 받기</h1>
<p>PC(또는 폰)마다 한 번만 하면 됩니다. 이 인증서를 넣어야 hwpRo 주소가 경고 없이 열립니다.</p>
<a class="btn" href="/ca.cer">① 인증서 내려받기</a>
<h2>PC(Windows)</h2>
<ol><li>내려받은 ${esc(caName)} 을 두 번 눌러 「인증서 설치」.</li><li>「로컬 컴퓨터」 › 「모든 인증서를 다음 저장소에 저장」 › 「신뢰할 수 있는 루트 인증 기관」.</li><li>브라우저를 모두 닫았다가 다시 엽니다.</li></ol>
<h2>안드로이드</h2>
<ol><li>위 단추로 내려받습니다.</li><li>설정 검색창에 「인증서」를 넣어 「CA 인증서」를 고릅니다(삼성: 설정 › 보안 및 개인정보 보호 › 기타 보안 설정 › 기기에 저장된 인증서 설치 › CA 인증서).</li><li>경고에서 「설치」를 누르고 내려받은 ${esc(caName)} 을 고릅니다.</li></ol>
<h2>아이폰·아이패드</h2>
<ol><li>사파리로 이 쪽을 열고 위 단추를 누른 뒤 「허용」을 누릅니다.</li><li>설정 › 일반 › VPN 및 기기 관리 › 내려받은 프로파일 › 설치.</li><li>설정 › 일반 › 정보 › 인증서 신뢰 설정에서 방금 넣은 인증 기관을 켭니다.</li></ol>
<a class="btn sub" href="${esc(httpsUrl)}">② 다 했으면 hwpRo 열기</a>
<p>②가 경고 없이 열리면 끝입니다. 경고가 나오면 위 차례를 다시 보세요. 이미 bujaRo 사내 인증서를 넣은 기기라면 hwpRo 도 같은 인증서를 쓸 수 있어 바로 열릴 수 있습니다.</p>
</main></body></html>`;

/** 평문 http 요청: /ca·/ca.cer 는 내주고, 나머지는 같은 주소의 https 로 301 */
export function plainHandler(o: { caFile: string | null }) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? '');
    const path = (req.url ?? '/').split('?')[0];
    if (!host) return void res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('https:// 로 여세요.');
    if (path === '/ca' || path === '/ca.cer') {
      // 사내 인증 기관은 공개해도 되는 것이다(비밀 열쇠는 만든 뒤 지웠다). server.pfx 는 내주지 않는다
      if (!o.caFile) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('사내 인증서 파일이 없습니다. 마스터 PC 의 시작 메뉴 › hwpRo › HTTPS 인증서로 다시 만드세요.');
      const caName = o.caFile.replace(/^.*[\\/]/, '');
      if (path === '/ca.cer') {
        return void res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': `attachment; filename="${caName}"`, 'cache-control': 'no-store' }).end(readFileSync(o.caFile));
      }
      return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(`https://${host}/`, caName));
    }
    res.writeHead(301, { Location: `https://${host}${req.url ?? '/'}` }).end();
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
