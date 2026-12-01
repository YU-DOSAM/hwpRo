// [hwpRo] 다른 프로그램(한컴오피스·MS 오피스)에서 복사한 HTML에서 화면에 보이지 않는 부분을 걷어 낸 뒤 엔진에 넘긴다.
// 엔진은 <style> 안의 꾸밈 정보를 글자로 넣어, 한컴에서 표·그림을 복사해 붙이면 "v\:* {behavior:url(#default#vml);}"
// 같은 줄만 들어갔다 (사용자 보고 2026-11-04)

/** 꾸밈(<style>)·스크립트·머리(<head>)·오피스 XML(<xml>)과 주석을 지운다. 조각 표시(StartFragment)는 남긴다 */
export function cleanExternalHtml(html: string): string {
  return html
    // 주석은 화면에 보이지 않는다. 조건부 주석(VML 그림 등 구형 IE 전용)과 한컴의 [data-hwpjson](그림 데이터가 든 수백 KB)도 주석이다.
    // 한컴 머리의 조건부 주석은 "<![endif]" 다음 줄에 "-->"가 있어서, 끝을 "<![endif]-->"로만 찾으면 표 앞부분까지 지웠다 (실제 클립보드 2026-11-05)
    .replace(/<!--(?!StartFragment-->|EndFragment-->)[\s\S]*?-->/g, '')
    // 같은 내용을 <img>로 다시 적은 <![if !vml]>…<![endif]> 쪽은 표시만 지우고 남긴다
    .replace(/<!\[if[^\]]*\]>|<!\[endif\]>/gi, '')
    .replace(/<(style|script|xml|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '');
}

/** 엔진은 이보다 큰 HTML을 표·그림 없이 글자만 뽑아 넣는다 (html_import.rs HTML_PASTE_MAX_BYTES) */
export const ENGINE_HTML_LIMIT = 400_000;

const DATA_IMG = /<img\b[^>]*?\bsrc\s*=\s*["'](data:(image\/[a-z0-9.+-]+);base64,([^"']+))["'][^>]*>/gi;

/** 화면에 보이는 글자가 있는지 (태그·공백·&nbsp; 빼고) */
export function hasVisibleText(html: string): boolean {
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|\s/gi, '').length > 0;
}

function dataUrlToFile(mime: string, base64: string, index: number): File | null {
  try {
    const bin = atob(base64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], `clipboard-${index}.${(mime.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: mime });
  } catch {
    return null;
  }
}

const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp' };

// 한컴 hwpjson 개체 배치 값 → 엔진 속성 이름 (HWP5 공통 개체 속성과 같은 순서)
const TEXT_WRAP = ['Square', 'TopAndBottom', 'BehindText', 'InFrontOfText'];
const VERT_REL = ['Paper', 'Page', 'Para'];
const HORZ_REL = ['Paper', 'Page', 'Column', 'Para'];

// 한컴 도형 한 개(묶음의 자식이거나 단독 도형): ow/oh 원래 크기, in.tm·in.re[].sm·ro 변환 행렬, ls 선, fb 채우기, rra 둥근 정도(%), so 글상자 목록 id
type HwpjsonMatrix = { e1: number; e2: number; e3: number; e4: number; e5: number; e6: number };
interface HwpjsonShape {
  ow?: number; oh?: number; cw?: number; ch?: number; rra?: number; so?: string;
  in?: { tm?: HwpjsonMatrix; re?: { sm?: HwpjsonMatrix; ro?: HwpjsonMatrix }[] };
  ls?: { co?: number; wi?: number; st?: number };
  fb?: { wb?: { fc?: number } };
  co?: HwpjsonShape[];
  img?: { bi?: string };
}
interface HwpjsonControl {
  cc?: number; pta?: boolean; tw?: number; pvr?: number; phr?: number; pfw?: boolean; pao?: boolean; swi?: number; she?: number; sc?: string;
  // 표: rh 제목 줄(머리글) 반복, pb 쪽 경계에서 나눔(엔진 pageBreak 와 같은 값: 0 안 나눔, 1 칸 단위, 2 줄 단위)
  rh?: boolean; pb?: number;
  tr?: { so?: string }[][];
  rc?: HwpjsonShape;
}
interface HwpjsonBorderFill {
  lt?: number; lw?: number; lc?: number; rt?: number; rw?: number; rc?: number; tt?: number; tw?: number; tc?: number; bbt?: number; bbw?: number; bbc?: number;
  fi?: { wb?: { fc?: number } };
}
// sl: 문단·칸·글상자 목록. 글상자는 co(도형 개체)와 dt(글상자 안 여백), va(세로 정렬), hp(첫 문단)를 갖고,
// 문단은 ru[](cp 글자 모양, ch[].t 글자), pp(문단 모양), np(다음 문단)를 갖는다
interface HwpjsonList {
  tc?: { bf?: string; he?: boolean }; co?: string; va?: number; dt?: { ml?: number; mr?: number; mt?: number; mb?: number }; hp?: string; np?: string; pp?: string;
  ru?: { cp?: string; ch?: { t?: string }[] }[];
}
// cp 글자 모양: he 크기(pt×100), tc 색, bo 굵게, it 기울임, f1 한글 글꼴. pp 문단 모양: ah 정렬
interface HwpjsonCharShape { he?: number; tc?: number; bo?: boolean; it?: boolean; f1?: string }
interface Hwpjson {
  cs?: Record<string, HwpjsonControl>; bidt?: Record<string, string>;
  bf?: Record<string, HwpjsonBorderFill>; sl?: Record<string, HwpjsonList>;
  cp?: Record<string, HwpjsonCharShape>; pp?: Record<string, { ah?: number }>;
}

/** 한컴 그림 하나: HTML의 file: 그림 자리 표시 글자, 그림 데이터, 원래 배치·크기 */
export interface HancomPicture { marker: string; file: File; props: Record<string, unknown> }
/** 한컴 표 하나: 원래 배치, 칸마다(행 차례) 테두리·배경 (모르면 null) */
export interface HancomTable { props: Record<string, unknown>; cells: (Record<string, unknown> | null)[] }

/** 문자열 안의 제어 문자(설명 글의 줄바꿈 등)는 \uXXXX 로 살리고, 문자열 밖의 것(한컴이 줄 구분으로 넣은 \r)은 빈칸으로 바꿔 읽는다 */
function parseLooseJson(text: string): unknown {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    if (inString && ch === '\\') { out += ch + (text[++i] ?? ''); continue; }
    if (ch === '"') inString = !inString;
    if (code < 0x20) out += inString ? `\\u${code.toString(16).padStart(4, '0')}` : ' ';
    else out += ch;
  }
  return JSON.parse(out);
}

// 한컴 색(0x00BBGGRR) → #rrggbb
const hex = (c: number) => `#${[c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * 한컴은 HTML의 그림을 file:///…Temp 주소로 적어 브라우저가 읽을 수 없고, 실제 그림과 개체 속성은 HTML 끝의
 * <!--[data-hwpjson]{…}--> 안에 넣는다 (실제 클립보드 2026-11-05). cs: 개체들(문서 차례, cc 11 = 개체),
 * pta: 글자처럼 취급, tw: 본문과의 배치, pvr/phr: 세로/가로 기준, pfw: 쪽 영역 안으로 제한, pao: 서로 겹침 허용, sc: 설명 글,
 * rc.cw/ch: 그림 크기, rc.ow/oh: 원래 크기, rc.img.bi → bidt: 그림 데이터(base64), tr: 표의 행별 칸 → sl[칸].tc.bf → bf: 테두리(종류·굵기 번호·색)·배경.
 * HTML의 칸 테두리는 반올림된 pt 값이라(0.12mm → 0.28pt → 엔진 0.1mm) 칸 테두리도 여기서 읽는다. 읽지 못하면 null
 */
/** 한컴 도형의 글상자: 글자와 글자·문단 모양, 세로 정렬, 안 여백(왼·오른·위·아래) */
export interface HancomShapeText {
  text: string; size: number; color: number; bold: boolean; italic: boolean; font: string; align: string; vAlign: string; margins: [number, number, number, number];
}
/** 한컴 도형의 상자 하나: 묶음 안 위치·크기(HWPUNIT, 변환 행렬 적용), 선·채우기 색(0x00BBGGRR, 없으면 null), 둥근 정도(%), 글상자 */
export interface HancomShapeBox {
  x: number; y: number; width: number; height: number; lineColor: number | null; lineWidth: number; fillColor: number | null; roundRate: number;
  text: HancomShapeText | null;
}
/**
 * 한컴 도형(그리기 개체·묶음): 클립보드 HTML에는 내 PC 임시 폴더의 그림 파일로만 들어 있어 그림 데이터가 없다.
 * hwpjson 의 상자들(boxes)로 도형을 다시 만들고, 만들 수 없으면(칸 안 등) 글상자 글자(text)만 넣는다
 */
export interface HancomDrawing { width: number; height: number; text: string; props: Record<string, unknown>; boxes: HancomShapeBox[] }

const ALIGN = ['justify', 'left', 'right', 'center', 'distribute', 'split'];
const IDENTITY: HwpjsonMatrix = { e1: 1, e2: 0, e3: 0, e4: 0, e5: 1, e6: 0 };
const mul = (a: HwpjsonMatrix, b: HwpjsonMatrix): HwpjsonMatrix => ({
  e1: a.e1 * b.e1 + a.e2 * b.e4, e2: a.e1 * b.e2 + a.e2 * b.e5, e3: a.e1 * b.e3 + a.e2 * b.e6 + a.e3,
  e4: a.e4 * b.e1 + a.e5 * b.e4, e5: a.e4 * b.e2 + a.e5 * b.e5, e6: a.e4 * b.e3 + a.e5 * b.e6 + a.e6,
});

function readHwpjson(html: string): { pictures: { file: File | null; props: Record<string, unknown> }[]; tables: HancomTable[]; drawings: HancomDrawing[] } | null {
  const text = html.match(/<!--\[data-hwpjson\]([\s\S]*?)-->/)?.[1];
  if (!text) return null;
  let json: Hwpjson;
  try {
    json = parseLooseJson(text) as Hwpjson;
  } catch {
    return null;
  }
  const placement = (o: HwpjsonControl) => Object.fromEntries(Object.entries({
    treatAsChar: o.pta,
    textWrap: TEXT_WRAP[o.tw ?? -1],
    vertRelTo: VERT_REL[o.pvr ?? -1],
    horzRelTo: HORZ_REL[o.phr ?? -1],
    // pfw: 쪽 영역 안으로 제한. 꺼져 있으면 엔진은 칸 안 그림을 칸 밖(표 위)에 그렸다
    restrictInPage: o.pfw,
    allowOverlap: o.pao,
  }).filter(([, v]) => v !== undefined));
  const borderFill = (id?: string): Record<string, unknown> | null => {
    const b = id ? json.bf?.[id] : undefined;
    if (!b) return null;
    const side = (type?: number, width?: number, color?: number) => ({ type: type ?? 0, width: width ?? 0, color: hex(color ?? 0) });
    const face = b.fi?.wb?.fc;
    return {
      borderLeft: side(b.lt, b.lw, b.lc), borderRight: side(b.rt, b.rw, b.rc), borderTop: side(b.tt, b.tw, b.tc), borderBottom: side(b.bbt, b.bbw, b.bbc),
      ...(face !== undefined && face !== 0xffffffff ? { fillType: 'solid', fillColor: hex(face) } : { fillType: 'none' }),
    };
  };
  const pictures: { file: File | null; props: Record<string, unknown> }[] = [];
  const tables: HancomTable[] = [];
  const drawings: HancomDrawing[] = [];
  const lists = json.sl ?? {};
  // 글상자 첫 문단부터 np 를 따라 글자를 모은다
  const textFrom = (first?: string) => {
    const out: string[] = [];
    for (let id = first, n = 0; id && n < 200; n++) {
      const para = lists[id];
      if (!para) break;
      out.push((para.ru ?? []).flatMap((r) => (r.ch ?? []).map((c) => c.t ?? '')).join('').trim());
      id = para.np;
    }
    return out.filter(Boolean).join(' ');
  };
  // 글상자 목록 → 글자와 첫 글자 모양·첫 문단 정렬·세로 정렬·안 여백 (글자가 없으면 null)
  const shapeText = (list?: HwpjsonList): HancomShapeText | null => {
    if (!list?.hp) return null;
    const text = textFrom(list.hp);
    if (!text) return null;
    const first = lists[list.hp];
    const run = (first?.ru ?? []).find((r) => (r.ch ?? []).some((c) => c.t)) ?? first?.ru?.[0];
    const cp = (run?.cp ? json.cp?.[run.cp] : undefined) ?? {};
    const ah = first?.pp ? json.pp?.[first.pp]?.ah : undefined;
    const m = list.dt ?? {};
    return {
      text, size: cp.he ?? 1000, color: cp.tc ?? 0, bold: !!cp.bo, italic: !!cp.it, font: cp.f1 ?? '', align: ALIGN[ah ?? 0] ?? 'justify',
      vAlign: ['top', 'center', 'bottom'][list.va ?? 0] ?? 'top', margins: [m.ml ?? 283, m.mr ?? 283, m.mt ?? 283, m.mb ?? 283],
    };
  };
  // 도형 → 상자들. 묶음이면 자식마다 변환 행렬(tm × re[].sm × re[].ro)을 곱해 묶음 안 위치·크기를 구한다
  // (한컴 클립보드의 제목 묶음: 자식 위치가 한컴 저장값과 1HU 안에서 맞음). 묶음 안 묶음·그림은 다시 만들지 못해 빈 목록 → 글자만
  const shapeBoxes = (rc: HwpjsonShape, key: string, width: number, height: number): HancomShapeBox[] => {
    const box = (s: HwpjsonShape, x: number, y: number, w: number, h: number, list?: HwpjsonList): HancomShapeBox => ({
      x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h),
      lineColor: s.ls && s.ls.st !== 0 ? s.ls.co ?? 0 : null, lineWidth: s.ls?.wi ?? 0,
      fillColor: s.fb?.wb?.fc !== undefined && s.fb.wb.fc !== 0xffffffff ? s.fb.wb.fc : null,
      roundRate: s.rra ?? 0, text: shapeText(list),
    });
    if (rc.img) return [];
    if (!rc.co?.length) return [box(rc, 0, 0, width, height, Object.values(lists).find((l) => l.co === key && l.dt && l.hp))];
    if (rc.co.some((c) => c.co?.length || c.img)) return [];
    return rc.co.map((c) => {
      let m = c.in?.tm ?? IDENTITY;
      for (const r of c.in?.re ?? []) m = mul(mul(m, r.sm ?? IDENTITY), r.ro ?? IDENTITY);
      const ow = c.ow ?? 0;
      const oh = c.oh ?? 0;
      const x1 = m.e1 * ow + m.e2 * oh + m.e3;
      const y1 = m.e4 * ow + m.e5 * oh + m.e6;
      return box(c, Math.min(m.e3, x1), Math.min(m.e6, y1), Math.abs(x1 - m.e3), Math.abs(y1 - m.e6), c.so ? lists[c.so] : undefined);
    });
  };
  for (const [key, o] of Object.entries(json.cs ?? {})) {
    if (o.cc !== 11) continue;
    const name = o.rc?.img?.bi;
    if (name) {
      const ext = name.split('.').pop()!.toLowerCase();
      const data = json.bidt?.[name];
      const file = data && MIME_BY_EXT[ext] ? dataUrlToFile(MIME_BY_EXT[ext], data, pictures.length) : null;
      const description = o.sc ? { description: o.sc } : {};
      // 원래 크기(rc.ow/oh): 클립보드의 그림 파일은 한컴이 줄여 넣기도 해서(1055×727 → 1000×689) 파일 크기로 정하면 '원래 크기로'가 달라진다 (엔진 패치 0024)
      const original = o.rc!.ow && o.rc!.oh ? { originalWidth: o.rc!.ow, originalHeight: o.rc!.oh } : {};
      pictures.push({ file, props: { ...placement(o), width: o.rc!.cw ?? o.swi, height: o.rc!.ch ?? o.she, ...original, ...description } });
    } else if (o.tr) {
      // 제목 줄 반복(rh)·머리글 칸(tc.he)도 옮긴다. 빠지면 붙인 표가 다음 쪽에서 머리글을 되풀이하지 않았다(사용자 확인 2026-11-09)
      const table = { ...(o.rh !== undefined ? { repeatHeader: o.rh } : {}), ...(o.pb !== undefined ? { pageBreak: o.pb } : {}) };
      tables.push({
        props: { ...placement(o), ...table },
        cells: o.tr.flat().map((c) => {
          const tc = json.sl?.[c.so ?? '']?.tc;
          const fill = borderFill(tc?.bf);
          return tc?.he ? { ...(fill ?? {}), isHeader: true } : fill;
        }),
      });
    } else if (o.rc) {
      // 그림·표가 아닌 개체 = 도형. 글상자는 sl 에서 co 가 이 개체인 것들
      const text = Object.values(lists).filter((l) => l.co === key && l.dt && l.hp).map((l) => textFrom(l.hp)).filter(Boolean).join(' ');
      const width = o.rc.cw ?? o.swi ?? 0;
      const height = o.rc.ch ?? o.she ?? 0;
      drawings.push({ width, height, text, props: placement(o), boxes: shapeBoxes(o.rc, key, width, height) });
    }
  }
  return { pictures, tables, drawings };
}
const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const FILE_IMG = /<img\b[^>]*?\bsrc\s*=\s*["']file:[^"']*["'][^>]*>/gi;
const marker = (i: number) => `[[hwpro-img-${i}]]`;
const drawingMarker = (i: number) => `[[hwpro-drw-${i}]]`;

export interface PreparedPaste {
  /** 엔진에 넘길 HTML. images가 있으면 HTML 대신 그림으로 붙인다 */
  html: string;
  /** 글자 없이 그림만 있을 때: 꺼낸 그림 파일들 */
  images: File[];
  /** 크기 때문에 HTML에서 뺀 그림 수 */
  dropped: number;
  /** 한컴 그림: html 안 자리 표시 글자를 이 그림으로 바꾸고 원래 배치·크기로 맞춘다 */
  pictures: HancomPicture[];
  /** 한컴 표의 원래 배치와 칸 테두리·배경(붙인 표 차례대로) */
  tables: HancomTable[];
  /** 그림 대신 글상자 글자만 붙인 한컴 도형 수 */
  drawingsAsText?: number;
  /** 붙인 뒤 다시 만들 한컴 도형: html 안 자리 표시 글자(marker) 자리에 상자들로 만든다 */
  drawings?: (HancomDrawing & { marker: string })[];
}

// 한컴 HTML은 빈 문단을 <![if !supportEmptyParas]>&nbsp;<![endif]> 로 채운다. 한컴 문서에서 그 문단은 비어 있다
function trimHancomEmptyParas(raw: string): string {
  return raw.replace(/<!\[if !supportEmptyParas\]>\s*&nbsp;\s*<!\[endif\]>/gi, '');
}

// 한컴 HTML은 문단 앞뒤에 줄맞춤용 공백(태그 사이 두 칸)과 <o:p/>를 넣는다. 브라우저는 문단 앞뒤 공백을 보이지 않게 하지만 엔진은
// 글자로 넣어, 표째 복사한 그림 칸 위아래에 빈 글줄이 생겨 표가 한컴보다 컸다(사용자 확인 2026-11-06). 문단 안 글자(<span> 안)는 그대로다
function trimHancomParagraphEdges(html: string): string {
  return html
    .replace(/<o:p\s*\/?>(\s*<\/o:p>)?/gi, '')
    .replace(/(<p\b[^>]*>)[ \t\r\n]+/gi, '$1')
    .replace(/[ \t\r\n]+<\/p>/gi, '</p>');
}

/**
 * 다른 프로그램의 HTML을 붙일 수 있게 손본다. 그림이 HTML 안 데이터(data:)이면 그림 하나만으로 엔진 한도(400KB)를 넘기 쉽고,
 * 넘으면 표·그림이 빠지고 글자만 들어갔다(그림뿐이면 아무것도 안 들어감, 사용자 보고 2026-11-04).
 * 한컴 HTML은 그림 자리에 표시 글자를 넣어 표·글자를 엔진에 넘기고, 그림과 표의 원래 배치는 hwpjson에서 읽어 붙인 뒤 맞춘다
 * (표째 복사하면 표는 글자처럼 취급, 칸 안 그림은 위아래 배치 — 사용자 요청 2026-11-05).
 */
export function prepareExternalHtml(raw: string): PreparedPaste {
  const hancom = readHwpjson(raw);
  let html = cleanExternalHtml(hancom ? trimHancomEmptyParas(raw) : raw);
  if (hancom) html = trimHancomParagraphEdges(html);
  let pictures: HancomPicture[] = [];
  let droppedHancom = 0;
  let drawingsAsText = 0;
  const shapes: (HancomDrawing & { marker: string })[] = [];
  if (hancom) {
    // HTML의 file: 그림은 한컴 그림과 도형(한컴이 그림으로 바꿔 넣음)이 섞여 있다. 크기(pt)로 한컴 데이터의 그림·도형과 짝짓는다.
    // 종전에는 차례와 수로 짝지어, 도형이 섞이면(그림 2, 그림 데이터 1) 그림을 모두 뺐다 (사용자 확인 2026-11-09: 제목 도형과 업무구성도가 함께 빠짐)
    // 먼저 크기로 그림·도형을 정하고, 크기로 못 정한 HTML 그림은 남은 그림과 차례대로 짝짓는다
    const near = (pt: number, hu: unknown) => typeof hu === 'number' && Math.abs(pt * 100 - hu) <= 300;
    const slots = (html.match(FILE_IMG) ?? []).map((tag) => {
      const w = Number(tag.match(/\bwidth\s*=\s*["']?([\d.]+)pt/i)?.[1] ?? NaN);
      const h = Number(tag.match(/\bheight\s*=\s*["']?([\d.]+)pt/i)?.[1] ?? NaN);
      return Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null;
    });
    const usedPic = new Set<number>();
    const usedDrawing = new Set<number>();
    const pick: ({ pic: number } | { drawing: number } | null)[] = slots.map((size) => {
      if (!size) return null;
      const pic = hancom.pictures.findIndex((p, n) => !usedPic.has(n) && p.file && near(size.w, p.props.width) && near(size.h, p.props.height));
      if (pic >= 0) { usedPic.add(pic); return { pic }; }
      const drawing = hancom.drawings.findIndex((d, n) => !usedDrawing.has(n) && near(size.w, d.width) && near(size.h, d.height));
      if (drawing >= 0) { usedDrawing.add(drawing); return { drawing }; }
      return null;
    });
    pick.forEach((p, n) => {
      if (p) return;
      const pic = hancom.pictures.findIndex((q, k) => !usedPic.has(k) && q.file);
      if (pic >= 0) { usedPic.add(pic); pick[n] = { pic }; }
    });
    let slot = 0;
    html = html.replace(FILE_IMG, () => {
      const p = pick[slot++];
      if (p && 'pic' in p) {
        pictures.push({ marker: marker(p.pic), file: hancom.pictures[p.pic].file!, props: hancom.pictures[p.pic].props });
        return marker(p.pic);
      }
      if (p && hancom.drawings[p.drawing].boxes.length > 0) {
        // 도형은 붙인 뒤 이 자리에서 상자들로 다시 만든다 (placeHancomDrawings)
        const m = drawingMarker(shapes.length);
        shapes.push({ ...hancom.drawings[p.drawing], marker: m });
        return m;
      }
      if (p && hancom.drawings[p.drawing].text) {
        drawingsAsText++;
        return `<span>${escapeHtml(hancom.drawings[p.drawing].text)}</span>`;
      }
      droppedHancom++;
      return '';
    });
  }
  const tables = hancom?.tables ?? [];
  const found = [...html.matchAll(DATA_IMG)];
  if (found.length > 0 && !hasVisibleText(html)) {
    const images = found.map((m, i) => dataUrlToFile(m[2], m[3], i)).filter((f): f is File => !!f);
    if (images.length > 0) return { html: '', images, dropped: 0, pictures: [], tables: [] };
  }
  if (html.length <= ENGINE_HTML_LIMIT || found.length === 0) return { html, images: [], dropped: droppedHancom, pictures, tables, ...(drawingsAsText ? { drawingsAsText } : {}), ...(shapes.length ? { drawings: shapes } : {}) };
  return { html: html.replace(DATA_IMG, ''), images: [], dropped: found.length + droppedHancom, pictures, tables, ...(drawingsAsText ? { drawingsAsText } : {}), ...(shapes.length ? { drawings: shapes } : {}) };
}

/** placeHancomObjects 가 쓰는 엔진 길목(WasmBridge) 메서드. 이 길목을 지나야 함께 보기 편집 기록에 남는다 */
export interface PasteBridge {
  getParagraphLength(sec: number, para: number): number;
  getControlTextPositions(sec: number, para: number): number[];
  getTableDimensionsByPath(sec: number, parentPara: number, pathJson: string): { cellCount: number };
  getCellParagraphCountByPath(sec: number, parentPara: number, pathJson: string): number;
  getCellParagraphLengthByPath(sec: number, parentPara: number, pathJson: string): number;
  getTextInCellByPath(sec: number, parentPara: number, pathJson: string, offset: number, count: number): string;
  setTablePropertiesByPath(sec: number, parentPara: number, pathJson: string, props: Record<string, unknown>): unknown;
  setCellProperties(sec: number, parentPara: number, ci: number, cellIdx: number, props: Record<string, unknown>): unknown;
  searchAllText(query: string, caseSensitive: boolean, includeCells: boolean): { para: number; charOffset: number; length: number; cellContext?: unknown }[];
  deleteText(sec: number, para: number, offset: number, count: number): unknown;
  deleteTextInCellByPath(sec: number, parentPara: number, pathJson: string, offset: number, count: number): unknown;
  splitParagraphInCellByPath(sec: number, parentPara: number, pathJson: string, offset: number): unknown;
  splitParagraph(sec: number, para: number, offset: number): unknown;
  mergeParagraph(sec: number, para: number): unknown;
  insertPicture(sec: number, para: number, offset: number, cellPathJson: string, data: Uint8Array, width: number, height: number, naturalWidthPx: number, naturalHeightPx: number, extension: string, description?: string): { ok: boolean; paraIdx: number; controlIdx: number };
  copyControl(sec: number, para: number, ci: number, cellPathJson?: string): unknown;
  deletePictureControl(sec: number, para: number, ci: number): unknown;
  pasteInternalInCellByPath(sec: number, parentPara: number, pathJson: string, offset: number): unknown;
  setPictureProperties(sec: number, para: number, ci: number, props: Record<string, unknown>): unknown;
  getParagraphCount(sec: number): number;
  pasteHtml(sec: number, para: number, offset: number, html: string): string;
  copySelection(sec: number, startPara: number, startOffset: number, endPara: number, endOffset: number): unknown;
  deleteParagraph(sec: number, para: number): unknown;
  getCellParaPropertiesAt(sec: number, parentPara: number, ci: number, cellIdx: number, cellPara: number): { paraShapeId?: number };
  setParaShapeId(sec: number, para: number, paraShapeId: number): unknown;
  insertTextInCellByPath(sec: number, parentPara: number, pathJson: string, offset: number, text: string): unknown;
  mergeParagraphInCellByPath(sec: number, parentPara: number, pathJson: string): unknown;
  createShapeControl(params: Record<string, unknown>): { ok: boolean; paraIdx: number; controlIdx: number };
  setShapeProperties(sec: number, para: number, ci: number, props: Record<string, unknown>): unknown;
  getShapeProperties(sec: number, para: number, ci: number): { width?: number; height?: number; horzOffset?: number; vertOffset?: number };
  groupShapes(sec: number, targets: { paraIdx: number; controlIdx: number }[]): { ok: boolean; paraIdx: number; controlIdx: number };
  applyCharFormatInCell(sec: number, parentPara: number, ci: number, cellIdx: number, cellParaIdx: number, start: number, end: number, propsJson: string): unknown;
  applyParaFormatInCell(sec: number, parentPara: number, ci: number, cellIdx: number, cellParaIdx: number, propsJson: string): unknown;
  findOrCreateFontId(name: string): number;
}

/** 붙일 한컴 그림: 데이터와 크기를 미리 읽어 둔 것 */
export interface LoadedPicture { marker: string; data: Uint8Array; extension: string; naturalWidth: number; naturalHeight: number; props: Record<string, unknown> }

/** 칸 경로 한 걸음 (엔진 cellPath 형식) */
export interface CellStep { controlIndex: number; cellIndex: number; cellParaIndex: number }

/** 붙인 자리: 본문이면 붙인 문단 범위, 칸 안이면 맨 바깥 표 문단과 붙인 칸 문단까지의 경로 + 그 칸의 문단 범위 */
export type PasteWhere =
  | { kind: 'body'; fromPara: number; toPara: number }
  | { kind: 'cell'; para: number; cellPath: CellStep[]; fromCellPara: number; toCellPara: number };

/**
 * 엔진이 HTML을 붙인 뒤 한컴 원래 모양으로 맞춘다.
 * 표: 붙인 표들을 차례대로 hwpjson 배치로(수가 같을 때만, 경로로 고침 — 엔진 패치 0023). 칸 안에 붙이면 엔진이 표를 글자로 풀어 고칠 표가 없다.
 * 그림: 붙인 칸 문단·붙인 표의 칸들에서(없으면 본문에서) 자리 표시 글자를 찾아 지우고 그 자리에 그림을 넣어 원래 배치·크기로 맞춘다.
 * 칸 안 문단에는 엔진 insertPicture 가 그림을 넣지 못해(칸 위에 떠 있는 그림으로 넣는다), 맨 바깥 문단 뒤 임시 문단에 넣은 그림을
 * 엔진 안 클립보드로 복사해 칸 안에 붙이고 임시 문단은 지운다. 끝나면 clearClipboard 로 그 복사본을 비운다.
 * 그림은 뒤에서부터 넣어 앞쪽 자리 표시의 위치와 칸 문단 안 개체 순서(앞에 든 그림이 0번)가 흐트러지지 않게 한다
 */
export function placeHancomObjects(w: PasteBridge, sec: number, where: PasteWhere,
  tables: HancomTable[], pictures: LoadedPicture[], clearClipboard: () => void): void {
  // 붙인 표들: [맨 바깥 문단, 표까지의 칸 경로(마지막 걸음이 표)]
  const pasted: [number, CellStep[]][] = [];
  const isTable = (para: number, path: CellStep[]) => {
    try {
      w.getTableDimensionsByPath(sec, para, JSON.stringify(path));
      return true;
    } catch {
      return false; // 표가 아니거나 범위 밖
    }
  };
  if (where.kind === 'body') {
    for (let para = where.fromPara; para <= where.toPara; para++) {
      w.getControlTextPositions(sec, para).forEach((_, ci) => {
        const path = [{ controlIndex: ci, cellIndex: 0, cellParaIndex: 0 }];
        if (isTable(para, path)) pasted.push([para, path]);
      });
    }
  } else {
    const last = where.cellPath[where.cellPath.length - 1];
    for (let cp = where.fromCellPara; cp <= where.toCellPara; cp++) {
      const base = [...where.cellPath.slice(0, -1), { ...last, cellParaIndex: cp }];
      // 칸 문단의 개체 수를 알려 주는 길목이 없어, 넉넉히 앞에서부터 표인지 본다
      for (let ci = 0; ci < 16; ci++) {
        const path = [...base, { controlIndex: ci, cellIndex: 0, cellParaIndex: 0 }];
        if (isTable(where.para, path)) pasted.push([where.para, path]);
      }
    }
  }
  if (pasted.length === tables.length) {
    pasted.forEach(([para, path], i) => {
      w.setTablePropertiesByPath(sec, para, JSON.stringify(path), tables[i].props);
      // 칸 테두리·배경: 본문의 표만(칸 수가 같을 때). 칸 차례는 행 차례로 엔진과 같다
      const cells = tables[i].cells;
      if (path.length === 1 && w.getTableDimensionsByPath(sec, para, JSON.stringify(path)).cellCount === cells.length) {
        cells.forEach((cell, k) => { if (cell) w.setCellProperties(sec, para, path[0].controlIndex, k, cell); });
      }
    });
  }

  // 그림 자리: 붙인 표의 칸 문단들에서 자리 표시 글자를 찾는다 (중첩 표 안은 찾기 기능이 경로를 알려 주지 않는다)
  const slots = new Map<string, { para: number; cellPara: CellStep[] | null; offset: number; length: number }>();
  const scan = (para: number, at: CellStep[]) => {
    const len = w.getCellParagraphLengthByPath(sec, para, JSON.stringify(at));
    const text = len > 0 ? w.getTextInCellByPath(sec, para, JSON.stringify(at), 0, len) : '';
    for (const pic of pictures) {
      const offset = text.indexOf(pic.marker);
      if (offset >= 0 && !slots.has(pic.marker)) slots.set(pic.marker, { para, cellPara: at, offset, length: pic.marker.length });
    }
  };
  // 칸 안에 붙이면 엔진은 표를 글자로 풀어 그 칸 문단들에 넣는다(중첩 표를 만들지 않음). 그림 자리 표시도 그 칸 문단에 있다
  if (where.kind === 'cell') {
    const last = where.cellPath[where.cellPath.length - 1];
    for (let cp = where.fromCellPara; cp <= where.toCellPara; cp++) scan(where.para, [...where.cellPath.slice(0, -1), { ...last, cellParaIndex: cp }]);
  }
  for (const [para, tablePath] of pasted) {
    const head = tablePath.slice(0, -1);
    const tbl = tablePath[tablePath.length - 1];
    const cells = w.getTableDimensionsByPath(sec, para, JSON.stringify(tablePath)).cellCount;
    for (let cell = 0; cell < cells; cell++) {
      const cellPath = [...head, { controlIndex: tbl.controlIndex, cellIndex: cell, cellParaIndex: 0 }];
      const paras = w.getCellParagraphCountByPath(sec, para, JSON.stringify(cellPath));
      for (let cp = 0; cp < paras; cp++) scan(para, [...head, { controlIndex: tbl.controlIndex, cellIndex: cell, cellParaIndex: cp }]);
    }
  }
  for (const pic of pictures) {
    if (slots.has(pic.marker)) continue;
    const hit = w.searchAllText(pic.marker, true, true).find((h) => !h.cellContext);
    if (hit) slots.set(pic.marker, { para: hit.para, cellPara: null, offset: hit.charOffset, length: hit.length });
  }

  let copied = false;
  for (const pic of [...pictures].reverse()) {
    const slot = slots.get(pic.marker);
    if (!slot) continue;
    const { width, height } = pic.props as { width: number; height: number };
    if (!slot.cellPara) {
      w.deleteText(sec, slot.para, slot.offset, slot.length);
      const r = w.insertPicture(sec, slot.para, slot.offset, '', pic.data, width, height, pic.naturalWidth, pic.naturalHeight, pic.extension, '');
      if (r.ok) w.setPictureProperties(sec, r.paraIdx, r.controlIdx, pic.props);
      continue;
    }
    // 표 틀이 풀린 칸에서는 위아래 배치 그림을 엔진이 앞뒤 칸 글줄과 겹쳐 그린다. 감싸던 표처럼 글자처럼 취급해 한 줄을 차지하게 한다
    const flattened = where.kind === 'cell' && pasted.length === 0;
    const props = flattened ? { ...pic.props, treatAsChar: true } : pic.props;
    const tmp = slot.para + 1;
    w.splitParagraph(sec, slot.para, w.getParagraphLength(sec, slot.para));
    const r = w.insertPicture(sec, tmp, 0, '', pic.data, width, height, pic.naturalWidth, pic.naturalHeight, pic.extension, '');
    if (r.ok) {
      // 속성은 복사하기 전에 정한다. 칸에 붙인 뒤 글자처럼 취급으로 바꾸면 엔진이 그 칸 문단의 줄 높이를 다시 계산하지 않아
      // 다음 문단이 그림 위에 겹치고 칸이 그림만큼 늘지 않았다. 붙일 때는 엔진이 줄 배치를 새로 한다
      w.setPictureProperties(sec, r.paraIdx, r.controlIdx, props);
      w.copyControl(sec, r.paraIdx, r.controlIdx);
      w.deletePictureControl(sec, r.paraIdx, r.controlIdx);
      copied = true;
    }
    w.mergeParagraph(sec, tmp);
    if (!r.ok) continue;
    w.deleteTextInCellByPath(sec, slot.para, JSON.stringify(slot.cellPara), slot.offset, slot.length);
    // 그림을 먼저 그 자리에 붙인다
    w.pasteInternalInCellByPath(sec, slot.para, JSON.stringify(slot.cellPara), slot.offset);
    if (flattened) {
      // 칸 안에 붙여 표 틀이 글자로 풀렸으면 그림이 칸 글자 중간에 걸려, 줄에 남은 폭보다 넓은 그림이 잘렸다.
      // 그림 앞뒤에서 칸 문단을 나눠 그림만 든 문단을 만든다. 나누기는 붙인 뒤에 해야 엔진이 뒤 문단 위치와 칸 높이를 다시 계산한다
      // (먼저 나눈 빈 문단에 붙이면 뒤 문단이 그림 위에 겹치고 칸이 그만큼 늘지 않았다)
      const at = JSON.stringify(slot.cellPara);
      if (w.getCellParagraphLengthByPath(sec, slot.para, at) > slot.offset + 1) w.splitParagraphInCellByPath(sec, slot.para, at, slot.offset + 1);
      if (slot.offset > 0) w.splitParagraphInCellByPath(sec, slot.para, at, slot.offset);
    }
    // 한컴 HTML 의 칸 높이(style height)는 한컴에서는 최소 높이라 그림이 더 크면 칸이 늘어나는데, 엔진은 그 높이에서
    // 그림 아래를 잘라 그렸다(사용자 확인 2026-11-06: 편집 화면만 잘리고 저장한 파일은 한컴에서 맞음). 그림을 넣은 본문 표 칸은
    // 높이를 0으로 다시 정해 내용만큼 늘게 한다. 중첩 표 칸은 칸 속성을 정할 길목이 없다
    if (!flattened && slot.cellPara.length === 1) {
      w.setCellProperties(sec, slot.para, slot.cellPara[0].controlIndex, slot.cellPara[0].cellIndex, { height: 0 });
    }
    // 그림 문단에 글자를 넣었다 지워 엔진이 칸 문단 줄 위치(사다리)를 다시 잡게 한다. 그래야 다음 문단이 그림 아래로 밀리고
    // (엔진 패치 0027, 한컴 저장값과 같음) 그림이 칸 맨 위에 놓인다. 붙이기만으로는 사다리를 다시 잡지 않았다
    if (!flattened) {
      const at = JSON.stringify(slot.cellPara);
      w.insertTextInCellByPath(sec, slot.para, at, 0, ' ');
      w.deleteTextInCellByPath(sec, slot.para, at, 0, 1);
    }
    // 붙인 뒤 칸 안 그림 속성을 다시 정하지 않는다(속성은 복사 전에 정했다). 다시 정하면 엔진이 그 칸 높이를 그림 높이로
    // 덮어써(그림 하나만 든 칸 규칙) 칸의 다른 글이 잘렸고, 본문 표는 표 문단의 줄 위치가 0으로 돌아가 다음 쪽으로 밀렸다
    // (사용자 확인 2026-11-06: 한컴은 같은 문서에서 표를 첫 쪽에 둔다)
  }
  if (copied) clearClipboard();
}

/**
 * 표 칸 안에 한컴 표째 붙이기. 엔진의 칸 안 HTML 붙여넣기는 표를 일부러 글자로 푼다(html_import.rs). 그래서 맨 바깥 표 문단 다음에
 * 임시 본문 문단을 만들어 본문처럼 붙이고 맞춘 뒤(표 속성·칸 테두리·그림), 그 범위를 엔진 안 클립보드로 복사해 칸 안에 붙이고
 * 임시 문단을 지운다. 엔진 안 복사·붙이기는 표를 중첩 표로 남기고 칸 높이도 다시 잰다(HTML로 바로 만든 중첩 표는 행 높이가 잘못됐다).
 * 맨 바깥 표 문단이 마지막 문단이면 임시 문단을 만들 자리가 없어 null, 이미 중첩 표 안 칸이면(칸 문단 모양을 읽는 길목이 없음) null
 * → 호출한 쪽이 종전처럼 칸 안에 글자로 붙인다
 */
export function pasteHancomInCell(w: PasteBridge, sec: number, top: number, cellPath: CellStep[], offset: number, html: string,
  tables: HancomTable[], pictures: LoadedPicture[], clearClipboard: () => void, drawings: (HancomDrawing & { marker: string })[] = []): { cellParaIdx: number; charOffset: number } | null {
  if (top + 1 >= w.getParagraphCount(sec) || cellPath.length !== 1) return null;
  const step = cellPath[0];
  const cellShape = w.getCellParaPropertiesAt(sec, top, step.controlIndex, step.cellIndex, step.cellParaIndex).paraShapeId;
  // 다음 문단 맨 앞에서 세 번 나눠 빈 문단 셋(앞·붙일 곳·뒤)을 만든다. 맨 바깥 표 문단은 그대로다(표 문단 끝에서 나누면 표가 새 문단으로 옮겨 갔다)
  const head = top + 1;
  for (let i = 0; i < 3; i++) w.splitParagraph(sec, head + i, 0);
  const r = JSON.parse(w.pasteHtml(sec, head + 1, 0, html)) as { paraIdx?: number };
  const end = r.paraIdx ?? head + 1;
  placeHancomObjects(w, sec, { kind: 'body', fromPara: head + 1, toPara: end }, tables, pictures, () => {});
  if (drawings.length > 0) placeHancomDrawings(w, sec, drawings);
  // 뒤의 빈 문단은 붙인 뒤 칸의 뒷글과 합쳐져 그 문단 모양을 정한다. 본문 다음 문단 모양(글머리표 등)이 칸 뒷글로 옮겨 가지 않게 칸 문단 모양으로 둔다
  if (cellShape !== undefined) w.setParaShapeId(sec, end + 1, cellShape);
  // 앞의 빈 문단부터 뒤의 빈 문단 맨 앞까지 복사한다. 칸 글자 사이에 붙여도 붙인 것이 앞뒤 칸 글과 다른 문단이 된다.
  // 표가 칸 글과 한 문단에 있으면 엔진이 그 문단의 뒷줄을 칸 높이에 넣지 않아 칸 글이 잘렸다.
  // 뒤 끝을 원래 다음 문단 맨 앞으로 잡으면 그 본문 문단의 줄 위치가 칸 뒷글에 따라와 뒷글이 그려지지 않았다
  w.copySelection(sec, head, 0, end + 1, 0);
  const pasted = JSON.parse(String(w.pasteInternalInCellByPath(sec, top, JSON.stringify(cellPath), offset))) as { cellParaIdx: number; charOffset: number };
  for (let p = end + 1; p >= head; p--) w.deleteParagraph(sec, p);
  clearClipboard();
  const tail = JSON.stringify([{ ...step, cellParaIndex: pasted.cellParaIdx }]);
  if (w.getCellParagraphLengthByPath(sec, top, tail) === 0) {
    // 칸 문단 끝에 붙였으면 뒤 문단이 비어 빈 줄이 하나 생긴다. 붙인 표 문단에 합쳐 없앤다
    w.mergeParagraphInCellByPath(sec, top, tail);
    const prev = JSON.stringify([{ ...step, cellParaIndex: pasted.cellParaIdx - 1 }]);
    return { cellParaIdx: pasted.cellParaIdx - 1, charOffset: w.getCellParagraphLengthByPath(sec, top, prev) };
  }
  // 칸 뒷글 문단은 본문 임시 문단의 줄 위치를 물려받아 칸 밖(본문 자리)에 그려졌다. 글자를 넣었다 지워 엔진이 그 문단을 칸 안에서 다시 배치하게 한다
  w.insertTextInCellByPath(sec, top, tail, pasted.charOffset, ' ');
  w.deleteTextInCellByPath(sec, top, tail, pasted.charOffset, 1);
  return { cellParaIdx: pasted.cellParaIdx, charOffset: pasted.charOffset };
}

/**
 * 한컴 도형을 자리 표시 글자 자리에 다시 만든다. 본문이면 상자마다 엔진 도형(글이 있으면 글상자)을 만들어 선·채우기·둥근 정도와
 * 글자(글꼴·크기·색·굵게·정렬)를 정하고, 여럿이면 묶은 뒤 한컴 배치(글자처럼 취급 등)로 맞춘다. 표 칸 안 자리는 도형을 만들 길목이
 * 없어 글상자 글자만 넣는다. 돌려주는 값: 글자만 넣은 도형 수 (사용자 요청 2026-11-09: 제목 도형의 'Ⅱ'·'시스템 현황'이 글자로 들어가야 함)
 */
export function placeHancomDrawings(w: PasteBridge, sec: number, drawings: (HancomDrawing & { marker: string })[]): number {
  let asText = 0;
  for (const d of drawings) {
    const hit = (w.searchAllText(d.marker, true, true) as { para: number; charOffset: number; length: number; cellContext?: unknown; cellPath?: CellStep[] }[])[0];
    if (!hit) continue;
    if (hit.cellContext || hit.cellPath?.length) {
      const at = JSON.stringify(hit.cellPath);
      w.deleteTextInCellByPath(sec, hit.para, at, hit.charOffset, hit.length);
      if (d.text) w.insertTextInCellByPath(sec, hit.para, at, hit.charOffset, d.text);
      asText++;
      continue;
    }
    w.deleteText(sec, hit.para, hit.charOffset, hit.length);
    for (const b of d.boxes) {
      const r = w.createShapeControl({
        sectionIdx: sec, paraIdx: hit.para, charOffset: hit.charOffset, width: b.width, height: b.height, horzOffset: b.x, vertOffset: b.y,
        treatAsChar: false, textWrap: 'InFrontOfText', shapeType: b.text ? 'textbox' : 'rectangle',
      });
      if (!r.ok) continue;
      w.setShapeProperties(sec, r.paraIdx, r.controlIdx, {
        lineType: b.lineColor === null ? 0 : 1, borderColor: b.lineColor ?? 0, borderWidth: b.lineWidth, roundRate: b.roundRate,
        fillType: b.fillColor === null ? 'none' : 'solid', ...(b.fillColor === null ? {} : { fillBgColor: b.fillColor }),
        ...(b.text ? {
          // 엔진은 'Top'·'Center'·'Bottom'만 받는다(소문자는 무시되어 위 맞춤으로 남았다, 사용자 확인 2026-11-09)
          tbVerticalAlign: b.text.vAlign[0].toUpperCase() + b.text.vAlign.slice(1), tbMarginLeft: b.text.margins[0], tbMarginRight: b.text.margins[1], tbMarginTop: b.text.margins[2], tbMarginBottom: b.text.margins[3],
        } : {}),
      });
      if (!b.text) continue;
      const t = b.text;
      w.insertTextInCellByPath(sec, r.paraIdx, JSON.stringify([{ controlIndex: r.controlIdx, cellIndex: 0, cellParaIndex: 0 }]), 0, t.text);
      const fontId = t.font ? w.findOrCreateFontId(t.font) : -1;
      w.applyCharFormatInCell(sec, r.paraIdx, r.controlIdx, 0, 0, 0, [...t.text].length, JSON.stringify({
        fontSize: t.size, textColor: hex(t.color), bold: t.bold, italic: t.italic, ...(fontId >= 0 ? { fontId } : {}),
      }));
      w.applyParaFormatInCell(sec, r.paraIdx, r.controlIdx, 0, 0, JSON.stringify({ alignment: t.align }));
    }
    // 만든 상자들을 찾는다: 한 자리에 차례로 넣으면 앞서 넣은 개체 번호가 밀려, 크기·위치로 다시 찾는다
    const targets: { paraIdx: number; controlIdx: number }[] = [];
    const used = new Set<number>();
    const count = w.getControlTextPositions(sec, hit.para).length;
    for (const b of d.boxes) {
      for (let ci = 0; ci < count; ci++) {
        if (used.has(ci)) continue;
        let p: { width?: number; height?: number; horzOffset?: number; vertOffset?: number };
        try {
          p = w.getShapeProperties(sec, hit.para, ci);
        } catch {
          continue; // 도형이 아님
        }
        if (p.width === b.width && p.height === b.height && p.horzOffset === b.x && p.vertOffset === b.y) {
          used.add(ci);
          targets.push({ paraIdx: hit.para, controlIdx: ci });
          break;
        }
      }
    }
    if (targets.length === 0) continue;
    const top = targets.length > 1 ? w.groupShapes(sec, targets) : { ok: true, ...targets[0] };
    if (top.ok) w.setShapeProperties(sec, top.paraIdx, top.controlIdx, { ...d.props, horzOffset: 0, vertOffset: 0 });
  }
  return asText;
}
