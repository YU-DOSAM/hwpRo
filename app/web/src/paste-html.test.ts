// 다른 프로그램에서 복사한 HTML 정리: 한컴·오피스의 꾸밈 정보가 글자로 들어가지 않고, 표·글자·그림은 남는다
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { cleanExternalHtml, ENGINE_HTML_LIMIT, pasteHancomInCell, placeHancomDrawings, placeHancomObjects, prepareExternalHtml, type PasteBridge } from '../../vendor/rhwp/rhwp-studio/src/engine/hwpro-paste-html.ts';
import { loadEngine } from '../../server/src/engine.ts';

const OFFICE = `<html xmlns:v="urn:schemas-microsoft-com:vml"><head><meta charset="utf-8"><title>x</title><style>
v\\:* {behavior:url(#default#vml);}
o\\:* {behavior:url(#default#vml);}
</style></head><body>
<!--StartFragment--><style>.shape {behavior:url(#default#vml);}</style><xml><o:shapedefaults/></xml>
<table border="1"><tr><td><p>업무구성도</p><!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:/Temp/a.png"/></v:shape><![endif]--><![if !vml]><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" width="10" height="10"><![endif]></td></tr></table>
<!--EndFragment--></body></html>`;

describe('cleanExternalHtml', () => {
  it('꾸밈·머리·오피스 XML·조건부 주석은 지우고 조각 표시·표·그림은 남긴다', () => {
    const out = cleanExternalHtml(OFFICE);
    expect(out).not.toMatch(/behavior|<style|<head|<xml|v:imagedata|\[if/i);
    expect(out).toContain('<!--StartFragment-->');
    expect(out).toContain('<!--EndFragment-->');
    expect(out).toContain('<table');
    expect(out).toContain('업무구성도');
    expect(out).toContain('<img src="data:image/png');
  });

  it('엔진에 넣으면 꾸밈 정보가 글자로 들어가지 않는다 (고치기 전에는 들어갔다)', () => {
    const E = loadEngine();
    const paste = (html: string) => {
      const doc = E.HwpDocument.createEmpty();
      doc.createBlankDocument();
      doc.pasteHtml(0, 0, 0, html);
      const saved = new E.HwpDocument(doc.exportHwp());
      const hits = (t: string) => JSON.parse(saved.searchAllText(t, false, true)).length;
      return { css: hits('behavior'), text: hits('업무구성도') };
    };
    expect(paste(OFFICE).css).toBeGreaterThan(0);
    expect(paste(cleanExternalHtml(OFFICE))).toEqual({ css: 0, text: 1 });
  });
});

describe('prepareExternalHtml', () => {
  // 한컴처럼 그림을 HTML 안에 데이터(data:)로 넣은 큰 HTML
  const bigImage = `data:image/png;base64,${'A'.repeat(600_000)}`;

  it('글자 없이 그림만 있으면(표 틀 안 그림) 그림 파일로 꺼낸다', () => {
    const p = prepareExternalHtml(`<style>v\\:* {behavior:url(#default#vml);}</style><!--StartFragment--><table><tr><td><p>&nbsp;</p><img src="${bigImage}"></td></tr></table><!--EndFragment-->`);
    expect(p.images).toHaveLength(1);
    expect(p.images[0].type).toBe('image/png');
    expect(p.images[0].size).toBe(450_000);
    expect(p.html).toBe('');
  });

  it('글자와 함께 엔진 한도를 넘으면 그림만 빼고 표·글자는 붙인다', () => {
    const p = prepareExternalHtml(`<table><tr><td>업무구성도</td><td><img src="${bigImage}"></td></tr></table>`);
    expect(p.images).toEqual([]);
    expect(p.dropped).toBe(1);
    expect(p.html.length).toBeLessThan(ENGINE_HTML_LIMIT);
    expect(p.html).toContain('업무구성도');
  });

  // 실제 한컴 클립보드(2026-11-05)와 같은 구조: 머리의 조건부 주석은 "<![endif]" 다음 줄에 "-->", 그림은 file: 주소,
  // 그림 데이터와 개체 속성은 끝의 [data-hwpjson] 주석 안(cs: 개체, bidt: base64). 문자열 안에 날 줄바꿈이 있다
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const hwpjson = `{\r"documentPr": {\r"dn": "test.hwp"\r},\r"cs": {\r`
    + `"01": { "cc": 2, "ci": 1936024420 },\r`
    + `"02": { "cc": 11, "ci": 1952607264, "tw": 1, "pta": true, "pvr": 2, "phr": 3, "pfw": true, "pao": false, "swi": 47907, "she": 33592, "tr": [ [ { "so": "09", "li": 1 } ] ] },\r`
    + `"03": { "cc": 11, "ci": 1735618336, "tw": 1, "pta": false, "pvr": 2, "phr": 2, "pfw": true, "pao": false, "swi": 46887, "she": 32310, "sc": "그림입니다\r\n원본 그림", "rc": { "cw": 46887, "ch": 32310, "ow": 79140, "oh": 54540, "img": { "bi": "01DD.png" } } }\r},\r"bf": {\r"B1": { "lt": 1, "lw": 1, "lc": 0, "rt": 1, "rw": 1, "rc": 0, "tt": 1, "tw": 1, "tc": 0, "bbt": 1, "bbw": 1, "bbc": 0, "fi": { } }\r},\r"sl": {\r"09": { "tc": { "bf": "B1" } }\r},\r`
    + `"bi": [\r{\r"ty": "image/png",\r"sr": "01DD.png"\r}\r],\r"bidt": {\r"01DD.png": "${PNG}"\r}\r}`;
  const hancom = (cell: string) => `<html xmlns:v="urn:schemas-microsoft-com:vml"><head><meta content="text/html; charset=utf-8" http-equiv="content-type"/>`
    + `<!--[if !mso]>\n<style>\nv\\:* {behavior:url(#default#vml);}\n</style>\n<![endif]\n--><style>\n<!--p.0\n{line-height:160%;}\n-->\n</style></head>`
    + `<body><!--StartFragment--><p class="0"><table style="border-collapse:collapse;"><tr><td style="width:479pt;"><p class="0">${cell}`
    + `<!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:\\Users\\u\\AppData\\Local\\Temp\\Hnc\\BinData\\EMB1.bmp"/></v:shape><![endif]-->`
    + `<![if !vml]><img alt="그림입니다" height="323pt" src="file:///C:\\Users\\u\\AppData\\Local\\Temp\\tmp1.jpg" width="468pt"/><![endif]></p>`
    + `<p class="0">&nbsp;<o:p/></p></td></tr></table><span>  </span></p>`
    + `<div id='hwpEditorBoardContent' data-hjsonver='1.0'><!--[data-hwpjson]${hwpjson}--></div><!--EndFragment--></body></html>`;

  it('도형과 그림이 함께 복사되면 그림은 크기로 짝지어 넣고, 도형은 다시 만들 자리 표시를 남긴다', () => {
    // 사용자 확인(2026-11-09): 제목 도형(그림 파일로만 들어옴)과 업무구성도를 함께 복사하면, HTML 그림 2개와 그림 데이터 1개의
    // 수가 달라 그림을 모두 뺐다. 제목 글자도 빠졌다
    const drawing = `"00": { "cc": 11, "pta": true, "swi": 48004, "she": 3921, "rc": { "cw": 48004, "ch": 3921, "co": [ ] } },\r`;
    const lists = `"t1": { "co": "00", "dt": { "lw": 4422 }, "hp": "p1" },\r"p1": { "np": "", "ru": [ { "ch": [ { "t": "Ⅱ" } ] } ] },\r`
      + `"t2": { "co": "00", "dt": { "lw": 41851 }, "hp": "p2" },\r"p2": { "np": "", "ru": [ { "ch": [ { "t": " 시스템 현황" } ] } ] },\r`;
    const html = hancom('')
      .replace('"cs": {\r', `"cs": {\r${drawing}`)
      .replace('"sl": {\r', `"sl": {\r${lists}`)
      .replace('<body><!--StartFragment-->', '<body><!--StartFragment--><p class="0"><![if !vml]><img src="file:///C:/Temp/DRW1.gif" width="481pt" height="40pt"/><![endif]></p>');
    const p = prepareExternalHtml(html);
    expect(p.pictures).toHaveLength(1);
    expect(p.drawings).toHaveLength(1);
    expect(p.drawings![0].text).toBe('Ⅱ 시스템 현황'); // 표 칸 안처럼 도형을 만들 수 없는 자리에서는 이 글자를 넣는다
    expect(p.dropped).toBe(0);
    expect(p.html).toContain(p.drawings![0].marker);
    expect(p.html).toContain(p.pictures[0].marker);
    expect(p.html).not.toMatch(/file:/);
  });

  it('한컴 묶음 도형(제목)은 상자들을 다시 만들어 묶고, 글상자 글자는 글자로 들어간다', async () => {
    // 사용자 요청(2026-11-09): 제목 도형의 'Ⅱ'·'시스템 현황'은 그림이 아니라 글자로 들어가야 한다
    const E = loadEngine();
    const m = (sx: number, sy: number, tx: number, ty: number) => `{ "e1": ${sx}, "e2": 0, "e3": ${tx}, "e4": 0, "e5": ${sy}, "e6": ${ty} }`;
    const kid = (tx: number, ty: number, sx: number, sy: number, fill: string, so: string) =>
      `{ "ow": 5000, "oh": 3000, "rra": 16, "so": "${so}", "in": { "tm": ${m(1, 1, tx, ty)}, "re": [ { "sm": ${m(sx, sy, 0, 0)}, "ro": ${m(1, 1, 0, 0)} } ] }, "ls": { "co": 12632256, "wi": 113, "st": 1 }, "fb": ${fill} }`;
    const drawing = `"00": { "cc": 11, "pta": true, "tw": 1, "pvr": 2, "phr": 3, "swi": 48000, "she": 4000, "rc": { "cw": 48000, "ch": 4000, "co": [ `
      + `${kid(0, 0, 1, 1.3333, '{ }', '')}, ${kid(6000, 0, 8.4, 1.3333, '{ "wb": { "fc": 10053171 } }', 't1')} ] } },\r`;
    const lists = `"t1": { "co": "00", "va": 1, "dt": { "ml": 283, "mr": 283, "mt": 283, "mb": 283 }, "hp": "p1" },\r`
      + `"p1": { "np": "", "pp": "q1", "ru": [ { "cp": "c1", "ch": [ { "t": "시스템 현황" } ] } ] },\r`;
    const html = hancom('')
      .replace('"cs": {\r', `"cs": {\r${drawing}`)
      .replace('"sl": {\r', `"sl": {\r${lists}`)
      .replace('"bi": [', '"cp": { "c1": { "he": 2000, "tc": 16777215, "bo": true, "f1": "함초롬돋움" } },\r"pp": { "q1": { "ah": 3 } },\r"bi": [')
      .replace('<body><!--StartFragment-->', '<body><!--StartFragment--><p class="0"><![if !vml]><img src="file:///C:/Temp/DRW1.gif" width="480pt" height="40pt"/><![endif]></p>');
    const p = prepareExternalHtml(html);
    expect(p.drawings).toHaveLength(1);
    expect(p.drawings![0].boxes.map((b) => [b.x, b.y, b.width, b.height, b.fillColor, b.text?.text ?? null]))
      .toEqual([[0, 0, 5000, 4000, null, null], [6000, 0, 42000, 4000, 10053171, '시스템 현황']]);
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const r = JSON.parse(doc.pasteHtml(0, 2, 0, p.html));
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 2, toPara: r.paraIdx }, p.tables, loaded, () => doc.clearClipboard());
    expect(placeHancomDrawings(bridgeOf(doc), 0, p.drawings!)).toBe(0);
    expect(JSON.parse(doc.searchAllText('hwpro-', false, true))).toEqual([]);
    const saved = new E.HwpDocument(doc.exportHwp());
    const group = JSON.parse(saved.getControls()).find((c: { list: number; userDesc: string }) => !c.list && c.userDesc === '그리기');
    expect(group?.props).toMatchObject({ TreatAsChar: 1, Width: 48000, Height: 4000 });
    const runs = JSON.parse(saved.getPageTextLayout(JSON.parse(saved.getPageOfPosition(0, group.para)).page)).runs as { text: string; textColor: string; bold: boolean; fontSize: number }[];
    expect(runs.find((x) => x.text.includes('시스템 현황'))).toMatchObject({ textColor: '#ffffff', bold: true });
    // 붙인 직후에도 글상자 세로 가운데(종전에는 'center'를 엔진이 무시해 위에 붙었다가 저장·다시 열면 가운데로 갔다)
    // 그리고 글자를 누르면 묶음 안 글상자 편집으로 들어간다 (엔진 패치 0030, 사용자 확인 2026-11-09)
    for (const d of [doc, saved]) {
      const pg = JSON.parse(d.getPageOfPosition(0, group.para)).page;
      const run = JSON.parse(d.getPageTextLayout(pg)).runs.find((x: { text: string }) => x.text.includes('시스템 현황'));
      expect(run.y).toBeCloseTo(317.9, 0); // 상자 위 304.6(쪽 첫 문단 위 간격 20px 포함, 엔진 패치 0052) + (높이 53.3 − 글자 26.7) / 2
      const hit = JSON.parse(d.hitTest(pg, run.x + 5, run.y + run.h / 2));
      expect(hit).toMatchObject({ isTextBox: true, parentParaIndex: group.para, cellIndex: run.cellIdx });
      d.insertTextInCell(0, hit.parentParaIndex, hit.controlIndex, hit.cellIndex, 0, 0, '가');
      expect(d.getTextInCell(0, hit.parentParaIndex, hit.controlIndex, hit.cellIndex, 0, 0, 7)).toBe('가시스템 현황');
      // 찾기도 묶음 안 글상자를 본다 (엔진 패치 0031)
      const found = JSON.parse(d.searchAllText('가시스템', false, true)) as { cellContext?: unknown }[];
      expect(found.map((f) => f.cellContext)).toEqual([{ parentPara: hit.parentParaIndex, ctrlIdx: hit.controlIndex, cellIdx: hit.cellIndex, cellPara: 0 }]);
    }
  });

  it('빈 문서에 한컴 블록을 붙이면 맨 위 빈 줄이 없고, 표 문단은 <p> 모양을 따르며, 표 뒤에 문단 부호·커서 자리가 있다', () => {
    // 사용자 확인(2026-11-10): 빈 문서 첫 줄이 비고, 표 시작 자리가 한컴과 다르고, 표 뒤 문단 부호가 없어 다음 줄로 갈 수 없었다 (엔진 패치 0033)
    const E = loadEngine();
    const json = `{"cs": {"T": { "cc": 11, "tw": 1, "pta": true, "pvr": 2, "phr": 2, "tr": [ [ { "so": "a" } ] ] }},"sl": {"a": { "tc": { } }}}`;
    const cells = Array.from({ length: 3 }, (_, k) => `<td style="width:150pt;height:40pt;"><p>칸${k}</p></td>`).join('');
    const html = `<html><head><meta content="text/html; charset=utf-8" http-equiv="content-type"/></head><body><!--StartFragment-->`
      + `<p class="0" style="margin-top:15.0pt;"><span>추진 체계</span></p>`
      + `<p class="0" style="margin-left:37.7pt;text-indent:-37.7pt;text-align:center;"><table><tr>${cells}</tr></table></p>`
      + `<div id='hwpEditorBoardContent' data-hjsonver='1.0'><!--[data-hwpjson]${json}--></div><!--EndFragment--></body></html>`;
    const p = prepareExternalHtml(html);
    const doc = E.HwpDocument.createEmpty();
    doc.createBlankDocument();
    const r = JSON.parse(doc.pasteHtml(0, 0, 0, p.html));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 0, toPara: r.paraIdx }, p.tables, [], () => doc.clearClipboard());
    expect(doc.getTextRange(0, 0, 0, 5)).toBe('추진 체계'); // 첫 문단에 바로 들어간다(구역 정의는 그대로)
    expect(JSON.parse(doc.getControlTextPositions(0, 0)).length).toBeGreaterThan(0);
    const tp = JSON.parse(doc.getParaPropertiesAt(0, 1));
    expect(tp).toMatchObject({ alignment: 'center', marginLeft: 0 });
    expect(tp.indent).toBeCloseTo(-50.3, 0);
    // 표 뒤 문단 부호: 그린 글자 줄이 있고, 그 오른쪽을 누르면 표 뒤(1)에 커서가 놓인다
    const runs = JSON.parse(doc.getPageTextLayout(0)).runs.filter((x: { paraIdx: number; parentParaIdx?: number }) => x.paraIdx === 1 && x.parentParaIdx === undefined);
    expect(runs.map((x: { charStart: number }) => x.charStart)).toEqual([1]);
    const after = JSON.parse(doc.getCursorRect(0, 1, 1));
    expect(JSON.parse(doc.hitTest(after.pageIndex, after.x + 8, after.y + after.height / 2))).toMatchObject({ paragraphIndex: 1, charOffset: 1 });
    // 거기서 Enter(문단 나누기)를 치면 표 뒤에 새 문단이 생긴다
    doc.splitParagraph(0, 1, 1);
    expect(doc.getParagraphCount(0)).toBe(3);
    expect(JSON.parse(doc.getControlTextPositions(0, 1)).length).toBe(1);
    expect(JSON.parse(doc.getControlTextPositions(0, 2)).length).toBe(0);
  });

  it('한컴 표의 제목 줄 반복(rh)·쪽 나눔(pb)·머리글 칸(tc.he)을 옮긴다', async () => {
    // 사용자 확인(2026-11-09): 붙인 표가 다음 쪽에서 머리글 줄을 되풀이하지 않았다. 한컴 원본 표는 rh true, pb 2, 첫 줄 칸 he true
    const E = loadEngine();
    const json = `{
"cs": {
"T": { "cc": 11, "tw": 1, "pta": false, "pvr": 2, "phr": 3, "rh": true, "pb": 2, "tr": [ [ { "so": "h" } ], [ { "so": "b" } ] ] }
},
`
      + `"sl": {
"h": { "tc": { "he": true } },
"b": { "tc": { "he": false } }
}
}`;
    const html = `<html><head><meta content="text/html; charset=utf-8" http-equiv="content-type"/></head><body><!--StartFragment-->`
      + `<table><tr><td><p>머리줄</p></td></tr><tr><td><p>내용줄</p></td></tr></table>`
      + `<div id='hwpEditorBoardContent' data-hjsonver='1.0'><!--[data-hwpjson]${json}--></div><!--EndFragment--></body></html>`;
    const p = prepareExternalHtml(html);
    expect(p.tables[0].props).toMatchObject({ repeatHeader: true, pageBreak: 2 });
    expect(p.tables[0].cells.map((c) => c?.isHeader ?? false)).toEqual([true, false]);
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const r = JSON.parse(doc.pasteHtml(0, 2, 0, p.html));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 2, toPara: r.paraIdx }, p.tables, [], () => doc.clearClipboard());
    const at = JSON.parse(doc.searchAllText('머리줄', false, true))[0].cellContext;
    expect(JSON.parse(doc.getTableProperties(0, at.parentPara, at.ctrlIdx))).toMatchObject({ repeatHeader: true, pageBreak: 2 });
    expect([0, 1].map((k) => JSON.parse(doc.getCellProperties(0, at.parentPara, at.ctrlIdx, k)).isHeader)).toEqual([true, false]);
  });

  it('한컴 표째 복사: 그림 자리에 표시 글자를 넣어 표를 엔진에 넘기고, 그림·표의 원래 배치를 hwpjson에서 읽는다', () => {
    const p = prepareExternalHtml(hancom(''));
    expect(p.images).toEqual([]);
    expect(p.dropped).toBe(0);
    expect(p.html).toContain('<table'); // 고치기 전에는 머리의 조건부 주석이 표 앞부분까지 지웠다
    expect(p.html).not.toMatch(/file:|hwpjson|behavior/);
    expect(p.pictures).toHaveLength(1);
    expect(p.html).toContain(p.pictures[0].marker);
    expect(p.pictures[0].file.type).toBe('image/png');
    expect(p.pictures[0].file.size).toBe(70);
    expect(p.pictures[0].props).toEqual({ treatAsChar: false, textWrap: 'TopAndBottom', vertRelTo: 'Para', horzRelTo: 'Column', restrictInPage: true, allowOverlap: false, width: 46887, height: 32310, originalWidth: 79140, originalHeight: 54540, description: '그림입니다\r\n원본 그림' });
    const line = { type: 1, width: 1, color: '#000000' }; // 실선, 굵기 번호 1 = 0.12mm (HTML 에는 0.28pt 로 반올림돼 있다)
    expect(p.tables).toEqual([{
      props: { treatAsChar: true, textWrap: 'TopAndBottom', vertRelTo: 'Para', horzRelTo: 'Para', restrictInPage: true, allowOverlap: false },
      cells: [{ borderLeft: line, borderRight: line, borderTop: line, borderBottom: line, fillType: 'none' }],
    }]);
  });

  it('엔진에 붙인 뒤 맞추면 표는 글자처럼 취급, 그림은 칸 안 문단에 원래 배치로 들어가고 저장해 다시 열어도 같다', async () => {
    const E = loadEngine();
    for (const cell of ['', '업무구성도']) {
      const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
      const paras = doc.getParagraphCount(0);
      const p = prepareExternalHtml(hancom(cell));
      const r = JSON.parse(doc.pasteHtml(0, 2, 0, p.html));
      const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
      let cleared = 0;
      placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 2, toPara: r.paraIdx }, p.tables, loaded, () => { doc.clearClipboard(); cleared += 1; });
      expect(cleared).toBe(1);
      expect(doc.getParagraphCount(0)).toBe(paras + 1); // 엔진이 붙인 만큼만 늘고 임시 문단은 남지 않는다
      // 첫 쪽에 자리가 있으면 첫 쪽에 둔다. 붙인 뒤 칸 안 그림 속성을 다시 정하던 때는 표 문단 줄 위치가 0으로 돌아가 다음 쪽으로 밀렸다
      expect(JSON.parse(doc.getPageOfPosition(0, 2)).page).toBe(0);
      expect(doc.hasInternalClipboard()).toBe(false);
      const saved = new E.HwpDocument(doc.exportHwp());
      expect(JSON.parse(saved.searchAllText('hwpro-img', false, true))).toEqual([]);
      if (cell) expect(JSON.parse(saved.searchAllText(cell, false, true))).toHaveLength(1);
      const t = JSON.parse(saved.getTableProperties(0, 2, 0));
      // 표 전체 배경은 칠하지 않는다(엔진 패치 0022 전에는 이 문서의 3번 하늘색이 칠해졌다)
      expect({ tac: t.treatAsChar, wrap: t.textWrap, fill: t.fillType }).toEqual({ tac: true, wrap: 'TopAndBottom', fill: 'none' });
      const path = JSON.stringify([{ controlIndex: 0, cellIndex: 0, cellParaIndex: 0 }]);
      const pic = JSON.parse(saved.getCellPicturePropertiesByPath(0, 2, path, 0));
      expect({ w: pic.width, h: pic.height, tac: pic.treatAsChar, wrap: pic.textWrap, v: pic.vertRelTo, hz: pic.horzRelTo, restrict: pic.restrictInPage, desc: pic.description })
        .toEqual({ w: 46887, h: 32310, tac: false, wrap: 'TopAndBottom', v: 'Para', hz: 'Column', restrict: true, desc: '그림입니다\r\n원본 그림' });
      // 원래 크기는 한컴 값, 자르기는 없음(그대로 두면 원래 크기와의 차이가 잘라 낸 양으로 보였다)
      expect([pic.originalWidth, pic.originalHeight, pic.cropLeft, pic.cropTop, pic.cropRight, pic.cropBottom]).toEqual([79140, 54540, 0, 0, 0, 0]);
      const cellProps = JSON.parse(saved.getCellProperties(0, 2, 0, 0));
      expect([cellProps.borderLeft, cellProps.borderTop, cellProps.fillType]).toEqual([{ type: 1, width: 1, color: '#000000' }, { type: 1, width: 1, color: '#000000' }, 'none']);
    }  });
  it('한컴 HTML 칸 높이가 그림보다 낮으면 칸 높이를 다시 정해 그림이 잘리지 않는다', async () => {
    // 실제 한컴 클립보드는 칸에 style height(한컴에서는 최소 높이)가 있어, 엔진이 그 높이에서 그림 아래를 잘라 그렸다(사용자 확인 2026-11-06)
    const E = loadEngine();
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const p = prepareExternalHtml(hancom('').replace('<td style="width:479pt;">', '<td style="width:479pt;height:200pt;">'));
    const r = JSON.parse(doc.pasteHtml(0, 2, 0, p.html));
    expect(JSON.parse(doc.getCellProperties(0, 2, 0, 0)).height).toBe(20000); // 칸 높이 200pt 가 들어왔다
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 2, toPara: r.paraIdx }, p.tables, loaded, () => doc.clearClipboard());
    expect(JSON.parse(doc.getCellProperties(0, 2, 0, 0)).height).toBe(0);
    // 그림 바닥이 칸을 자르는 사각형(clipPath) 안에 있다
    const page = JSON.parse(doc.getPageOfPosition(0, 2)).page;
    const svg = doc.renderPageSvg(page);
    const img = svg.match(/<image[^>]*>/)![0];
    const bottom = Number(img.match(/ y="([-0-9.]+)"/)![1]) + Number(img.match(/ height="([-0-9.]+)"/)![1]);
    const clips = [...svg.matchAll(/<clipPath[^>]*>\s*<rect[^>]* y="([-0-9.]+)"[^>]* height="([-0-9.]+)"/g)].map((m) => Number(m[1]) + Number(m[2]));
    expect(clips.some((c) => c + 0.5 >= bottom && c < bottom + 200)).toBe(true);
  });

  it('실제 한컴 HTML 모양(문단 앞뒤 서식 공백·빈 문단 표시)이어도 칸 문단은 비고, 그림은 칸 맨 위에, 칸은 그림만큼만 큰다', async () => {
    // 사용자 비교(2026-11-06): 빈칸 글줄이 그림 위아래에 생기고 다음 문단이 그림 아래로 밀리지 않아 표가 한컴보다 컸다 (엔진 패치 0027)
    const E = loadEngine();
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const real = hancom('')
      .replace('<td style="width:479pt;"><p class="0">', '<td style="width:479pt;height:200pt;"><p class="0" style="margin-top:2.0pt;text-align:center;">  ')
      .replace('<![endif]></p>', '<![endif]>  </p>')
      .replace('<p class="0">&nbsp;<o:p/></p>', '<p class="0">  <![if !supportEmptyParas]>&nbsp;<![endif]>  <o:p/></p>');
    expect(real).toContain('supportEmptyParas');
    const p = prepareExternalHtml(real);
    const r = JSON.parse(doc.pasteHtml(0, 2, 0, p.html));
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 2, toPara: r.paraIdx }, p.tables, loaded, () => doc.clearClipboard());
    const n = doc.getCellParagraphCount(0, 2, 0, 0);
    const texts = Array.from({ length: n }, (_, k) => doc.getTextInCell(0, 2, 0, 0, k, 0, doc.getCellParagraphLength(0, 2, 0, 0, k)));
    expect(texts).toEqual(['', '']);
    const svg = doc.renderPageSvg(JSON.parse(doc.getPageOfPosition(0, 2)).page);
    const img = svg.match(/<image[^>]*>/)![0];
    const top = Number(img.match(/ y="([-0-9.]+)"/)![1]);
    const height = Number(img.match(/ height="([-0-9.]+)"/)![1]);
    // 그림을 감싼 칸(그림보다 크고 그림 위쪽 가까이에서 시작하는 자르기 사각형)
    const cell = [...svg.matchAll(/<clipPath[^>]*>\s*<rect[^>]* y="([-0-9.]+)"[^>]* height="([-0-9.]+)"/g)]
      .map((m) => ({ y: Number(m[1]), h: Number(m[2]) }))
      .find((c) => c.y <= top && top - c.y < 30 && c.h >= height);
    expect(cell).toBeDefined();
    expect(top - cell!.y).toBeLessThan(12); // 고치기 전에는 빈칸 글줄 아래(약 23px)에 그림이 놓였다
    expect(cell!.h - height).toBeLessThan(30); // 그림 + 빈 문단 한 줄 정도 (고치기 전 약 46px)
  });

  it('문서 맨 앞(구역 정의가 든 첫 문단)에 붙여도 구역 정의·단 정의·쪽 번호 위치가 남는다 (엔진 패치 0025)', async () => {
    // 사용자 확인(2026-11-06): 첫 문단에 표째 붙여 저장하니 단 정의·쪽 번호 위치가 빠져 한컴에서 112쪽 문서가 137쪽이 됐다
    const E = loadEngine();
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const kinds = () => JSON.parse(doc.getControls()).filter((c: { list: number; para: number }) => !c.list && c.para <= 1).map((c: { ctrlId: string }) => c.ctrlId).sort().join(',');
    const before = kinds();
    const p = prepareExternalHtml(hancom('업무구성도'));
    const r = JSON.parse(doc.pasteHtml(0, 0, 0, p.html));
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'body', fromPara: 0, toPara: r.paraIdx }, p.tables, loaded, () => doc.clearClipboard());
    const saved = new E.HwpDocument(doc.exportHwp());
    const head = JSON.parse(saved.getControls()).filter((c: { list: number; para: number }) => !c.list && c.para === 0).map((c: { ctrlId: string }) => c.ctrlId);
    expect(head).toEqual(expect.arrayContaining(['secd', 'cold', 'pgnp']));
    expect(JSON.parse(saved.getColumnDef(0)).columnCount).toBe(1);
    expect(before).toContain('cold');
  });

  it('표 칸 안에 붙이면 표 틀은 엔진이 글자로 풀고, 그림은 그 칸 안 자기 문단에 글자처럼 취급으로 들어간다', async () => {
    const E = loadEngine();
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    // footnote-01 첫머리 제목 표: 0번 문단의 3번 개체, 칸 1개
    const outer = { controlIndex: 3, cellIndex: 0, cellParaIndex: 0 };
    expect(JSON.parse(doc.getTableDimensions(0, 0, 3)).cellCount).toBe(1);
    const p = prepareExternalHtml(hancom(''));
    const r = JSON.parse(doc.pasteHtmlInCell(0, 0, 3, 0, 0, 0, p.html));
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    let cleared = 0;
    placeHancomObjects(bridgeOf(doc), 0, { kind: 'cell', para: 0, cellPath: [outer], fromCellPara: 0, toCellPara: r.cellParaIdx }, p.tables, loaded, () => { doc.clearClipboard(); cleared += 1; });
    expect(cleared).toBe(1);
    const saved = new E.HwpDocument(doc.exportHwp());
    expect(JSON.parse(saved.searchAllText('hwpro-img', false, true))).toEqual([]); // 고치기 전에는 자리 표시 글자만 남고 그림이 빠졌다
    // 그림만 든 칸 문단을 찾는다 (자리 표시가 칸 글자 중간에 있어도 그 자리에서 문단을 나눠 그림만 둔다)
    const found: unknown[] = [];
    for (let cp = 0; cp < saved.getCellParagraphCount(0, 0, 3, 0); cp++) {
      try {
        const pic = JSON.parse(saved.getCellPicturePropertiesByPath(0, 0, JSON.stringify([{ ...outer, cellParaIndex: cp }]), 0));
        found.push([saved.getCellParagraphLength(0, 0, 3, 0, cp), pic.treatAsChar, pic.textWrap, pic.restrictInPage, pic.width]);
      } catch { /* 그림 없는 문단 */ }
    }
    expect(found).toEqual([[0, true, 'TopAndBottom', true, 46887]]); // 글자 0개(개체는 문단 길이에 세지 않는다) = 그림만 든 문단, 글자처럼 취급
  });
  it('표 칸 안에 붙이면 본문 임시 문단에서 맞춘 표를 칸 안 중첩 표로 옮기고, 임시 문단은 남지 않는다', async () => {
    const E = loadEngine();
    const doc = new E.HwpDocument(new Uint8Array(readFileSync(new URL('../../fixtures/samples/footnote-01.hwp', import.meta.url))));
    const paras = doc.getParagraphCount(0);
    const outer = { controlIndex: 3, cellIndex: 0, cellParaIndex: 0 };
    const len = doc.getCellParagraphLength(0, 0, 3, 0, 0);
    const p = prepareExternalHtml(hancom('업무구성도'));
    const loaded = await Promise.all(p.pictures.map(async (pic) => ({ marker: pic.marker, data: new Uint8Array(await pic.file.arrayBuffer()), extension: 'png', naturalWidth: 1, naturalHeight: 1, props: pic.props })));
    let cleared = 0;
    const r = pasteHancomInCell(bridgeOf(doc), 0, 0, [outer], len, p.html, p.tables, loaded, () => { doc.clearClipboard(); cleared += 1; });
    expect(r).not.toBeNull();
    expect(cleared).toBe(1);
    expect(doc.hasInternalClipboard()).toBe(false);
    expect(doc.getParagraphCount(0)).toBe(paras); // 임시 문단은 지웠다
    if (process.env.HWPRO_SVG_OUT) writeFileSync(process.env.HWPRO_SVG_OUT, doc.renderPageSvg(0));
    const saved = new E.HwpDocument(doc.exportHwp());
    if (process.env.HWPRO_SVG_OUT) writeFileSync(process.env.HWPRO_SVG_OUT.replace('.svg', '-saved.svg'), saved.renderPageSvg(0));
    expect(JSON.parse(saved.searchAllText('hwpro-img', false, true))).toEqual([]);
    expect(JSON.parse(saved.searchAllText('업무구성도', false, true))).toHaveLength(1);
    // 칸 안 문단에서 중첩 표를 찾아 속성과 그 안의 그림을 본다
    let nested: { cp: number; ci: number } | null = null;
    for (let cp = 0; cp < saved.getCellParagraphCount(0, 0, 3, 0) && !nested; cp++) {
      for (let ci = 0; ci < 4 && !nested; ci++) {
        try {
          saved.getTableDimensionsByPath(0, 0, JSON.stringify([{ ...outer, cellParaIndex: cp }, { controlIndex: ci, cellIndex: 0, cellParaIndex: 0 }]));
          nested = { cp, ci };
        } catch { /* 표 아님 */ }
      }
    }
    expect(nested).not.toBeNull();
    const tablePath = [{ ...outer, cellParaIndex: nested!.cp }, { controlIndex: nested!.ci, cellIndex: 0, cellParaIndex: 0 }];
    const t = JSON.parse(saved.getTablePropertiesByPath(0, 0, JSON.stringify(tablePath)));
    expect({ tac: t.treatAsChar, wrap: t.textWrap }).toEqual({ tac: true, wrap: 'TopAndBottom' });
    const pic = JSON.parse(saved.getCellPicturePropertiesByPath(0, 0, JSON.stringify(tablePath), 0));
    expect({ w: pic.width, h: pic.height, tac: pic.treatAsChar, wrap: pic.textWrap }).toEqual({ w: 46887, h: 32310, tac: false, wrap: 'TopAndBottom' });
  });

  it('한도 안이면 그림도 그대로 둔다', () => {
    const small = '<p>글</p><img src="data:image/png;base64,iVBORw0KGgo=">';
    expect(prepareExternalHtml(small)).toEqual({ html: small, images: [], dropped: 0, pictures: [], tables: [] });
  });
});

// 편집기의 WasmBridge 처럼 엔진 문서를 감싼다 (placeHancomObjects 가 쓰는 것만)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bridgeOf(d: any): PasteBridge {
  return {
    getParagraphLength: (s, p) => d.getParagraphLength(s, p),
    getControlTextPositions: (s, p) => JSON.parse(d.getControlTextPositions(s, p)),
    getTableDimensionsByPath: (s, p, path) => JSON.parse(d.getTableDimensionsByPath(s, p, path)),
    getCellParagraphCountByPath: (s, p, path) => d.getCellParagraphCountByPath(s, p, path),
    getCellParagraphLengthByPath: (s, p, path) => d.getCellParagraphLengthByPath(s, p, path),
    getTextInCellByPath: (s, p, path, o, n) => d.getTextInCellByPath(s, p, path, o, n),
    setTablePropertiesByPath: (s, p, path, o) => d.setTablePropertiesByPath(s, p, path, JSON.stringify(o)),
    setCellProperties: (s, p, c, k, o) => d.setCellProperties(s, p, c, k, JSON.stringify(o)),
    searchAllText: (q, cs, ic) => JSON.parse(d.searchAllText(q, cs, ic)),
    deleteText: (s, p, o, n) => d.deleteText(s, p, o, n),
    deleteTextInCellByPath: (s, pp, path, o, n) => d.deleteTextInCellByPath(s, pp, path, o, n),
    splitParagraphInCellByPath: (s, pp, path, o) => d.splitParagraphInCellByPath(s, pp, path, o),
    splitParagraph: (s, p, o) => d.splitParagraph(s, p, o),
    mergeParagraph: (s, p) => d.mergeParagraph(s, p),
    insertPicture: (s, p, o, path, data, w, h, nw, nh, ext, desc = '') => JSON.parse(d.insertPicture(s, p, o, path, data, w, h, nw, nh, ext, desc)),
    copyControl: (s, p, c, path = '') => d.copyControl(s, p, path, c),
    deletePictureControl: (s, p, c) => d.deletePictureControl(s, p, c),
    pasteInternalInCellByPath: (s, pp, path, o) => d.pasteInternalInCellByPath(s, pp, path, o),
    setPictureProperties: (s, p, c, o) => d.setPictureProperties(s, p, c, JSON.stringify(o)),
    getParagraphCount: (s) => d.getParagraphCount(s),
    pasteHtml: (s, p, o, html) => d.pasteHtml(s, p, o, html),
    copySelection: (s, a, ao, b, bo) => d.copySelection(s, a, ao, b, bo),
    deleteParagraph: (s, p) => d.deleteParagraph(s, p),
    getCellParaPropertiesAt: (s, p, c, k, cp) => JSON.parse(d.getCellParaPropertiesAt(s, p, c, k, cp)),
    setParaShapeId: (s, p, id) => d.setParaShapeId(s, p, id),
    insertTextInCellByPath: (s, pp, path, o, t) => d.insertTextInCellByPath(s, pp, path, o, t),
    mergeParagraphInCellByPath: (s, pp, path) => d.mergeParagraphInCellByPath(s, pp, path),
    createShapeControl: (o) => JSON.parse(d.createShapeControl(JSON.stringify(o))),
    setShapeProperties: (s, p, c, o) => d.setShapeProperties(s, p, c, JSON.stringify(o)),
    getShapeProperties: (s, p, c) => JSON.parse(d.getShapeProperties(s, p, c)),
    groupShapes: (s, t) => JSON.parse(d.groupShapes(JSON.stringify({ sectionIdx: s, targets: t }))),
    applyCharFormatInCell: (s, pp, c, k, cp, a, b, j) => d.applyCharFormatInCell(s, pp, c, k, cp, a, b, j),
    applyParaFormatInCell: (s, pp, c, k, cp, j) => d.applyParaFormatInCell(s, pp, c, k, cp, j),
    findOrCreateFontId: (n) => d.findOrCreateFontId(n),
  };
}