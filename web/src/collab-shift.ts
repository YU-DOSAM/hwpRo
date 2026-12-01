// 동시 편집(P4b): 편집 기록(엔진 길목 호출)이 어느 본문 문단을 건드리는지 정하고, 다른 사람의 편집으로 문단 수가 바뀌면 문단 번호를 옮긴다.
// 문단 잠금 덕분에 두 사람이 같은 문단을 건드리지 않으므로 '그 편집이 건드린 마지막 문단보다 뒤 문단은 문단 수 변화만큼 옮긴다'로 충분하다

export interface Op {
  m: string;
  a: unknown[];
  /** 이 편집으로 바뀐 본문 문단 수 (편집기 기록기가 잰다) */
  d?: number;
  /** 본문 글자 지우기가 개체(표 등)를 지우지 않는다 (편집기 기록기가 본다) */
  t?: boolean;
}

/**
 * 편집 하나가 본문에 준 영향. 같은 구역(sec)의 문단 lo~hi(편집 전 번호)를 건드렸고, hi 보다 뒤 문단은 d 만큼 옮겨졌다.
 * 표 칸·각주 안 편집은 그 표·각주가 든 본문 문단을 건드린 것으로 본다(본문 문단 수는 그대로)
 */
export interface Effect {
  sec: number;
  lo: number;
  hi: number;
  d: number;
}

/**
 * 편집의 종류.
 * - text: 글자 넣기·지우기·문단 나누기·합치기. 문서 공용 목록(글자·문단 모양 등)을 건드리지 않아, 서로 다른 문단의 text 끼리는 순서를 바꿔도 같은 문서가 된다
 * - para: 그 밖에 본문 문단 하나(또는 범위)에 붙은 편집(서식·표·그림·붙여넣기 등). 공용 목록에 항목을 덧붙일 수 있어 순서가 중요하다
 * - global: 본문 문단에 붙지 않는 편집(쪽·구역 설정, 스타일·번호 정의, 글꼴, 머리말·꼬리말 등). 본문 문단 번호는 바꾸지 않는다
 * - exclusive: 여러 문단을 마음대로 건드리는 편집(모두 바꾸기 등). 다른 사람이 잠근 문단이 있으면 할 수 없다
 */
export type OpKind = 'text' | 'para' | 'global' | 'exclusive';

// 본문 문단 자리가 첫 두 인자 (구역, 문단)인 편집 중 text
const TEXT = new Set([
  'insertText', 'replaceBodyTextLocal', 'deleteText', 'deleteRange', 'splitParagraph', 'mergeParagraph', 'deleteParagraph',
  'insertTextInCell', 'insertTextInCellDeferredPagination', 'deleteTextInCell', 'deleteTextInCellDeferredPagination',
  'replaceTextInCellDeferredPagination', 'deleteRangeInCell', 'insertTextInCellByPath', 'deleteTextInCellByPath',
  'deleteRangeInCellByPath', 'splitParagraphInCell', 'mergeParagraphInCell', 'splitParagraphInCellByPath', 'mergeParagraphInCellByPath',
]);

// 본문 문단 자리가 첫 두 인자 (구역, 문단)인 편집 중 para
const PARA = new Set([
  'insertPageBreak', 'insertColumnBreak', 'insertNewNumber', 'setNumberingRestart',
  'createTable', 'deleteTableControl', 'insertTableRow', 'splitTable', 'mergeTableWithNext', 'insertTableColumn', 'deleteTableRow',
  'deleteTableColumn', 'mergeTableCells', 'splitTableCell', 'splitTableCellInto', 'splitTableCellsInRange', 'resizeTableCells',
  'moveTableOffset', 'setTableProperties', 'setTablePropertiesByPath', 'setCellProperties', 'setCellZoneProperties',
  'applyCellBorderFillIds', 'pasteTableCellsTransposed', 'transposeTableCellsInPlace', 'pasteTableCellsTransposedAsTable',
  'evaluateTableFormula',
  'insertPicture', 'assignPictureImage', 'setPictureProperties', 'setCellPicturePropertiesByPath', 'setCellShapePropertiesByPath',
  'deletePictureControl', 'deleteCellPictureControlByPath', 'setShapeProperties', 'deleteShapeControl', 'changeShapeZOrder',
  'ungroupShape', 'moveLineEndpoint', 'insertEquation', 'setEquationProperties', 'deleteEquationControl', 'setChartData',
  'insertFootnote', 'insertEndnote', 'deleteFootnote', 'insertTextInFootnote', 'deleteTextInFootnote', 'splitParagraphInFootnote',
  'mergeParagraphInFootnote', 'applyParaFormatInFootnote',
  'pasteInternal', 'pasteInternalInCell', 'pasteInternalInCellByPath', 'pasteControl', 'pasteHtml', 'pasteHtmlInCell', 'pasteHtmlInCellByPath',
  'applyCharFormat', 'setCharShapeId', 'applyCharFormatInCell', 'applyCharFormatInCellByPath', 'setCharShapeIdInCell',
  'setCharShapeIdInCellByPath', 'applyParaFormat', 'setParaShapeId', 'applyParaFormatInCell', 'setCellParaShapeId',
  'applyStyle', 'applyCellStyle', 'setFormValue', 'setFormValueInCell', 'replaceText', 'addBookmark', 'deleteBookmark', 'renameBookmark',
]);

// 본문 문단 자리가 첫 인자(객체)의 sectionIdx·paraIdx 인 편집 (para)
const PARA_IN_OBJECT = new Set(['createTableEx', 'createShapeControl']);

const GLOBAL = new Set([
  'setPageDef', 'setPageMargin', 'setSectionDef', 'setSectionDefAll', 'setPageBorderFill', 'setColumnDef', 'removeBorderFillTails',
  'updateConnectorsInSection', 'setNoteEquationProperties', 'setChartDataByIndex', 'applyEndnoteShape',
  'updateStyle', 'updateStyleShapes', 'createStyle', 'deleteStyle', 'createNumbering', 'ensureDefaultNumbering', 'ensureDefaultBullet',
  'findOrCreateFontId', 'findOrCreateFontIdForLang',
  'createHeaderFooter', 'deleteHeaderFooter', 'toggleHideHeaderFooter', 'insertTextInHeaderFooter', 'deleteTextInHeaderFooter',
  'replaceRangeInHeaderFooter', 'splitParagraphInHeaderFooter', 'mergeParagraphInHeaderFooter', 'applyCharFormatInHeaderFooter',
  'applyParaFormatInHf', 'insertFieldInHf', 'applyHfTemplate', 'setHeaderFooterPictureProperties',
]);

const EXCLUSIVE = new Set([
  'replaceOne', 'replaceAll', 'setFieldValue', 'setFieldValueByName', 'removeFieldAt', 'insertClickHereField', 'updateClickHereProps',
  'groupShapes', 'applyShapeZOrderPairs', 'reflowLinesegs',
]);

/** 분류된 메서드 전부 (시험이 편집기 목록과 맞는지 본다) */
export const CLASSIFIED: ReadonlySet<string> = new Set([...TEXT, ...PARA, ...PARA_IN_OBJECT, ...GLOBAL, ...EXCLUSIVE]);

/**
 * 문서 변경 목록(MUTATING_METHODS)에는 없지만 편집 기록에 남는 호출: 엔진 클립보드(복사, 뒤 붙여넣기가 기댄다),
 * 쪽 나누기 미루기·다시 배치, 필드 선택 상태, 문단 고유 번호. 본문 문단을 옮기지 않으므로 global 로 다룬다.
 * 처음엔 모르는 편집(exclusive)으로 다뤄, 글자 치기에 섞인 flushDeferredPagination 때문에 함께 고치기가 막혔다(2026-11-11)
 */
export const AUX: ReadonlySet<string> = new Set([
  'copyControl', 'copySelection', 'copySelectionInCell', 'copySelectionInCellByPath', 'copySelectionInHeaderFooter', 'copyTableCellsTransposed',
  'beginDeferredPagination', 'flushDeferredPagination', 'stepDeferredPagination', 'cancelDeferredPagination', 'refreshLayout',
  'setActiveField', 'clearActiveField', 'ensureParagraphStableIds', 'initialize',
]);

/** 편집의 종류. 모르는 편집은 exclusive 로 다룬다(가장 조심스러운 쪽) */
export function opKind(m: string): OpKind {
  if (TEXT.has(m)) return 'text';
  if (PARA.has(m) || PARA_IN_OBJECT.has(m)) return 'para';
  if (GLOBAL.has(m) || AUX.has(m)) return 'global';
  return 'exclusive';
}

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** 편집이 건드린 본문 문단 자리 (편집 전 번호). 본문 문단에 붙지 않는 편집이면 null */
export function opAnchor(op: Op): Anchor | null {
  const [a0, a1, , a3] = op.a;
  if (TEXT.has(op.m) || PARA.has(op.m)) {
    if (!int(a0) || !int(a1)) return null;
    if (op.m === 'deleteRange' && int(a3)) return { sec: a0, lo: Math.min(a1, a3), hi: Math.max(a1, a3) };
    if (op.m === 'mergeParagraph') return { sec: a0, lo: Math.max(0, a1 - 1), hi: a1 }; // 이 문단을 앞 문단에 합친다
    const cell = opCell(op);
    if (cell) return { sec: a0, lo: a1, hi: a1, cell };
    // 본문 글자만 고치는 편집: 문단 수를 바꾸지 않고, 지우기는 개체를 지우지 않을 때만 (개체를 지우면 그 표 칸을 고치는 사람이 틀어진다)
    if (!op.d && (BODY_TEXT.has(op.m) || (BODY_TEXT_IF_SAFE.has(op.m) && op.t))) return { sec: a0, lo: a1, hi: a1, text: true };
    return { sec: a0, lo: a1, hi: a1 };
  }
  if (PARA_IN_OBJECT.has(op.m) && a0 && typeof a0 === 'object') {
    const { sectionIdx, paraIdx } = a0 as { sectionIdx?: unknown; paraIdx?: unknown };
    if (int(sectionIdx) && int(paraIdx)) return { sec: sectionIdx, lo: paraIdx, hi: paraIdx };
  }
  return null;
}

/**
 * 잠금 자리: 구역 sec 의 본문 문단 lo~hi. cell 이 있으면 그 문단(lo = hi)에 든 표의 칸 하나(맨 바깥 표 기준)만이다.
 * 표가 쪽 전체인 문서(주간업무보고 등)에서 표 하나가 본문 문단 하나라, 칸 단위가 아니면 같은 표의 다른 칸도 함께 고칠 수 없었다(사용자 보고 2026-11-25)
 */
export interface Anchor {
  sec: number;
  lo: number;
  hi: number;
  cell?: Cell;
  /** 그 문단(lo = hi)의 본문 글자만. 같은 문단에 든 표의 칸과는 겹치지 않는다(표 제목이 표와 한 문단인 문서) */
  text?: boolean;
}
/** 본문 문단에 든 표(또는 글상자)의 칸: 그 문단 안 개체 번호와 칸 번호 */
export interface Cell { ctrl: number; cell: number }

// 본문 글자만 고치는 편집 (글자 넣기·서식). 지우기·바꾸기는 기록기가 개체를 지우지 않는다고 표시(t)한 것만
const BODY_TEXT = new Set(['insertText', 'applyCharFormat', 'setCharShapeId']);
const BODY_TEXT_IF_SAFE = new Set(['deleteText', 'replaceBodyTextLocal']);

// 칸 하나 안에서만 고치는 편집. 표 칸 번호가 (구역, 문단, 개체, 칸, …) 의 셋째·넷째 인자
const CELL_AT_2_3 = new Set([
  'insertTextInCell', 'insertTextInCellDeferredPagination', 'deleteTextInCell', 'deleteTextInCellDeferredPagination',
  'replaceTextInCellDeferredPagination', 'deleteRangeInCell', 'splitParagraphInCell', 'mergeParagraphInCell',
  'applyCharFormatInCell', 'setCharShapeIdInCell', 'applyParaFormatInCell', 'setCellParaShapeId', 'applyCellStyle',
  'pasteInternalInCell', 'pasteHtmlInCell', 'setFormValueInCell', 'setCellProperties',
]);
// 칸 경로(JSON 글 또는 배열, 첫 항목이 맨 바깥 표의 칸)가 셋째 인자인 편집
const CELL_PATH_AT_2 = new Set([
  'insertTextInCellByPath', 'deleteTextInCellByPath', 'deleteRangeInCellByPath', 'splitParagraphInCellByPath', 'mergeParagraphInCellByPath',
  'applyCharFormatInCellByPath', 'setCharShapeIdInCellByPath', 'pasteInternalInCellByPath', 'pasteHtmlInCellByPath',
  'setCellPicturePropertiesByPath', 'setCellShapePropertiesByPath', 'deleteCellPictureControlByPath', 'setTablePropertiesByPath',
  'assignPictureImage',
]);
// 칸 경로가 넷째 인자인 편집 (칸 경로가 비어 있으면 본문에 넣는다)
const CELL_PATH_AT_3 = new Set(['insertPicture']);

function pathCell(path: unknown): Cell | null {
  let list = path;
  if (typeof path === 'string') {
    try {
      list = JSON.parse(path);
    } catch {
      return null;
    }
  }
  const first = Array.isArray(list) ? (list[0] as { controlIndex?: unknown; cellIndex?: unknown } | undefined) : undefined;
  return first && int(first.controlIndex) && int(first.cellIndex) ? { ctrl: first.controlIndex, cell: first.cellIndex } : null;
}

/** 칸 하나 안에서만 고치는 편집이면 그 칸 (아니면 null → 문단 전체) */
export function opCell(op: Op): Cell | null {
  if (CELL_AT_2_3.has(op.m)) return int(op.a[2]) && int(op.a[3]) ? { ctrl: op.a[2], cell: op.a[3] } : null;
  if (CELL_PATH_AT_2.has(op.m)) return pathCell(op.a[2]);
  if (CELL_PATH_AT_3.has(op.m)) return pathCell(op.a[3]);
  return null;
}

/**
 * 두 자리가 겹치는가 (같은 것을 고치게 되는가). 문단 범위가 겹치면 겹친다.
 * 단 둘 다 같은 문단의 부분(표 칸·본문 글자)이고 부분이 다르면 겹치지 않는다. 문단 전체(표 구조·문단 나누기·개체를 지우는 지우기)는 그 문단의 모든 부분과 겹친다
 */
export function anchorsOverlap(a: Anchor, b: Anchor): boolean {
  if (a.sec !== b.sec || a.hi < b.lo || b.hi < a.lo) return false;
  const pa = part(a);
  const pb = part(b);
  if (pa && pb && a.lo === a.hi && b.lo === b.hi && a.lo === b.lo) return pa === pb;
  return true;
}

// 한 문단 안의 부분: 표 칸이나 본문 글자 (없으면 문단 전체)
function part(a: Anchor): string | null {
  return a.cell ? `c${a.cell.ctrl}.${a.cell.cell}` : a.text ? 't' : null;
}

/** a 가 b 를 다 품는가 (같은 구역, 문단 범위 안, a 가 칸이면 b 도 같은 칸). 잠금 차례(먼저 온 사람)는 이때만 따진다 */
export function anchorCovers(a: Anchor, b: Anchor): boolean {
  if (a.sec !== b.sec || a.lo > b.lo || b.hi > a.hi) return false;
  return !part(a) || part(a) === part(b);
}

/** 문단 번호 q(구역 sec)를 영향 e 뒤의 번호로 옮긴다 */
export function shiftPara(sec: number, q: number, e: Effect): number {
  return sec === e.sec && q > e.hi ? q + e.d : q;
}

/** 편집 하나의 문단 인자를 영향 e 뒤의 번호로 옮긴 새 편집 */
export function shiftOp(op: Op, e: Effect): Op {
  if (e.d === 0) return op;
  const a = [...op.a];
  if (TEXT.has(op.m) || PARA.has(op.m)) {
    if (!int(a[0]) || !int(a[1])) return op;
    a[1] = shiftPara(a[0], a[1], e);
    if (op.m === 'deleteRange' && int(a[3])) a[3] = shiftPara(a[0], a[3], e);
    return { m: op.m, a };
  }
  if (PARA_IN_OBJECT.has(op.m) && a[0] && typeof a[0] === 'object') {
    const o = { ...(a[0] as Record<string, unknown>) };
    if (int(o.sectionIdx) && int(o.paraIdx)) o.paraIdx = shiftPara(o.sectionIdx, o.paraIdx, e);
    a[0] = o;
    return { m: op.m, a };
  }
  return op;
}

/** 영향 e1 을 영향 e2 뒤의 번호로 옮긴다 (두 편집은 서로 다른 문단을 건드렸다) */
export function shiftEffect(e1: Effect, e2: Effect): Effect {
  if (e1.sec !== e2.sec || e2.d === 0) return e1;
  return { sec: e1.sec, lo: shiftPara(e1.sec, e1.lo, e2), hi: shiftPara(e1.sec, e1.hi, e2), d: e1.d };
}

/** 편집 묶음: 편집들과 각 편집의 영향(같은 차례, 문단 수가 그대로면 null). 각 편집은 앞 편집까지 적용한 문서 기준이다 */
export interface Batch {
  ops: Op[];
  effects: (Effect | null)[];
}

// x 묶음을 y 묶음 뒤의 번호로 옮긴다. y 의 편집을 하나씩 넘기며, 그 영향을 x 의 편집 차례대로 옮겨 가며 적용한다
function over(x: Batch, y: Batch): Batch {
  const ops = [...x.ops];
  const effects = [...x.effects];
  for (const ye0 of y.effects) {
    let ye = ye0;
    if (!ye || ye.d === 0) continue;
    for (let j = 0; j < ops.length && ye; j++) {
      const xe = effects[j];
      ops[j] = shiftOp(ops[j], ye);
      effects[j] = xe ? shiftEffect(xe, ye) : null;
      if (xe) ye = shiftEffect(ye, xe); // y 의 영향을 x 의 이 편집 뒤 번호로
    }
  }
  return { ops, effects };
}

/**
 * 같은 바탕에서 갈라진 두 묶음을 맞춘다(문단 잠금으로 서로 다른 문단을 건드렸다고 본다).
 * first 를 먼저 적용한 문서 위에는 second' 을, second 를 먼저 적용한 문서 위에는 first' 을 적용하면 같은 문서가 된다
 */
export function transform(first: Batch, second: Batch): { first: Batch; second: Batch } {
  return { first: over(first, second), second: over(second, first) };
}
