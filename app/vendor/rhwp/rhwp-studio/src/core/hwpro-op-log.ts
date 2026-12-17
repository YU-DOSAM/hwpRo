// [hwpRo] 함께 보기(P4a): 편집하는 사람의 편집기가 엔진(WasmBridge)을 고치는 호출을 기록하고, 보는 사람의 편집기가 같은 호출을 같은 순서로 다시 한다.
// 같은 문서에 같은 호출을 하면 같은 문서가 된다는 전제로, 문서 전체 대신 고친 내용만 주고받는다(사용자 결정 2026-11-03).
// 같게 재현할 수 없는 일(되돌리기의 스냅샷 복원, 엔진 직접 대여, 직렬화할 수 없는 인자)이 끼면 그 묶음을 unsafe로 표시해 받는 쪽이 문서 전체로 맞추게 한다

/** 엔진 호출 하나: 메서드 이름과 인자(JSON. Uint8Array는 { $bytes: base64 }) */
export interface HwproOp {
  m: string;
  a: unknown[];
  /** [P4b] 이 호출로 바뀐 본문 문단 수 (첫 인자의 구역, 바뀌지 않았으면 없음) */
  d?: number;
  /** [P4b] 공용 목록 번호를 돌려주는 호출의 반환값. 다시 할 때 다르면 뒤 편집의 인자가 틀리므로 실패로 본다 */
  r?: unknown;
  /** [P4b] 본문 글자 지우기·바꾸기가 개체(표·그림 등)를 지우지 않는다 → 그 문단의 표 칸과 함께 고쳐도 된다 */
  t?: boolean;
}

// [P4b] 본문 글자 지우기(셋째 인자 위치부터 넷째 인자 개수)가 개체 글자를 건드리지 않는가
const BODY_DELETE = new Set(['deleteText', 'replaceBodyTextLocal']);
function deletesNoControl(target: unknown, args: unknown[]): boolean {
  const [sec, para, off, count] = args as number[];
  if (![sec, para, off, count].every((v) => typeof v === 'number')) return false;
  try {
    const at = (target as { getControlTextPositions(s: number, p: number): number[] }).getControlTextPositions(sec, para);
    return !at.some((p) => p >= off && p < off + count);
  } catch {
    return false;
  }
}

export interface HwproOpBatch {
  ops: HwproOp[];
  /** true면 이 묶음만으로는 같은 문서를 만들 수 없다 → 받는 쪽은 문서 전체를 받아야 한다 */
  unsafe: boolean;
}

// 문서를 바꾸지 않는 호출(조회·그리기·내보내기·찾기·화면 설정 등). 기록하지 않는다.
// findOrCreate…(글꼴 찾기·없으면 추가)는 문서를 바꾼다. 빠지면 보는 쪽에 그 글꼴이 없어 어긋났다 (2026-11-05)
// can… 은 canUndo 같은 읽기지만 cancelDeferredPagination(쪽 배치 미루기 취소)은 상태를 바꾼다. 빠지면 보는 쪽 쪽 배치가 가끔 달라져
// 저장 뒤 어긋남이 났다 (CI·로컬 다섯 번에 한 번꼴, 2026-11-26)
const READ_PREFIX = /^(?!findOrCreate)(get|is|has|render|export|find|search|hitTest|measure|list|compute|resolve|query|can(?!cel)|check|validate|dump|debug|trace|count|navigate|moveVertical|clipboardHas|pageHas)/;
const NOT_DOCUMENT = new Set([
  'constructor', 'loadDocument', 'loadDocumentWithPassword', 'createNewDocument', 'releaseDocument',
  'setShowControlCodes', 'setShowParagraphMarks', 'setShowTransparentBorders', 'setClipEnabled',
  'clearLayerResourceCache', 'rememberRawCanvasFontDescriptor', 'setCaretPosition',
  // 엔진을 빌려 읽기만 한다(문서 상태의 지문 계산 등). 빌려서 고치는 플러그인은 hwpRo 빌드에서 뺐고, 생겨도 어긋남 검사가 잡는다
  'borrowDocumentHandle',
  // 되돌리기용 저장(읽기)은 기록하지 않는다. 저장해 둔 것으로 되돌리는 호출은 아래 UNREPRODUCIBLE
  'saveSnapshot', 'discardSnapshot', 'captureDeleteRange', 'discardDeleteFragment', 'captureSectionRaw', 'discardSectionRaw',
]);
// 이 편집기 안에만 있는 상태에 기대는 호출. 다른 편집기에서 같게 할 수 없다
const UNREPRODUCIBLE = new Set(['restoreSnapshot', 'restoreDeleteFragment', 'restoreSectionRaw']);
// [P4b] 공용 목록(글꼴·스타일·번호) 번호를 돌려주는 호출
const RETURNS_ID = new Set(['findOrCreateFontId', 'findOrCreateFontIdForLang', 'createStyle', 'createNumbering', 'ensureDefaultNumbering', 'ensureDefaultBullet']);

// [P4b] 호출이 고치는 본문 구역 (첫 인자, 또는 객체 인자의 sectionIdx)
function sectionOf(args: unknown[]): number | null {
  const a0 = args[0];
  if (typeof a0 === 'number' && Number.isInteger(a0) && a0 >= 0) return a0;
  const s = a0 && typeof a0 === 'object' ? (a0 as { sectionIdx?: unknown }).sectionIdx : undefined;
  return typeof s === 'number' && Number.isInteger(s) && s >= 0 ? s : null;
}
function paragraphCount(target: unknown, sec: number | null): number | null {
  if (sec === null) return null;
  try {
    return (target as { getParagraphCount(s: number): number }).getParagraphCount(sec);
  } catch {
    return null;
  }
}

let recording = false;
let depth = 0;
let current: HwproOpBatch = { ops: [], unsafe: false };

function encodeArg(value: unknown, batch: HwproOpBatch): unknown {
  if (value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)) return value;
  if (value instanceof Uint8Array) {
    let s = '';
    for (let i = 0; i < value.length; i += 0x8000) s += String.fromCharCode(...value.subarray(i, i + 0x8000));
    return { $bytes: btoa(s) };
  }
  if (Array.isArray(value)) return value.map((v) => encodeArg(v, batch));
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, encodeArg(v, batch)]));
  }
  batch.unsafe = true; // 함수·클래스 인스턴스 등은 옮길 수 없다
  return null;
}

function decodeArg(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeArg);
  if (value && typeof value === 'object') {
    const bytes = (value as { $bytes?: string }).$bytes;
    if (typeof bytes === 'string') return Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, decodeArg(v)]));
  }
  return value;
}

/** WasmBridge 원형의 메서드를 감싸 문서를 바꾸는 바깥 호출만 기록한다. 편집기를 켤 때 한 번 */
export function installHwproOpRecorder(proto: object): void {
  for (const name of Object.getOwnPropertyNames(proto)) {
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || typeof desc.value !== 'function' || READ_PREFIX.test(name) || NOT_DOCUMENT.has(name)) continue;
    const original = desc.value as (...args: unknown[]) => unknown;
    const wrapped = function (this: unknown, ...args: unknown[]) {
      // 바깥 호출만 기록한다(엔진 길목 안에서 다시 부르는 호출은 바깥 호출을 다시 하면 함께 일어난다)
      let op: HwproOp | null = null;
      let before: number | null = null;
      if (recording && depth === 0) {
        if (UNREPRODUCIBLE.has(name)) current.unsafe = true;
        else {
          op = { m: name, a: args.map((a) => encodeArg(a, current)) };
          current.ops.push(op);
          before = paragraphCount(this, sectionOf(args));
          if (BODY_DELETE.has(name)) {
            depth += 1; // 개체 자리 읽기는 기록하지 않는다
            try {
              if (deletesNoControl(this, args)) op.t = true;
            } finally {
              depth -= 1;
            }
          }
        }
      }
      depth += 1;
      try {
        const result = original.apply(this, args);
        if (op) {
          depth += 1; // 문단 수 세기는 기록하지 않는다
          try {
            const after = paragraphCount(this, sectionOf(args));
            if (before !== null && after !== null && after !== before) op.d = after - before;
          } finally {
            depth -= 1;
          }
          if (RETURNS_ID.has(name)) op.r = result;
        }
        return result;
      } finally {
        depth -= 1;
      }
    };
    Object.defineProperty(proto, name, { ...desc, value: wrapped });
  }
}

/** 편집권을 가진 동안 켠다. 켜거나 끌 때 쌓인 기록은 버린다 */
export function setHwproOpRecording(on: boolean): void {
  recording = on;
  current = { ops: [], unsafe: false };
}

/** [P4b] 기록이 켜져 있는가 (되돌려 다시 하는 동안 잠시 끈다) */
export function hwproOpRecording(): boolean {
  return recording;
}

/** 지금까지 쌓인 기록을 넘기고 비운다 */
export function takeHwproOps(): HwproOpBatch {
  const batch = current;
  current = { ops: [], unsafe: false };
  return batch;
}

/** 이 편집기 안에서 되돌리기처럼 같게 재현할 수 없는 일이 있었다고 표시한다 */
export function markHwproOpsUnsafe(): void {
  if (recording) current.unsafe = true;
}

/** 받은 기록을 같은 순서로 다시 한다. 하나라도 실패하면 false (받는 쪽은 문서 전체로 맞춘다) */
export function applyHwproOps(target: Record<string, unknown>, ops: HwproOp[]): boolean {
  for (const op of ops) {
    const fn = target[op.m];
    if (typeof fn !== 'function' || READ_PREFIX.test(op.m) || NOT_DOCUMENT.has(op.m) || UNREPRODUCIBLE.has(op.m)) return false;
    try {
      const result = fn.apply(target, op.a.map(decodeArg));
      // [P4b] 공용 목록 번호가 처음과 다르면 뒤 편집의 인자(번호)가 틀린다
      if ('r' in op && JSON.stringify(result) !== JSON.stringify(op.r)) {
        console.warn('[hwpRo] 다시 한 편집의 반환 번호가 처음과 다릅니다:', op.m, op.r, result);
        return false;
      }
    } catch (e) {
      console.warn('[hwpRo] 받은 편집을 적용하지 못했습니다:', op.m, e);
      return false;
    }
  }
  return true;
}
