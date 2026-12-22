// 문서 목록을 바로 고치는 알림 받기(/api/presence): '편집 중' 얼굴(editors)과 폴더 안 문서가 바뀜(files), 마스터에게는 기다리는 회원 등록 요청 수(requests). 끊기면 다시 붙고, 다시 붙으면 놓친 것을 한 번에 다시 받게 알린다
import { APP } from './tab.ts';

export function watchEditors(onEditors: (path: string, editors: string[]) => void, onReconnect: () => void, onFiles: (dir: string) => void = () => {}, onRequests: (count: number) => void = () => {}) {
  let connectedBefore = false;
  const run = async () => {
    for (;;) {
      try {
        const res = await fetch('/api/presence', { headers: APP, cache: 'no-store' });
        if (res.ok && res.body) {
          if (connectedBefore) onReconnect(); // 끊긴 동안 바뀐 것
          connectedBefore = true;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i);
              buf = buf.slice(i + 2);
              const type = /^event: (.*)$/m.exec(block)?.[1];
              const raw = /^data: (.*)$/m.exec(block)?.[1];
              if (raw === undefined) continue;
              if (type === 'files') onFiles((JSON.parse(raw) as { dir: string }).dir);
              if (type === 'requests') onRequests((JSON.parse(raw) as { count: number }).count);
              if (type !== 'editors') continue;
              const data = JSON.parse(raw) as { path: string; editors: string[] };
              onEditors(data.path, data.editors);
            }
          }
        }
      } catch {
        // 서버가 꺼졌거나 연결이 끊겼다 → 잠시 뒤 다시
      }
      // 로그인이 끊긴 동안에도 가볍게 다시 해 본다(다시 로그인하면 이어진다)
      await new Promise((r) => setTimeout(r, 3000));
    }
  };
  run();
}
