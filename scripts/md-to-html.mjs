// 사용 설명서(Markdown)를 혼자 열리는 HTML 한 장으로 바꾼다(제목·목록·표·코드·인용·굵게·링크만). bujaRo install/md-to-html.mjs를 hwpRo 색(밝게·어둡게)으로 옮김
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 한 줄 안의 꼴: `코드` · **굵게** · [글](주소) */
function inline(s) {
  return s
    .split(/(`[^`]+`)/)
    .map((p) => {
      if (p.startsWith('`') && p.endsWith('`') && p.length > 1) return `<code>${esc(p.slice(1, -1))}</code>`;
      return esc(p)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
    })
    .join('');
}

const indentOf = (l) => l.match(/^ */)[0].length;

/** imageBase: Markdown 의 images/ 를 HTML 에서 가리킬 자리(설명서 그림은 manual-img/ 로 곁에 둔다) */
export function mdToHtml(md, title, { imageBase = 'manual-img/' } = {}) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const toc = [];
  const lists = []; // 열린 목록 [들여쓰기, 'ul' | 'ol']
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const closeLists = (to = -1) => {
    while (lists.length && lists[lists.length - 1][0] > to) out.push(`</li></${lists.pop()[1]}>`);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (t.startsWith('```')) {
      flushPara();
      const code = [];
      const ind = indentOf(line);
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) code.push(lines[i].slice(Math.min(ind, indentOf(lines[i]))));
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!t) {
      flushPara();
      continue;
    }
    // 그림 한 줄: ![설명](images/파일) → 그림 + 설명 글
    const img = /^!\[([^\]]*)\]\(images\/([^)\s]+)\)$/.exec(t);
    if (img && indentOf(line) === 0) {
      flushPara();
      closeLists();
      out.push(`<figure><img src="${imageBase}${esc(img[2])}" alt="${esc(img[1])}" loading="lazy"><figcaption>${inline(img[1])}</figcaption></figure>`);
      continue;
    }
    const h = /^(#{1,4}) (.*)$/.exec(t);
    if (h && indentOf(line) === 0) {
      flushPara();
      closeLists();
      const n = h[1].length;
      const id = `s${toc.length}`;
      if (n === 2 || n === 3) toc.push([n, id, h[2]]);
      out.push(`<h${n} id="${id}">${inline(h[2])}</h${n}>`);
      continue;
    }
    if (t.startsWith('|') && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      flushPara();
      closeLists();
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      out.push('<table><thead><tr>' + cells(line).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>');
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) out.push('<tr>' + cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>');
      i--;
      out.push('</tbody></table>');
      continue;
    }
    if (t.startsWith('>') && indentOf(line) === 0) {
      flushPara();
      closeLists();
      const q = [];
      for (; i < lines.length && lines[i].trim().startsWith('>'); i++) q.push(lines[i].trim().replace(/^>\s?/, ''));
      i--;
      out.push(`<blockquote>${q.map(inline).join('<br>')}</blockquote>`);
      continue;
    }
    const li = /^(\s*)([-*]|\d+\.) (.*)$/.exec(line);
    if (li) {
      flushPara();
      const ind = li[1].length;
      const kind = /\d/.test(li[2]) ? 'ol' : 'ul';
      const top = lists[lists.length - 1];
      if (!top || ind > top[0]) {
        out.push(`<${kind}><li>`);
        lists.push([ind, kind]);
      } else {
        closeLists(ind);
        out.push('</li><li>');
      }
      out.push(inline(li[3]));
      continue;
    }
    if (lists.length && indentOf(line) > 0) {
      out.push(' ' + inline(t));
      continue;
    }
    closeLists();
    para.push(t);
  }
  flushPara();
  closeLists();
  const nav = toc.map(([n, id, text]) => `<a class="l${n}" href="#${id}">${inline(text)}</a>`).join('');
  // 색은 hwpRo 화면 색 고르기(hwpro.theme)를 따른다. 파일로 열면(설치 폴더 docs) Windows 설정을 따른다
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="icon" type="image/svg+xml" href="/favicon.svg">
<script>try{var t=localStorage.getItem('hwpro.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
<style>
:root{--bg:#f5f7fb;--panel:#fff;--text:#1f2937;--muted:#64748b;--line:#e2e6ee;--accent:#2563eb;--head:#1e3a8a;--soft:#eef3ff;--th:#f1f4f9;--code:#f1f3f8;color-scheme:light}
:root[data-theme="dark"]{--bg:#0b1220;--panel:#121a2e;--text:#e5e9f2;--muted:#94a3b8;--line:#25304a;--accent:#7aa2ff;--head:#a9c1ff;--soft:#1b2744;--th:#18223a;--code:#1b2440;color-scheme:dark}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0b1220;--panel:#121a2e;--text:#e5e9f2;--muted:#94a3b8;--line:#25304a;--accent:#7aa2ff;--head:#a9c1ff;--soft:#1b2744;--th:#18223a;--code:#1b2440;color-scheme:dark}}
@font-face{font-family:Pretendard;src:url(/studio/fonts/Pretendard-Regular.woff2) format('woff2');font-weight:400}
@font-face{font-family:Pretendard;src:url(/studio/fonts/Pretendard-SemiBold.woff2) format('woff2');font-weight:600 700}
body{margin:0;font:15px/1.75 Pretendard,'Malgun Gothic','맑은 고딕',sans-serif;color:var(--text);background:var(--bg);word-break:keep-all;overflow-wrap:anywhere}
.wrap{display:flex;max-width:1180px;margin:0 auto}
nav{position:sticky;top:0;align-self:flex-start;width:250px;flex:none;box-sizing:border-box;max-height:100vh;overflow:auto;padding:22px 12px;font-size:13px;border-right:1px solid var(--line);background:var(--panel)}
nav a{display:block;color:var(--text);text-decoration:none;padding:3px 8px;border-radius:6px}nav a:hover{background:var(--soft)}nav a.l3{padding-left:20px;color:var(--muted)}
main{flex:1;min-width:0;padding:28px 40px 90px;background:var(--panel)}
h1{font-size:26px;color:var(--head);margin-top:0}h2{font-size:20px;color:var(--head);border-bottom:2px solid var(--line);padding-bottom:4px;margin-top:40px}h3{font-size:16px;margin-top:26px}
a{color:var(--accent)}
table{border-collapse:collapse;margin:10px 0;width:100%;font-size:14px}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--th);color:var(--head);font-weight:600}
code{background:var(--code);padding:1px 5px;border-radius:4px;font-family:Consolas,monospace;font-size:13px}pre{background:var(--code);padding:10px 12px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}
figure{margin:14px 0 20px}figure img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,.08)}figcaption{margin-top:6px;font-size:13px;color:var(--muted)}
blockquote{margin:12px 0;padding:8px 14px;border-left:4px solid var(--accent);background:var(--soft);border-radius:0 8px 8px 0}
@media(max-width:800px){nav{display:none}main{padding:18px 16px}}
@media print{nav{display:none}main{padding:0}}
</style></head><body><div class="wrap"><nav aria-label="차례">${nav}</nav><main>${out.join('\n')}</main></div></body></html>`;
}
