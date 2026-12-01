// 화면 알림(토스트): 잠깐 떴다 사라지는 알림. 같은 글이 떠 있으면 새로 띄우지 않고 시간만 늘린다 (화면 현대화 2026-11-26)
import { ICON } from './icons.ts';

export type ToastKind = 'info' | 'ok' | 'warn' | 'error';

const MAX = 4;
const icons: Record<ToastKind, string> = { info: ICON.info, ok: ICON.check, warn: ICON.alert, error: ICON.error };

let box: HTMLElement | null = null;
const open = new Map<string, { el: HTMLElement; timer: number }>();

function container(): HTMLElement {
  if (box) return box;
  box = document.createElement('div');
  box.id = 'toasts';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  (document.querySelector('main') ?? document.body).append(box); // 편집 화면 위 가운데에 띄우려고 main 안에
  return box;
}

function close(text: string) {
  const t = open.get(text);
  if (!t) return;
  open.delete(text);
  clearTimeout(t.timer);
  t.el.classList.add('out');
  setTimeout(() => t.el.remove(), 180);
}

/** 알림을 띄운다. 오류는 8초, 나머지는 5초 뒤 사라진다(마우스를 올리면 머문다) */
export function toast(text: string, kind: ToastKind = 'info') {
  if (!text) return;
  const ms = kind === 'error' ? 8000 : 5000;
  const same = open.get(text);
  if (same) {
    clearTimeout(same.timer);
    same.timer = window.setTimeout(() => close(text), ms);
    return;
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const ico = document.createElement('span');
  ico.className = 'ico';
  ico.innerHTML = icons[kind];
  const msg = document.createElement('span');
  msg.className = 'msg';
  msg.textContent = text;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'x';
  x.setAttribute('aria-label', '알림 닫기');
  x.innerHTML = ICON.close;
  x.onclick = () => close(text);
  el.append(ico, msg, x);
  const c = container();
  c.append(el);
  const entry = { el, timer: window.setTimeout(() => close(text), ms) };
  open.set(text, entry);
  el.addEventListener('mouseenter', () => clearTimeout(entry.timer));
  el.addEventListener('mouseleave', () => { entry.timer = window.setTimeout(() => close(text), 2500); });
  // 너무 많으면 오래된 것부터 닫는다
  while (open.size > MAX) close(open.keys().next().value!);
}
