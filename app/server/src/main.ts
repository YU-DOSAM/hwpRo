// hwpRo 로컬 서버 진입점. 보안 입구를 거친 요청만 파일 API와 정적 파일(웹 셸, studio)로 보낸다
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { watch } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Auth, MASTER_ID, type PublicUser } from './auth.ts';
import { certNames, checkNames, loadTls, makeCert } from './cert.ts';
import { loadConfig, type Config } from './config.ts';
import { shortcutCmd, shortcutHostOk } from './desktop-shortcut.ts';
import { loadEngine } from './engine.ts';
import { DocStore } from './files.ts';
import { plainHandler, splitPlainHttp } from './https-gate.ts';
import { LiveRooms, parseEffects, type LiveEvent } from './live.ts';
import type { Op } from '../../web/src/collab-shift.ts';
import { HttpError } from './paths.ts';
import { localNames } from './cert-tool.ts';
import { certInfo, checkDocsDir, docsDirReady, pickFolder, saveDocsDir } from './settings.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ts': 'text/plain; charset=utf-8',
};

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'TOO_LARGE', '파일이 너무 큽니다 (최대 64MB).');
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const bytes = await readBody(req, 16 * 1024);
  try {
    const body = JSON.parse(Buffer.from(bytes).toString('utf8'));
    return body && typeof body === 'object' ? body : {};
  } catch {
    throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
  }
}

const SESSION_COOKIE = 'hwpro_sid';

// 탭마다 따로 로그인한다(사용자 요청 2026-11-03). 화면은 탭 번호를 x-hwpro-tab 머리로 보내고, 서버는 그 탭의 쿠키만 읽는다.
// 그래서 새 탭은 로그인 창부터 보고, 한 브라우저의 두 탭에 서로 다른 회원이 들어올 수 있다. 머리가 없으면(옛 화면·시험) 종전 쿠키
function tabOf(req: IncomingMessage): string {
  const tab = req.headers['x-hwpro-tab'];
  return typeof tab === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(tab) ? tab : '';
}
const cookieNameOf = (req: IncomingMessage) => (tabOf(req) ? `${SESSION_COOKIE}_${tabOf(req)}` : SESSION_COOKIE);

function cookiesOf(req: IncomingMessage): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k) out.set(k, v.join('='));
  }
  return out;
}

function sessionIdOf(req: IncomingMessage): string | undefined {
  return cookiesOf(req).get(cookieNameOf(req));
}

// 세션 쿠키. 스크립트가 읽을 수 없고(HttpOnly) 다른 사이트에서 온 요청에는 붙지 않는다(SameSite=Strict).
// 탭 쿠키는 브라우저를 닫으면 사라진다(탭 번호도 탭과 함께 사라지므로). 홈 화면에 설치한 앱(x-hwpro-app)은 탭 번호를 남기므로 쿠키도 7일 남긴다.
// HTTPS 로 받았으면 https 로만 보내게 Secure 를 붙인다
const isTls = (req: IncomingMessage) => 'encrypted' in req.socket && !!req.socket.encrypted;
const keepCookie = (req: IncomingMessage) => !tabOf(req) || req.headers['x-hwpro-app'] === '1';
const sessionCookie = (req: IncomingMessage, sid: string) =>
  `${cookieNameOf(req)}=${sid}; HttpOnly; SameSite=Strict; Path=/${keepCookie(req) ? `; Max-Age=${7 * 24 * 60 * 60}` : ''}${isTls(req) ? '; Secure' : ''}`;
const clearCookieNamed = (name: string) => `${name}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
const clearCookie = (req: IncomingMessage) => clearCookieNamed(cookieNameOf(req));


const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_FAILS = 10;

const isLoopback = (addr: string | undefined) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

// 회원(편집자·열람자)에게는 문서 폴더 안의 공유 폴더만 보인다. 회원이 보낸 경로를 공유 폴더 기준 경로로 바꾼다
const inShared = (config: Config, path: string) => (path ? `${config.sharedDir}/${path}` : config.sharedDir);
const outOfShared = (config: Config, path: string) => path.slice(config.sharedDir.length + 1);

// 이 PC의 네트워크 주소(IPv4). 회원 안내문에 쓸 주소가 앞에 오도록 사설 IP(192.168 → 10 → 172.16~31) 순으로,
// 가상 어댑터(WSL·VPN 등)는 뒤로 보낸다
export function lanAddresses(): string[] {
  const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Tailscale|ZeroTier|docker|vbox|utun/i;
  const rank = (name: string, ip: string) =>
    (virtual.test(name) ? 10 : 0) +
    (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ ip: a.address, r: rank(name, a.address) })))
    .sort((a, b) => a.r - b.r)
    .map((a) => a.ip);
}

// 보안 입구. 이 출입구의 주소로 온 요청만, 그리고 API는 전용 헤더가 있고 같은 주소의 화면에서 보냈을 때만 받는다.
// 마스터 출입구는 127.0.0.1만, 회원 출입구는 이 PC의 IP·PC 이름·127.0.0.1만 받는다 (다른 이름으로 오면 DNS 리바인딩)
// 회원 출입구가 HTTPS 면 인증서에 든 이름(공인 IP·도메인 등)도 받는다 (certHosts, docs/plan-https.md)
function checkGate(req: IncomingMessage, lan: boolean, certHosts: string[] = []) {
  const port = req.socket.localPort;
  const scheme = isTls(req) ? 'https' : 'http';
  const names = lan ? ['127.0.0.1', 'localhost', ...lanAddresses(), hostname(), ...certHosts] : ['127.0.0.1', 'localhost'];
  const allowed = names.map((n) => `${n}:${port}`.toLowerCase());
  if (!allowed.includes((req.headers.host ?? '').toLowerCase())) {
    // 어느 주소로 들어왔고 어느 주소로 들어와야 하는지 함께 알린다(사용자 질문 2026-12-01: 원인을 알 수 없었다)
    const use = lan ? `${scheme}://${lanAddresses()[0] ?? hostname()}:${port}` : `http://127.0.0.1:${port}`;
    throw new HttpError(403, 'BAD_HOST', `허용되지 않는 주소(${req.headers.host ?? '없음'})로 들어온 요청입니다. ${lan ? `이 PC의 IP 주소나 PC 이름(${hostname()})으로 들어오세요. 예: ${use}` : `마스터는 이 PC에서 ${use} 로 들어오세요.`} ${lan && certHosts.length ? '바깥 주소(공인 IP·도메인)는 HTTPS 인증서에 넣은 것만 받습니다(시작 메뉴 › hwpRo › HTTPS 인증서).' : '도메인 이름·포트 포워딩·다른 서버를 거쳐 들어오면 막힙니다.'}`);
  }
  const url = req.url ?? '/';
  if (!url.startsWith('/api/') || url === '/api/health') return;
  if (req.headers['x-hwpro'] !== '1') throw new HttpError(403, 'MISSING_HEADER', 'hwpRo 앱에서 보낸 요청이 아닙니다.');
  const origin = req.headers.origin?.toLowerCase();
  if (origin && !allowed.some((a) => origin === `${scheme}://${a}`)) {
    throw new HttpError(403, 'BAD_ORIGIN', '다른 사이트에서 보낸 요청입니다.');
  }
}

const escHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// 화면 주소를 열다 막혔을 때 보이는 안내 쪽(글자만, 바깥 파일 없음)
function errorPage(res: ServerResponse, err: HttpError) {
  const title = err.code === 'BAD_HOST' ? '이 주소로는 hwpRo에 들어올 수 없습니다' : 'hwpRo 화면을 열지 못했습니다';
  res.writeHead(err.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>hwpRo</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f7fb;color:#1f2937;font:15px/1.7 'Malgun Gothic',sans-serif}
main{max-width:560px;margin:24px;padding:28px 32px;background:#fff;border-radius:16px;box-shadow:0 6px 24px rgba(15,23,42,.08)}h1{font-size:19px;margin:0 0 10px}
p{margin:0 0 10px;word-break:keep-all;overflow-wrap:anywhere}small{color:#64748b}@media(prefers-color-scheme:dark){body{background:#0b1220;color:#e5e9f2}main{background:#121a2e}small{color:#94a3b8}}</style></head>
<body><main><h1>${escHtml(title)}</h1><p>${escHtml(err.message)}</p><p><small>오류 코드 ${escHtml(err.code)} · 사용 설명서 9장 '이럴 때는'에 해결 방법이 있습니다.</small></p></main></body></html>`);
}

// 모든 응답에 붙인다. 다른 사이트가 hwpRo를 iframe에 넣어 클릭을 가로채지 못하게 하고, 파일 형식 추측과 주소 유출을 막는다
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': "frame-ancestors 'self'",
  'x-frame-options': 'SAMEORIGIN',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const isMasterId = (id: unknown) => String(id ?? '').trim().toLowerCase() === MASTER_ID.toLowerCase();
const MASTER_LOCAL_ONLY = () => new HttpError(403, 'MASTER_LOCAL_ONLY', '마스터는 마스터 PC에서만 로그인할 수 있습니다.');

// studio는 PWA라 서비스 워커로 자기 파일을 캐시한다. hwpRo는 로컬 서버라 오프라인 캐시가 쓸모없고,
// 업데이트 뒤 옛 파일을 내주어 편집기 엔진(WASM)을 못 불러오는 원인이 된다(사용자 보고 2026-10-27,
// Ctrl+Shift+R로 풀림). 그래서 등록 스크립트는 기존 등록을 지우고, 서비스 워커는 캐시를 비우고 스스로 물러난다
const STUDIO_NO_SW: Record<string, string> = {
  '/studio/registerSW.js': `if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
  if (self.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k)));
}
`,
  '/studio/sw.js': `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).then(() => self.registration.unregister()));
});
`,
};

// 이름에 내용 해시가 붙는 빌드 산출물(assets/)만 오래 캐시하고, 나머지는 매번 서버에 확인한다
const cacheControl = (pathname: string) =>
  pathname.startsWith('/assets/') || pathname.startsWith('/studio/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';

async function serveStatic(config: Config, pathname: string, res: ServerResponse) {
  const noSw = STUDIO_NO_SW[pathname];
  if (noSw !== undefined) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(noSw);
    return;
  }
  const [dir, rest] = pathname === '/studio' || pathname.startsWith('/studio/')
    ? [join(config.staticDir, 'studio'), pathname.slice('/studio'.length)]
    : [join(config.staticDir, 'web'), pathname];
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    throw new HttpError(400, 'BAD_PATH', '허용되지 않는 경로입니다.');
  }
  let file = normalize(join(dir, decoded));
  if (!file.startsWith(dir + sep) && file !== dir) throw new HttpError(400, 'BAD_PATH', '허용되지 않는 경로입니다.');
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': cacheControl(pathname) });
    res.end(body);
  } catch {
    try {
      await stat(join(config.staticDir, 'web', 'index.html'));
    } catch {
      throw new HttpError(503, 'NOT_BUILT', '화면 파일이 없습니다. 먼저 `npm run build`를 실행하세요.');
    }
    // 편집기 파일(엔진 WASM 등)이 없으면 화면에는 원인이 잘 드러나지 않으므로 서버 창에 남긴다
    if (pathname.startsWith('/studio/')) console.warn(`[경고] 편집기 파일이 없습니다: ${pathname}`);
    throw new HttpError(404, 'NOT_FOUND', '없는 경로입니다.');
  }
}

// onShutdown을 주면 POST /api/shutdown으로 서버를 끌 수 있다 (run.bat이 새 버전으로 다시 켤 때 쓴다).
// onRestart 를 주면 마스터 화면 '설정'에서 문서 폴더·인증서를 바꾼 뒤 서버를 새 설정으로 다시 켠다(runServer 가 준다).
// config.lanPort가 있으면 회원 출입구도 연다. 돌려주는 서버는 마스터 출입구이고, 회원 출입구는 그 lan이다(함께 닫힌다)
export async function startServer(config: Config, store = new DocStore(config), onShutdown?: () => void, auth = new Auth(config), live = new LiveRooms(config.live), onRestart?: () => void) {
  const engine = loadEngine();
  await store.init();
  await auth.init();
  // 설정에서 고른 문서 폴더가 아직 없으면(늦게 붙는 드라이브) 기본 폴더로 바꾸지 않고 '찾지 못함'으로 알리며 몇 초마다 다시 본다
  let docsReady = !config.docsCustom || await docsDirReady(config);
  let stopWatch: () => void = () => {};
  const docsWait = docsReady ? null : setInterval(async () => {
    if (!(await docsDirReady(config))) return;
    clearInterval(docsWait!);
    await mkdir(join(config.docsRoot, config.sharedDir), { recursive: true }).catch(() => {});
    docsReady = true;
    stopWatch = watchDocs();
    console.log(`문서 폴더를 찾았습니다 → ${config.docsRoot}`);
  }, 3000);
  if (docsReady) await mkdir(join(config.docsRoot, config.sharedDir), { recursive: true });
  else console.error(`문서 폴더를 찾지 못했습니다 → ${config.docsRoot} (드라이브가 붙으면 그때부터 씁니다)`);
  // 회원 출입구 HTTPS (작업 폴더\cert 에 인증서가 있으면). 인증서에 든 이름도 회원 출입구 주소로 받는다
  const tls = config.lanPort !== null ? loadTls(config.certDir) : null;
  const certHosts = tls ? ((await certNames(tls.pfx, tls.passphrase)) ?? []).filter((n) => n !== '127.0.0.1' && n !== 'localhost') : [];
  // 회원 출입구의 IP별 로그인 실패 제한(인터넷에 열 때 대비): 한 IP 가 15분 안에 10번 틀리면 그 IP 를 15분 막는다.
  // 비밀번호를 확인하기 전에 거절하므로 막힌 동안은 계정 잠금(5번)도 늘지 않는다
  const ipFails = new Map<string, { at: number[]; until: number }>();
  const noteIpFail = (ip: string) => {
    const now = Date.now();
    for (const [k, v] of ipFails) if (v.until <= now && v.at.every((t) => t <= now - IP_WINDOW_MS)) ipFails.delete(k);
    const rec = ipFails.get(ip) ?? { at: [], until: 0 };
    rec.at = [...rec.at.filter((t) => t > now - IP_WINDOW_MS), now];
    if (rec.at.length >= IP_MAX_FAILS) rec.until = now + IP_WINDOW_MS;
    ipFails.set(ip, rec);
  };

  // 회원 등록 요청은 한 곳(IP)에서 한 시간에 10번까지 (H39). 이미 있는 아이디라 거절된 것도 센다 — 아이디를 넣어 보며 찾아내지 못하게
  const requestTries = new Map<string, number[]>();
  const checkRequestRate = (ip: string) => {
    const since = Date.now() - 60 * 60 * 1000;
    for (const [k, v] of requestTries) if (v.every((t) => t <= since)) requestTries.delete(k);
    const at = (requestTries.get(ip) ?? []).filter((t) => t > since);
    if (at.length >= 10) throw new HttpError(429, 'IP_LOCKED', '이 곳에서 등록 요청이 많아 잠시 막았습니다. 한 시간 뒤에 다시 하세요.');
    requestTries.set(ip, [...at, Date.now()]);
  };

  // 로그인·첫 설정·비밀번호 변경·회원 관리. 처리했으면 true
  // 회원 출입구(lan)에서는 마스터 첫 설정과 마스터 로그인을 받지 않는다
  async function handleAuth(req: IncomingMessage, res: ServerResponse, url: URL, lan: boolean): Promise<boolean> {
    const sid = sessionIdOf(req);
    if (url.pathname === '/api/auth/status' && req.method === 'GET') {
      const user = auth.userForSession(sid);
      // 닫힌 탭이 남긴 쿠키 중 이제 쓸모없는 것을 지운다 (쿠키가 쌓여 요청 머리가 커지지 않게).
      // 같은 아이디 로그인으로 끊긴 탭의 쿠키는 남긴다. 그 탭이 끊긴 이유를 알려 줘야 하므로
      const stale = [...cookiesOf(req)].filter(([k, v]) =>
        k.startsWith(`${SESSION_COOKIE}_`) && k !== cookieNameOf(req) && !auth.userForSession(v) && !auth.wasReplaced(v));
      if (stale.length) res.setHeader('set-cookie', stale.map(([k]) => clearCookieNamed(k)));
      json(res, 200, {
        setupNeeded: auth.needsSetup(),
        user: lan && user?.role === 'master' ? null : user,
        local: !lan,
        replaced: !user && auth.wasReplaced(sid), // 같은 아이디로 다른 곳에서 로그인해서 이 탭이 끊겼다
      });
      return true;
    }
    if (url.pathname === '/api/auth/setup' && req.method === 'POST') {
      if (lan || !isLoopback(req.socket.remoteAddress)) throw new HttpError(403, 'LOCAL_ONLY', '마스터 첫 설정은 마스터 PC에서만 할 수 있습니다.');
      const body = await readJson(req);
      await auth.setupMaster(String(body.password ?? ''));
      const login = await auth.login('Master', String(body.password ?? ''));
      json(res, 200, { user: login.user }, { 'set-cookie': sessionCookie(req, login.sid) });
      return true;
    }
    if (url.pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await readJson(req);
      // 바깥에서 마스터 계정을 일부러 틀려 잠그지 못하도록 비밀번호를 확인하기 전에 거절한다
      if (lan && isMasterId(body.id)) throw MASTER_LOCAL_ONLY();
      const from = lan ? (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '') : 'local';
      if (lan && (ipFails.get(from)?.until ?? 0) > Date.now()) {
        throw new HttpError(429, 'IP_LOCKED', '이 곳에서 로그인 실패가 많아 15분 동안 막았습니다. 잠시 뒤에 다시 시도하세요.');
      }
      const login = await auth.login(String(body.id ?? ''), String(body.password ?? ''), from).catch((e: unknown) => {
        if (lan && e instanceof HttpError && e.code === 'INVALID_LOGIN') noteIpFail(from);
        throw e;
      });
      if (lan) ipFails.delete(from);
      json(res, 200, { user: login.user }, { 'set-cookie': sessionCookie(req, login.sid) });
      return true;
    }
    // 회원 등록 요청은 회원 출입구에서만 받는다
    if (lan && url.pathname === '/api/auth/request' && req.method === 'POST') {
      const from = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      checkRequestRate(from);
      const body = await readJson(req);
      await auth.request({ id: String(body.id ?? ''), name: String(body.name ?? ''), memo: String(body.memo ?? ''), password: String(body.password ?? '') }, from);
      json(res, 201, { ok: true });
      return true;
    }
    if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
      if (sid) await auth.logout(sid);
      json(res, 200, { ok: true }, { 'set-cookie': clearCookie(req) });
      return true;
    }
    return false;
  }

  // 로그인한 회원을 돌려준다. 첫 접속 비밀번호를 아직 안 바꿨으면 비밀번호 변경만 허용한다
  function requireUser(req: IncomingMessage, url: URL, lan: boolean): { user: PublicUser; sid: string } {
    const sid = sessionIdOf(req);
    const user = auth.userForSession(sid);
    if (!user && auth.wasReplaced(sid)) {
      throw new HttpError(401, 'LOGGED_IN_ELSEWHERE', '같은 아이디로 다른 창(또는 다른 PC)에서 로그인해서 이 창은 로그아웃되었습니다.');
    }
    if (!user || !sid) throw new HttpError(401, 'LOGIN_REQUIRED', '로그인이 필요합니다.');
    if (lan && user.role === 'master') throw MASTER_LOCAL_ONLY();
    if (user.mustChange && url.pathname !== '/api/auth/password') {
      throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', '처음 접속했습니다. 비밀번호를 먼저 바꾸세요.');
    }
    return { user, sid };
  }

  const masterOnly = (user: PublicUser) => {
    if (user.role !== 'master') throw new HttpError(403, 'MASTER_ONLY', '마스터만 할 수 있습니다.');
  };

  // 같은 문서를 연 사람들의 방 (P3 협업 v1). 알림은 SSE 형식의 스트림으로 보낸다
  // (보안 입구의 전용 헤더를 붙이려고 브라우저는 EventSource 대신 fetch 스트림으로 받는다)
  // 세션별 알림 스트림. 세션이 끊기면(로그아웃·같은 아이디 로그인·사용 중지 등) 그 세션의 스트림을 바로 닫는다
  const streams = new Map<string, Set<ServerResponse>>();
  auth.onSessionsDropped = (keys) => {
    for (const k of keys) for (const res of streams.get(k) ?? []) res.end();
  };

  function openStream(req: IncomingMessage, res: ServerResponse, key: string, user: PublicUser, sid: string, resume: string | undefined) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    const sessionKey = Auth.sessionKey(sid);
    const mine = streams.get(sessionKey) ?? new Set<ServerResponse>();
    streams.set(sessionKey, mine.add(res));
    const send = (e: LiveEvent) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e.data)}\n\n`);
    const client = live.join(key, { id: user.id, name: user.name, role: user.role }, send, resume);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(ping);
      mine.delete(res);
      if (mine.size === 0) streams.delete(sessionKey);
      live.leave(key, client);
    });
  }

  // 문서 목록의 '편집 중' 얼굴을 바로 고치는 알림 스트림 (화면 현대화 2026-11-26). 로그인한 화면마다 하나.
  // 회원에게는 공유 폴더 안 문서만, 공유 폴더 기준 경로로 보낸다(목록과 같게)
  const presence = new Set<{ send: (e: LiveEvent) => void; member: boolean }>();
  // 마스터 화면에는 기다리는 회원 등록 요청 수도 알린다 (H39)
  auth.onRequests = (count) => {
    for (const p of presence) if (!p.member) p.send({ type: 'requests', data: { count } });
  };
  live.onEditors = (path, names) => {
    const shared = path.startsWith(`${config.sharedDir}/`);
    for (const p of presence) {
      if (p.member && !shared) continue;
      p.send({ type: 'editors', data: { path: p.member ? outOfShared(config, path) : path, editors: names } });
    }
  };
  // 문서 목록 바로 고치기: 문서 폴더에서 문서·폴더가 생기거나 지워지면(휴지통·가져오기·새 문서·탐색기로 복사) 바뀐 폴더를 알린다.
  // 화면은 지금 보는 폴더일 때만 목록을 다시 받는다. 마스터가 공유 폴더 문서를 지워도 회원 목록이 새로 고칠 때까지 그대로였다 (사용자 보고 2026-12-01)
  function watchDocs(): () => void {
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const dirs = [...changed];
      changed.clear();
      for (const p of presence) {
        for (const dir of dirs) {
          if (!p.member) p.send({ type: 'files', data: { dir } });
          else if (dir === config.sharedDir) p.send({ type: 'files', data: { dir: '' } });
          else if (dir.startsWith(`${config.sharedDir}/`)) p.send({ type: 'files', data: { dir: outOfShared(config, dir) } });
        }
      }
    };
    try {
      const w = watch(config.docsRoot, { recursive: true }, (_event, name) => {
        const rel = String(name ?? '').split(sep).join('/');
        // 저장 중 임시 파일·숨김 파일은 목록에 없다
        if (!rel || /\.tmp$/i.test(rel) || rel.split('/').some((part) => part.startsWith('.'))) return;
        changed.add(rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
        timer ??= setTimeout(flush, 400);
      });
      w.on('error', () => w.close());
      return () => { w.close(); if (timer) clearTimeout(timer); };
    } catch {
      return () => {}; // 감시를 못 하면 예전처럼 새로 고칠 때 반영된다
    }
  }

  function openPresence(req: IncomingMessage, res: ServerResponse, user: PublicUser, sid: string) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    const sessionKey = Auth.sessionKey(sid);
    const mine = streams.get(sessionKey) ?? new Set<ServerResponse>();
    streams.set(sessionKey, mine.add(res));
    const entry = { send: (e: LiveEvent) => { res.write(`event: ${e.type}\ndata: ${JSON.stringify(e.data)}\n\n`); }, member: user.role !== 'master' };
    presence.add(entry);
    res.write(': hello\n\n');
    if (!entry.member) entry.send({ type: 'requests', data: { count: auth.listRequests().length } });
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(ping);
      presence.delete(entry);
      mine.delete(res);
      if (mine.size === 0) streams.delete(sessionKey);
    });
  }

  // 문서 방 API에서 쓰는 클라이언트 번호. 요청한 회원의 것이어야 한다
  const clientOf = (url: URL, key: string, user: PublicUser) => {
    const client = url.searchParams.get('client') ?? '';
    if (!live.owns(key, client, user.id)) throw new HttpError(409, 'NOT_JOINED', '문서 연결이 끊겼습니다. 문서를 다시 여세요.');
    return client;
  };

  const handler = (lan: boolean) => async (req: IncomingMessage, res: ServerResponse) => {
    try {
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
      checkGate(req, lan, lan ? certHosts : []);
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.searchParams.get('path') ?? '';

      if (url.pathname === '/api/shutdown' && req.method === 'POST' && onShutdown && !lan) {
        json(res, 200, { ok: true });
        setTimeout(onShutdown, 100);
        return;
      }
      if (url.pathname === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, engine: engine.version() });
      }
      if (url.pathname.startsWith('/api/auth/') && await handleAuth(req, res, url, lan)) return;

      // 여기부터는 로그인한 회원만
      const { user, sid } = url.pathname.startsWith('/api/') ? requireUser(req, url, lan) : { user: null, sid: '' };
      const member = user !== null && user.role !== 'master';
      const docPath = member ? inShared(config, path) : path;

      if (url.pathname === '/api/presence' && req.method === 'GET') return openPresence(req, res, user!, sid);
      if (url.pathname === '/api/auth/password' && req.method === 'POST') {
        const body = await readJson(req);
        await auth.changePassword(sid, String(body.current ?? ''), String(body.next ?? ''));
        return json(res, 200, { user: auth.userForSession(sid) });
      }
      // 회원 안내문에 쓸 회원 출입구 주소 (마스터만)
      if (url.pathname === '/api/server-info' && req.method === 'GET') {
        masterOnly(user!);
        const port = lanServer ? (lanServer.address() as AddressInfo).port : null;
        const ips = port ? lanAddresses() : [];
        // HTTPS 여도 회원에게는 http 주소 하나를 준다: 그 첫 쪽이 이 기기의 인증서를 확인해 https 로 넘기거나 넣는 차례를 보인다
        return json(res, 200, { lanUrls: ips.map((ip) => `http://${ip}:${port}/`), certGuide: !!tls });
      }
      if (url.pathname === '/api/users' && user) {
        masterOnly(user);
        if (req.method === 'GET') return json(res, 200, { users: auth.list() });
        if (req.method === 'POST') {
          const body = await readJson(req);
          const created = await auth.create(user.id, { id: String(body.id ?? ''), name: String(body.name ?? ''), role: body.role as never, memo: body.memo as string | undefined });
          return json(res, 201, created);
        }
      }
      if (url.pathname === '/api/requests' && user && req.method === 'GET') {
        masterOnly(user);
        return json(res, 200, { requests: auth.listRequests() });
      }
      const requestRoute = /^\/api\/requests\/([^/]+)(\/approve)?$/.exec(url.pathname);
      if (requestRoute && user) {
        masterOnly(user);
        const target = decodeURIComponent(requestRoute[1]);
        if (requestRoute[2] && req.method === 'POST') return json(res, 200, { user: await auth.approveRequest(user.id, target, (await readJson(req)).role as never) });
        if (!requestRoute[2] && req.method === 'DELETE') {
          await auth.rejectRequest(user.id, target);
          return json(res, 200, { ok: true });
        }
      }
      const userRoute = /^\/api\/users\/([^/]+)(\/reset)?$/.exec(url.pathname);
      if (userRoute && user) {
        masterOnly(user);
        const target = decodeURIComponent(userRoute[1]);
        if (userRoute[2] && req.method === 'POST') return json(res, 200, await auth.resetPassword(user.id, target));
        if (!userRoute[2] && req.method === 'PATCH') {
          const body = await readJson(req);
          return json(res, 200, { user: await auth.update(user.id, target, body as never) });
        }
        if (!userRoute[2] && req.method === 'DELETE') {
          await auth.remove(user.id, target);
          return json(res, 200, { ok: true });
        }
      }
      // 마스터 화면 '설정' (마스터 출입구에서만): 문서 폴더·HTTPS 인증서
      if (url.pathname.startsWith('/api/settings')) {
        masterOnly(user!);
        if (lan) throw MASTER_LOCAL_ONLY();
        const restart = () => {
          if (onRestart) setTimeout(onRestart, 300);
          return !!onRestart;
        };
        if (url.pathname === '/api/settings' && req.method === 'GET') {
          const cert = config.lanPort !== null ? await certInfo(config) : null;
          return json(res, 200, {
            workDir: config.workDir, docsDir: config.docsRoot, defaultDocsDir: config.defaultDocsRoot, docsCustom: config.docsCustom, docsReady,
            sharedDir: config.sharedDir, lanPort: config.lanPort, cert, localNames: config.lanPort !== null ? localNames() : [], openers: live.openers(),
            canPick: process.platform === 'win32' && !process.env.HWPRO_SERVICE,
          });
        }
        if (url.pathname === '/api/settings/docs-dir' && req.method === 'POST') {
          const body = await readJson(req);
          const next = body.reset ? null : await checkDocsDir(config, String(body.path ?? ''));
          await saveDocsDir(config, next);
          await auth.audit(user!.id, 'settings-docs-dir', { from: config.docsRoot, to: next ?? config.defaultDocsRoot });
          return json(res, 200, { docsDir: next ?? config.defaultDocsRoot, restarting: restart() });
        }
        if (url.pathname === '/api/settings/pick-folder' && req.method === 'POST') {
          return json(res, 200, { path: await pickFolder(config.docsRoot) });
        }
        if (url.pathname === '/api/settings/cert' && req.method === 'POST') {
          if (config.lanPort === null) throw new HttpError(409, 'LAN_OFF', '회원 출입구가 꺼져 있어 HTTPS 를 쓰지 않습니다.');
          const body = await readJson(req);
          const extra = Array.isArray(body.extra) ? body.extra.map((n) => String(n).trim()).filter(Boolean) : [];
          const names = [...new Set([...localNames(), ...extra])];
          const why = checkNames(names);
          if (why) throw new HttpError(400, 'BAD_CERT_NAME', why);
          const { rootKept } = await makeCert({ script: config.certScript, dir: config.certDir, names });
          await auth.audit(user!.id, 'settings-cert', { names, rootKept });
          return json(res, 200, { names, rootKept, restarting: restart() });
        }
        throw new HttpError(404, 'NOT_FOUND', '없는 설정입니다.');
      }
      // 고른 문서 폴더를 찾지 못한 동안은 문서를 다루지 않는다(엉뚱한 곳에 저장되지 않게)
      if (!docsReady && url.pathname.startsWith('/api/') && url.pathname !== '/api/presence') {
        throw new HttpError(503, 'DOCS_MISSING', `문서 폴더(${config.docsRoot})를 찾지 못했습니다. 드라이브가 연결됐는지 확인하세요. 연결되면 저절로 다시 씁니다.`);
      }
      if (url.pathname === '/api/files' && req.method === 'GET') {
        const dir = url.searchParams.get('dir') ?? '';
        // 문서마다 지금 고치고 있는 사람 이름 (목록의 얼굴 동그라미)
        const withEditor = (e: { path: string; kind: string }) => ({ ...e, ...(e.kind === 'file' && live.editorsOf(e.path).length ? { editors: live.editorsOf(e.path) } : {}) });
        if (!member) return json(res, 200, { root: await store.rootPath(), entries: (await store.list(dir)).map(withEditor) });
        // mine: 이 편집자가 올리거나 만든 문서(지울 수 있다, H34)
        const entries = (await store.list(inShared(config, dir))).map(withEditor)
          .map((e) => ({ ...e, path: outOfShared(config, e.path), ...(e.kind === 'file' && store.ownerOf(e.path) === user!.id ? { mine: true } : {}) }));
        return json(res, 200, { root: `${config.sharedDir} 폴더`, entries });
      }
      // 가져오기·새 문서: 마스터와 편집자(공유 폴더 안에만). 편집자가 넣은 문서는 그 사람을 적어 두어 그 사람도 지울 수 있게 한다(사용자 요청 2026-12-19, H34)
      const putIn = async (made: string, action: string) => {
        await store.setOwner(made, member ? user!.id : null);
        if (member) await auth.audit(user!.id, action, { path: made });
        return json(res, 201, { path: member ? outOfShared(config, made) : made });
      };
      const intoDir = () => {
        if (user!.role === 'viewer') throw new HttpError(403, 'READ_ONLY', '열람자는 문서를 넣을 수 없습니다.');
        const dir = url.searchParams.get('dir') ?? '';
        return member ? inShared(config, dir) : dir;
      };
      if (url.pathname === '/api/import' && req.method === 'POST') {
        const dir = intoDir();
        const bytes = await readBody(req, config.maxUploadBytes);
        return putIn(await store.import(url.searchParams.get('name') ?? '', bytes, dir), 'doc-import');
      }
      if (url.pathname === '/api/new' && req.method === 'POST') {
        // 새 문서: 엔진으로 빈 문서를 만들어 가져오기와 같은 길로 지금 보는 폴더(dir, 비면 맨 위)에 넣는다(같은 이름이 있으면 '(2)').
        // 사용자 요청 2026-11-10, 지금 폴더에는 2026-11-27(가져오기와 맞춤)
        const dir = intoDir();
        const asked = (url.searchParams.get('name') ?? '').trim().replace(/^.*[\\/]/, '') || '새 문서';
        const name = /\.(hwp|hwpx)$/i.test(asked) ? asked : `${asked}.hwp`;
        const blank = engine.HwpDocument.createEmpty();
        try {
          blank.createBlankDocument();
          const bytes = name.toLowerCase().endsWith('.hwpx') ? blank.exportHwpx() : blank.exportHwp();
          return putIn(await store.import(name, bytes, dir), 'doc-new');
        } finally {
          blank.free();
        }
      }
      if (url.pathname === '/api/file' && req.method === 'GET') {
        const doc = await store.read(docPath);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          etag: doc.etag,
          'x-hwpro-pages': String(doc.pages),
          ...(doc.suspect ? { 'x-hwpro-suspect': JSON.stringify(doc.suspect) } : {}),
          ...(doc.tracked ? { 'x-hwpro-tracked': '1' } : {}),
          ...(doc.trackingOn ? { 'x-hwpro-tracking-on': '1' } : {}),
        });
        return res.end(doc.bytes);
      }
      if (url.pathname === '/api/file' && req.method === 'PUT') {
        if (user!.role === 'viewer') throw new HttpError(403, 'READ_ONLY', '열람자는 문서를 저장할 수 없습니다.');
        // 편집권을 가진 사람이 있으면 그 사람만 저장한다
        const key = await store.docKey(docPath);
        const client = String(req.headers['x-hwpro-client'] ?? '') || undefined;
        live.canSave(key, client, user!.id);
        const bytes = await readBody(req, config.maxUploadBytes);
        const saved = await store.write(docPath, bytes, {
          ifMatch: req.headers['if-match'],
          force: req.headers['x-hwpro-force'] === '1',
          confirm: req.headers['x-hwpro-confirm'] === '1',
        });
        // 편집기가 저장 파일에 찍은 캐럿. 보는 사람이 같은 캐럿으로 내보내 지문을 비교한다 (P4a 어긋남 검사)
        const caret = /^(\d+),(\d+),(\d+)$/.exec(String(req.headers['x-hwpro-caret'] ?? ''));
        // 저장 바이트가 담은 편집 기록 번호. 편집하는 쪽이 정확히 알 때만 보낸다(-1 = 모름 → 보는 쪽은 이 저장으로 어긋남을 검사하지 않는다)
        const rev = /^-?\d+$/.test(String(req.headers['x-hwpro-rev'] ?? '')) ? Number(req.headers['x-hwpro-rev']) : undefined;
        live.saved(key, client, saved.etag, caret ? caret.slice(1).map(Number) : null, rev);
        return json(res, 200, saved, { etag: saved.etag });
      }
      // 문서 방(P4b 동시 편집): 알림 스트림, 커서(문단 잠금), 편집 묶음·사본 올리기·받기
      if (url.pathname.startsWith('/api/live')) {
        const key = await store.docKey(docPath);
        if (url.pathname === '/api/live' && req.method === 'GET') {
          return openStream(req, res, key, user!, sid, url.searchParams.get('resume') ?? undefined);
        }
        if (url.pathname === '/api/live/doc' && req.method === 'GET') {
          const latest = live.latest(key);
          if (!latest) throw new HttpError(404, 'NO_LIVE', '실시간 사본이 없습니다.');
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-hwpro-rev': String(latest.rev) });
          return res.end(latest.bytes);
        }
        // 이 번호 다음부터의 편집 기록 (P4a). 기록만으로 따라잡을 수 없으면 409 → 문서 전체부터 받는다
        if (url.pathname === '/api/live/ops' && req.method === 'GET') {
          const ops = live.opsSince(key, Number(url.searchParams.get('since') ?? -1));
          if (!ops) throw new HttpError(409, 'SNAPSHOT_NEEDED', '문서 전체부터 받아야 합니다.');
          return json(res, 200, { ops });
        }
        if (req.method === 'POST') {
          const client = clientOf(url, key, user!);
          const num = (name: string) => {
            const v = url.searchParams.get(name);
            if (v === null || !/^\d+$/.test(v)) throw new HttpError(400, 'BAD_REQUEST', `${name} 번호가 없습니다.`);
            return Number(v);
          };
          const jsonBody = async () => {
            const body = await readBody(req, config.maxUploadBytes);
            try {
              return { size: body.length, data: JSON.parse(Buffer.from(body).toString('utf8')) as Record<string, unknown> };
            } catch {
              throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
            }
          };
          // 확정 상태의 문서 전체 (처음 연 사람·대표). rev = 그 문서의 서버 번호
          if (url.pathname === '/api/live/checkpoint') {
            const bytes = await readBody(req, config.maxUploadBytes);
            return json(res, 200, { rev: live.checkpoint(key, client, num('rev'), bytes) });
          }
          // 문서를 통째로 바꾼 편집. base = 보낸 사람이 마지막으로 반영한 서버 번호
          if (url.pathname === '/api/live/doc') {
            const bytes = await readBody(req, config.maxUploadBytes);
            return json(res, 200, { rev: live.replace(key, client, num('base'), bytes) });
          }
          if (url.pathname === '/api/live/ops') {
            const base = num('base');
            const { size, data } = await jsonBody();
            if (!Array.isArray(data.ops) || !data.ops.every((o) => o && typeof (o as Op).m === 'string' && Array.isArray((o as Op).a))) {
              throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
            }
            const ops = data.ops as Op[];
            return json(res, 200, { rev: live.pushOps(key, client, base, ops, parseEffects(data.effects, ops.length), size) });
          }
          if (url.pathname === '/api/live/cursor') {
            const { data } = await jsonBody();
            const c = data.cursor as Record<string, unknown> | null;
            const ok = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
            if (c !== null && !(c && ok(c.sec) && ok(c.lo) && ok(c.hi))) throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
            const cell = c?.cell as Record<string, unknown> | undefined;
            if (cell !== undefined && cell !== null && !(ok(cell.ctrl) && ok(cell.cell))) throw new HttpError(400, 'BAD_JSON', '요청 형식이 올바르지 않습니다.');
            const cursor = c === null ? null : {
              sec: c.sec as number, lo: c.lo as number, hi: c.hi as number,
              ...(cell ? { cell: { ctrl: cell.ctrl as number, cell: cell.cell as number } } : c.text === true ? { text: true } : {}),
            };
            return json(res, 200, live.cursor(key, client, num('rev'), cursor));
          }
          if (url.pathname === '/api/live/resync') {
            live.requestResync(key, client);
            return json(res, 200, { ok: true });
          }
        }
      }
      if (url.pathname === '/api/file' && req.method === 'DELETE') {
        if (!member) return json(res, 200, { trashedTo: await store.trash(path) });
        // 편집자는 자기가 올리거나 만든 문서만(H34). 휴지통 자리(작업 폴더 경로)는 알리지 않는다
        if (user!.role === 'viewer' || store.ownerOf(await store.docKey(docPath)) !== user!.id) {
          throw new HttpError(403, 'NOT_OWNER', '직접 올리거나 새로 만든 문서만 지울 수 있습니다. 다른 문서는 마스터에게 부탁하세요.');
        }
        await store.trash(docPath);
        await auth.audit(user!.id, 'doc-trash', { path: docPath });
        return json(res, 200, { trashedTo: null });
      }
      if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'NOT_FOUND', '없는 API입니다.');
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD', '허용되지 않는 요청입니다.');
      // 로그인 화면의 「바탕 화면 아이콘 만들기」. 들어온 주소를 그대로 담는다(H28)
      if (url.pathname === '/hwpRo-shortcut.cmd') {
        const host = req.headers.host ?? '';
        if (!shortcutHostOk(host)) throw new HttpError(400, 'BAD_HOST', '들어온 주소를 알 수 없어 만들 수 없습니다.');
        const ico = await readFile(join(config.staticDir, 'web', 'app', 'hwpRo.ico'));
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="hwpRo-shortcut.cmd"', 'cache-control': 'no-store' });
        return void res.end(shortcutCmd(`${isTls(req) ? 'https' : 'http'}://${host}/`, ico));
      }
      await serveStatic(config, url.pathname, res);
    } catch (e) {
      const err = e instanceof HttpError ? e : new HttpError(500, 'INTERNAL', `서버 오류: ${(e as Error).message}`);
      // 받는 도중 브라우저가 연결을 끊은 것(탭 닫기 등, HTTPS 에서 잦다)은 서버 오류가 아니라 기록하지 않는다
      if (err.status === 500 && (e as NodeJS.ErrnoException).code !== 'ECONNRESET') console.error(e);
      // 브라우저가 화면(문서 주소)을 열다 막히면 읽을 수 있는 안내 쪽으로. 전에는 JSON 글자가 그대로 보였다(BAD_HOST 등, 2026-12-02)
      const wantsPage = req.method === 'GET' && !(req.url ?? '').startsWith('/api/') && String(req.headers.accept ?? '').includes('text/html');
      if (!res.headersSent && wantsPage) errorPage(res, err);
      else if (!res.headersSent) json(res, err.status, { error: err.code, message: err.message });
      else res.end();
      req.resume();
    }
  };

  const listen = (server: Server, port: number, host: string) => new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const server = createServer(handler(false));
  let lanServer: Server | null = null;
  await listen(server, config.port, '127.0.0.1');
  if (config.lanPort !== null) {
    if (tls) {
      lanServer = createHttpsServer({ pfx: tls.pfx, passphrase: tls.passphrase }, handler(true));
      // 같은 포트로 온 평문 http(옛 즐겨찾기)는 /ca 말고 https 로 돌려보낸다. 포트·방화벽 규칙을 새로 열지 않는다
      splitPlainHttp(lanServer, plainHandler({ caFile: tls.caFile }));
    } else lanServer = createServer(handler(true));
    await listen(lanServer, config.lanPort, '0.0.0.0').catch((e) => {
      server.close();
      throw e;
    });
    server.on('close', () => lanServer!.close());
  }
  if (docsReady) stopWatch = watchDocs();
  server.on('close', () => { stopWatch(); if (docsWait) clearInterval(docsWait); });
  return Object.assign(server, { lan: lanServer, lanTls: !!tls });
}

/** 두 출입구를 닫고 열린 연결(알림 스트림 등)을 끊는다. 설정을 바꿔 다시 켤 때 쓴다 */
async function closeServer(server: Server & { lan: Server | null }) {
  const done = new Promise<void>((r) => server.once('close', () => r()));
  server.close();
  server.lan?.close();
  server.closeAllConnections();
  server.lan?.closeAllConnections();
  await Promise.race([done, new Promise((r) => setTimeout(r, 3000))]);
}

// 서버를 켜고 주소를 알린다. npm run server(아래)와 설치판 exe(entry.ts --serve)가 함께 쓴다.
// 마스터 화면 '설정'에서 문서 폴더·인증서를 바꾸면 같은 프로세스 안에서 두 출입구를 닫고 새 설정으로 다시 연다
export async function runServer(): Promise<void> {
  const config = loadConfig();
  let server: Awaited<ReturnType<typeof startServer>>;
  const restart = async () => {
    console.log('설정이 바뀌어 서버를 다시 켭니다.');
    await closeServer(server);
    await runServer();
  };
  server = await startServer(config, undefined, () => {
    console.log('종료 요청을 받아 서버를 끕니다.');
    process.exit(0);
  }, undefined, undefined, () => void restart().catch((e) => {
    console.error('다시 켜지 못했습니다:', e);
    process.exit(1);
  })).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE') console.error(`포트 ${(e as { port?: number }).port ?? config.port}을(를) 이미 쓰고 있습니다. hwpRo 서버가 이미 켜져 있다면 그 창을 쓰거나 닫은 뒤 다시 실행하세요.`);
    else console.error(e);
    process.exit(1);
  });
  const port = (server.address() as AddressInfo).port;
  console.log(`hwpRo 실행 중 → http://127.0.0.1:${port}`);
  if (server.lan) {
    const lanPort = (server.lan.address() as AddressInfo).port;
    const urls = lanAddresses().map((ip) => `${server.lanTls ? 'https' : 'http'}://${ip}:${lanPort}`);
    console.log(`회원 접속 주소(같은 네트워크) → ${urls.join('  ') || '(네트워크 주소를 찾지 못했습니다)'}`);
    if (server.lanTls) console.log(`회원이 처음 한 번 사내 인증서를 넣는 곳 → http://${lanAddresses()[0] ?? hostname()}:${lanPort}/ca`);
  }
  console.log(`문서 폴더 → ${config.docsRoot}`);
  console.log(`백업 폴더 → ${config.backupDir}`);
}

// import.meta.main은 Node 24부터라서, Node 22에서도 동작하도록 실행 파일 경로로 판단한다
if (process.argv[1] === fileURLToPath(import.meta.url)) await runServer();
