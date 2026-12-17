// 왼쪽 패널의 너비 조절(경계 끌기·←/→)과 숨기기·펼치기, 그 상태를 이 브라우저에 기억한다
const KEY = 'hwpro.side';
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MIN_EDITOR = 400; // 편집 화면에 최소한 남길 너비
const STEP = 16;

const body = document.body;
const splitter = document.getElementById('splitter') as HTMLElement;
const dot = document.querySelector('#rail .dot') as HTMLElement;

let width = DEFAULT_WIDTH;
let hidden = false;

const clamp = (w: number) => Math.round(Math.max(MIN_WIDTH, Math.min(w, window.innerWidth - MIN_EDITOR)));

function apply() {
  body.style.setProperty('--side-w', `${clamp(width)}px`);
  body.classList.toggle('side-hidden', hidden);
  splitter.setAttribute('aria-valuenow', String(clamp(width)));
}

function remember() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ width, hidden }));
  } catch {
    // 저장소를 못 쓰는 환경(사생활 보호 창 등)에서는 이번 창에서만 유지한다
  }
}

function set(next: { width?: number; hidden?: boolean }) {
  if (next.width !== undefined) width = clamp(next.width);
  if (next.hidden !== undefined) hidden = next.hidden;
  apply();
  remember();
}

// 저장 상태(#status)를 숨긴 패널의 띠에도 점으로 보여 준다. 사용자가 손써야 하는 상태면 패널을 펼친다(해결 버튼이 패널 안에 있다)
function followStatus(status: HTMLElement) {
  const state = status.hidden ? 'idle' : (status.dataset.state ?? 'idle');
  dot.dataset.state = state;
  dot.title = status.hidden ? '' : `저장 상태: ${status.textContent}`;
  if (hidden && (state === 'confirm' || state === 'conflict' || state === 'failed')) set({ hidden: false });
}

export function initLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof saved.width === 'number') width = saved.width;
    hidden = saved.hidden === true;
  } catch {
    // 기억한 값이 없거나 깨졌으면 기본값
  }
  apply();

  const status = document.getElementById('status') as HTMLElement;
  new MutationObserver(() => followStatus(status)).observe(status, {
    attributes: true,
    attributeFilter: ['data-state', 'hidden'],
    characterData: true,
    childList: true,
    subtree: true,
  });

  document.getElementById('btn-hide-side')!.addEventListener('click', () => set({ hidden: true }));
  document.getElementById('btn-show-side')!.addEventListener('click', () => set({ hidden: false }));
  window.addEventListener('resize', apply);

  splitter.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    body.classList.add('resizing'); // 끄는 동안 편집기 iframe이 마우스를 가져가지 않게 한다
    const move = (ev: PointerEvent) => {
      width = clamp(ev.clientX);
      apply();
    };
    const end = () => {
      body.classList.remove('resizing');
      splitter.removeEventListener('pointermove', move);
      remember();
    };
    splitter.addEventListener('pointermove', move);
    splitter.addEventListener('pointerup', end, { once: true });
    splitter.addEventListener('pointercancel', end, { once: true });
  });
  splitter.addEventListener('dblclick', () => set({ width: DEFAULT_WIDTH }));
  splitter.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') set({ width: width - STEP });
    else if (e.key === 'ArrowRight') set({ width: width + STEP });
    else if (e.key === 'Home' || e.key === 'Enter') set({ width: DEFAULT_WIDTH });
    else return;
    e.preventDefault();
  });
}
