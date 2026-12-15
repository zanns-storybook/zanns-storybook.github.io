// 產生 data/anchors.json：記下每一行文字在 Google Doc 的哪個分頁，
// 讓搜尋結果可以直接連到「該任務」的分頁。
// 分頁資訊只有 Docs API 拿得到（純文字匯出沒有），所以這支在有權限的地方手動跑：
//   node tools/anchors.mjs <docId>=<documents.get 的 JSON 檔> ...
// 同一行出現在多個分頁時，build.mjs 用整段的每一行投票選分頁。
// 新增分頁後重跑一次即可；沒對到的段落會連到文件開頭。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const keyOf = (s) => s.normalize('NFKC').replace(/\s+/g, '').slice(0, 40);

function paragraphs(content, out) {
  for (const el of content || []) {
    if (el.paragraph) {
      const txt = (el.paragraph.elements || []).map((e) => (e.textRun && e.textRun.content) || '').join('');
      out.push({ txt, heading: el.paragraph.paragraphStyle && el.paragraph.paragraphStyle.headingId });
    }
    if (el.table) for (const r of el.table.tableRows) for (const c of r.tableCells) paragraphs(c.content, out);
  }
  return out;
}

function walk(tabs, map) {
  for (const t of tabs || []) {
    const id = t.tabProperties.tabId;
    let heading = '';
    for (const p of paragraphs(t.documentTab && t.documentTab.body && t.documentTab.body.content, [])) {
      if (p.heading) heading = p.heading;
      for (const line of p.txt.split(/[\n\v\u000b]/)) {
        const k = keyOf(line);
        if (k.length < 2) continue;
        const v = heading ? `${id}#heading=${heading}` : id;
        const list = (map[k] = map[k] || []);
        if (!list.includes(v)) list.push(v);
      }
    }
    walk(t.childTabs, map);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = path.join(root, 'data/anchors.json');
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  for (const spec of process.argv.slice(2)) {
    const [docId, jsonPath] = spec.split('=');
    let d = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    d = d.content || d;
    const map = {};
    walk(d.tabs, map);
    all[docId] = map;
    console.log(`${docId}: ${Object.keys(map).length} 行`);
  }
  fs.writeFileSync(file, JSON.stringify(all) + '\n');
}
