// E2E용 HTTP 중계: 브라우저와 서버 사이에 두고 cut() 하면 열린 연결을 모두 끊고 새 연결도 받지 않는다(랜선을 뽑은 것과 같게).
// 브라우저 오프라인 흉내(setOffline)는 이미 열린 알림 연결(fetch 스트림)을 끊지 못한다. 출입구는 Host·Origin 이 자기 주소여야 받으므로 바꿔 넘긴다
import { createServer, request } from 'node:http';
import type { Socket } from 'node:net';

export interface Relay {
  /** 브라우저가 들어올 주소 */
  url: string;
  start(): Promise<void>;
  cut(): void;
  restore(): void;
  close(): void;
}

export function createRelay(target: string, port: number): Relay {
  const to = new URL(target);
  const socks = new Set<Socket>();
  let down = false;
  const server = createServer((req, res) => {
    const headers = { ...req.headers, host: to.host };
    if (headers.origin) headers.origin = to.origin;
    if (headers.referer) headers.referer = String(headers.referer).replace(/^http:\/\/[^/]+/, to.origin);
    const up = request({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy()); // 브라우저 쪽이 끊기면(페이지를 떠남) 서버 쪽 연결도 끊는다
    req.pipe(up);
  });
  server.on('connection', (s) => {
    if (down) {
      s.destroy();
      return;
    }
    socks.add(s);
    s.on('close', () => socks.delete(s));
  });
  return {
    url: `http://${to.hostname}:${port}`,
    start: () => new Promise<void>((resolve) => server.listen(port, to.hostname, () => resolve())),
    cut() {
      down = true;
      for (const s of socks) s.destroy();
    },
    restore() {
      down = false;
    },
    close() {
      server.close();
      for (const s of socks) s.destroy();
    },
  };
}
