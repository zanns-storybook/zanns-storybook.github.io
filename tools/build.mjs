// 把 sources.json 裡的 Google Doc 匯出成純文字，切成小段，寫到 data/guide.json。
// 用法：
//   node story_helper/tools/build.mjs                  （從網路下載公開文件）
//   node story_helper/tools/build.mjs --local a.txt=名稱  （用本機的 txt 測試）
// 文件必須設成「知道連結的任何人都能檢視」，GitHub Actions 才抓得到。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sources = JSON.parse(fs.readFileSync(path.join(root, 'data/sources.json'), 'utf8'));

const MAX_LINES = 14; // 每段最多幾行，太長就再切

function isBook(line) {
  return /^第\s*\d+\s*本\s*[｜|]/.test(line) && line.length <= 40;
}
function isQuest(line) {
  // 例如「1 奈咪的便當外送｜玩具城」、「3-15-6 那些人的身分」
  return /^\d+(-\d+)*\s+\S/.test(line) && line.length <= 40 && !/^\d+\.\s/.test(line);
}

export function splitDoc(text, src) {
  const lines = text
    .replace(/﻿/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/g, '').replace(/^\s+/, ''))
    .filter((l) => l && !/^[\s ​]*$/.test(l));
  const sections = [];
  let book = '';
  let quest = '';
  let place = '';
  let lastStep = 0;
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    sections.push({
      doc: src.name,
      url: src.url,
      book,
      quest,
      place,
      text: buf.join('\n'),
    });
    buf = [];
  };
  for (const line of lines) {
    if (isBook(line)) {
      flush();
      book = line.replace(/\s+/g, ' ');
      quest = '';
      place = '';
      lastStep = 0;
      continue;
    }
    if (isQuest(line)) {
      flush();
      // 有「｜地點」的是任務標題（01 約翰的粉紅花籃｜維多利亞港），
      // 其他編號行是任務裡的小步驟，沿用上一個任務標題當出處
      // 編號又從 1 開始（例如 6 之後出現 1）代表進入一個沒標題的新任務
      const n = parseInt(line, 10);
      if (line.includes("｜") || !quest || (n === 1 && lastStep > 1)) {
        quest = line;
        place = '';
      }
      lastStep = line.includes('｜') ? 0 : n;
      buf.push(line);
      continue;
    }
    if (/^前往\s*\S/.test(line) && line.length <= 30) {
      flush();
      place = line.replace(/^前往\s*/, '');
      buf.push(line);
      continue;
    }
    buf.push(line);
    if (buf.length >= MAX_LINES) flush();
  }
  flush();
  // 同一個標題重複（目錄頁）且沒內容的段落合併掉
  const seen = new Set();
  const withBody = new Set(sections.filter((s) => s.text !== s.quest).map((s) => s.quest));
  return sections.filter((s) => {
    if (s.quest && s.text === s.quest && withBody.has(s.quest)) return false;
    const k = s.book + '|' + s.quest + '|' + s.text;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

let anchors = {};
try {
  anchors = JSON.parse(fs.readFileSync(path.join(root, 'data/anchors.json'), 'utf8'));
} catch {}
const keyOf = (s) => s.normalize('NFKC').replace(/\s+/g, '').slice(0, 40);

// 用段落每一行投票，找出它在 Google Doc 的哪個分頁，產生直接連到該任務的網址
function linkFor(sec, docId) {
  const map = anchors[docId];
  if (!map || !sec.url) return sec.url;
  const votes = new Map();
  const lines = sec.text.split('\n');
  lines.forEach((line, i) => {
    const tabs = map[keyOf(line)];
    if (!tabs) return;
    const w = (i === 0 ? 3 : 1) / tabs.length; // 第一行最重要；到處都有的行權重低
    for (const t of tabs) votes.set(t, (votes.get(t) || 0) + w);
  });
  if (sec.quest) for (const t of map[keyOf(sec.quest)] || []) votes.set(t, (votes.get(t) || 0) + 0.5);
  let best = '', score = 0;
  for (const [t, v] of votes) if (v > score) { best = t; score = v; }
  if (!best) return sec.url;
  const [tab, hash] = best.split('#');
  return `https://docs.google.com/document/d/${docId}/edit?tab=${tab}${hash ? '#' + hash : ''}`;
}

async function fetchText(docId) {
  const url = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const res = await fetch(url, { redirect: 'follow' });
  const body = await res.text();
  if (!res.ok || /<html/i.test(body.slice(0, 500))) {
    throw new Error(`抓不到 ${docId}（HTTP ${res.status}）。文件需要設成「知道連結的任何人都能檢視」。`);
  }
  return body;
}

async function main() {
  const args = process.argv.slice(2);
  const local = args[0] === '--local' ? args.slice(1) : null;
  let all = [];
  const report = [];
  if (local) {
    for (const spec of local) {
      const [file, name] = spec.split('=');
      const src = sources.find((s) => s.name === name) || { name, url: '' };
      const secs = splitDoc(fs.readFileSync(file, 'utf8'), src);
      report.push(`${name}: ${secs.length} 段`);
      all = all.concat(secs);
    }
  } else {
    let failed = 0;
    let previous = [];
    try {
      previous = JSON.parse(fs.readFileSync(path.join(root, 'data/guide.json'), 'utf8')).sections || [];
    } catch {}
    for (const src of sources) {
      try {
        const secs = splitDoc(await fetchText(src.id), src);
        report.push(`${src.name}: ${secs.length} 段`);
        all = all.concat(secs);
      } catch (e) {
        failed++;
        // 抓不到時沿用上一次的資料，避免網頁上這份攻略整個消失
        const prev = previous.filter((s) => s.doc === src.name);
        report.push(`${src.name}: 失敗 ${e.message}（沿用舊資料 ${prev.length} 段）`);
        all = all.concat(prev);
      }
    }
    if (failed) {
      // 抓不到時只發警告，不讓整個工作失敗（不然每 6 小時寄一次失敗通知）
      console.log(`::warning::有 ${failed} 份攻略抓不到，沿用舊資料。請確認文件允許檢視者下載。`);
    }
    if (failed === sources.length) {
      console.log(report.join('\n'));
      return; // 全部失敗就不要動舊資料
    }
  }
  for (const sec of all) {
    const src = sources.find((s) => s.name === sec.doc);
    if (src) sec.link = linkFor(sec, src.id);
  }
  const out = {
    updated: new Date().toISOString(),
    sources: sources.map(({ name, url }) => ({ name, url })),
    sections: all,
  };
  fs.writeFileSync(path.join(root, 'data/guide.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(report.join('\n'));
  console.log(`共 ${all.length} 段`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
