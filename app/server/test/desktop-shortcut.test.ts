// 「바탕 화면 아이콘 만들기」(H28): 로그인 없이 .cmd 를 내려주고, 들어온 주소와 아이콘을 담는다. 이상한 Host 는 명령에 넣지 않는다
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shortcutCmd, shortcutHostOk } from '../src/desktop-shortcut.ts';
import { startServer } from '../src/main.ts';
import { raw, tempConfig } from './helpers.ts';

const ICO = Buffer.from([0, 0, 1, 0, 1, 2, 3, 250, 251]);
let server: Server;
let port = 0;

beforeAll(async () => {
  const config = tempConfig();
  mkdirSync(join(config.staticDir, 'web', 'app'), { recursive: true });
  writeFileSync(join(config.staticDir, 'web', 'app', 'hwpRo.ico'), ICO);
  server = await startServer(config);
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('바탕 화면 아이콘 만들기', () => {
  it('로그인 없이 .cmd 를 내려받고, 들어온 주소와 아이콘이 담긴다', async () => {
    const res = await raw(port, { path: '/hwpRo-shortcut.cmd' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('hwpRo-shortcut.cmd');
    const text = res.body.toString('utf8');
    expect(text).toContain(`$Url = 'http://127.0.0.1:${port}/'`);
    expect(text).toContain(ICO.toString('base64'));
    // cmd 가 읽는 앞머리는 영문만, 줄 끝은 CRLF
    const head = text.slice(0, text.indexOf('#HWPRO-PS#'));
    expect(head).toMatch(/^[\x20-\x7e\r\n]*$/);
    expect(text).not.toMatch(/[^\r]\n/);
    // 표지는 앞머리에 나눠 적어, 글 전체에서 한 번만 나온다
    expect(text.split('#HWPRO-PS#').length).toBe(2);
  });

  it('명령에 넣으면 안 되는 Host 는 받지 않는다', () => {
    for (const ok of ['192.168.0.10:8788', 'hwpro.example.test:8788', '[::1]:8787', 'pc-name']) expect(shortcutHostOk(ok)).toBe(true);
    for (const bad of ["a'b:1", 'a b', 'a";calc;"', 'x/y', '']) expect(shortcutHostOk(bad)).toBe(false);
    expect(shortcutCmd('https://h:1/', ICO)).toContain(`'--user-data-dir="' + $prof + '" --no-first-run --no-default-browser-check --start-maximized --app=' + $Url`);
  });
});
