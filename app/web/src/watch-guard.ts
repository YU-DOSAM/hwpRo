// 보기만 하는 사람의 편집기를 읽기 전용으로: 메뉴·도구 상자를 숨기고 글자 입력·붙여 넣기·잘라 내기·끌어 놓기·오른쪽 메뉴를 막는다.
// 스크롤·쪽 이동·글자 선택·복사는 된다. studio에는 읽기 전용 모드가 없어서, 같은 출처 iframe에 입력 차단을 건다(최종 방어선은 서버의 편집권 검사)
import type { RhwpEditor } from '../../vendor/rhwp/npm/editor/index.js';

// 읽기 전용에서도 허용하는 키: 이동, 선택 확장, 복사·전체 선택, 찾기 닫기
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Escape', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
const allowedKey = (e: KeyboardEvent) =>
  NAV_KEYS.has(e.key) || ((e.ctrlKey || e.metaKey) && !e.altKey && ['c', 'a', 'C', 'A', 'Insert'].includes(e.key));

const BLOCKED_EVENTS = ['beforeinput', 'input', 'paste', 'cut', 'drop', 'dragstart', 'compositionstart', 'compositionupdate', 'compositionend', 'contextmenu', 'dblclick'];

let watching = false;
let installed: Window | null = null;
// P4b 동시 편집: 다른 사람이 고치는 문단이면 true 를 돌려 이번 입력만 막는다(메뉴·캐럿은 그대로)
let guard: ((e: Event) => boolean) | null = null;

/** 다른 사람이 잠근 문단에서의 입력을 막는 검사를 건다 (null 이면 끈다) */
export function setEditGuard(fn: ((e: Event) => boolean) | null) {
  guard = fn;
}

function install(win: Window) {
  if (installed === win) return;
  installed = win;
  const block = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const stop = (e: Event) => {
    if (watching || guard?.(e)) block(e);
  };
  win.addEventListener('keydown', (e) => { if (!allowedKey(e) && (watching || guard?.(e))) block(e); }, true);
  win.addEventListener('keypress', stop, true);
  for (const type of BLOCKED_EVENTS) win.addEventListener(type, stop, true);
  // 입력 상자(편집기의 숨은 글자 받이)에 초점이 가면 읽기 전용으로 만들어 한글 조합 입력도 막는다
  win.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement & { readOnly?: boolean };
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) t.readOnly = watching;
  }, true);
}

export async function setWatching(editor: RhwpEditor, on: boolean) {
  const win = editor.element.contentWindow;
  if (win) install(win);
  watching = on;
  const doc = editor.element.contentDocument;
  for (const el of doc?.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input') ?? []) {
    if (el.closest('dialog, .modal, [role=dialog]')) continue;
    el.readOnly = on;
  }
  await editor.chrome.set({ menu: !on, toolbar: !on }).catch(() => {});
  // 편집기에 넣은 hwpRo 기능: 그림·도형·표를 마우스로 끌어도 움직이지 않게 하고 캐럿을 숨긴다
  (win as (Window & { rhwpStudio?: { setViewOnly?: (on: boolean) => void } }) | null)?.rhwpStudio?.setViewOnly?.(on);
}

// 받은 사본으로 다시 그릴 때 보던 자리를 지킨다: 편집기에서 가장 긴 스크롤 영역의 위치를 기억했다가 되돌린다
export function scrollPosition(editor: RhwpEditor) {
  const doc = editor.element.contentDocument;
  const area = doc
    ? [...doc.querySelectorAll<HTMLElement>('*')]
        .filter((e) => e.scrollHeight > e.clientHeight + 100 && e.clientHeight > 200)
        .sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
    : undefined;
  const top = area?.scrollTop ?? 0;
  const left = area?.scrollLeft ?? 0;
  return () => {
    if (!area?.isConnected) return;
    area.scrollTop = top;
    area.scrollLeft = left;
  };
}
