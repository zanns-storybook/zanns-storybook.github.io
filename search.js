// 故事書攻略搜尋引擎：全部在瀏覽器裡跑，不用伺服器、不用 API。
// 模糊比對三種方式一起算分：
//   1. 字的兩字組（阿修、修蕾）
//   2. 拼音的兩字組（xiu_lei）→ 打成同音錯字「阿修雷」也找得到
//   3. 單字（權重低，給打錯一個字時當備援）
// 分數用 BM25，常見字詞（任務、在哪）權重自動變低，罕見的名字權重高。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StorySearch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CJK = /[㐀-鿿豈-﫿]/;
  const WEIGHT = { b: 1.0, q: 0.9, c: 0.25, p: 0.1, w: 0.7 };

  // 問句裡常見、對搜尋沒幫助的詞，先拿掉
  const FILLERS = [
    '怎麼完成', '要怎麼解', '怎麼解', '這一環', '這一關', '這關',
    '有沒有人知道', '有人知道', '有誰知道', '請問一下', '請問', '請教', '想問', '問一下',
    '在哪裡', '在哪邊', '在哪', '哪裡', '哪邊', '怎麼辦', '怎麼', '如何', '要怎樣', '怎樣',
    '是什麼', '什麼', '為什麼', '進去', '沒看到', '看不到', '找不到', '沒有', '可以',
    '一下', '謝謝', '感謝', '大家', '有人', '嗎', '呢', '啊', '吧', '喔', '哦', '耶', '欸',
  ];

  function normalize(s) {
    return (s || '').normalize('NFKC').toLowerCase();
  }

  function cleanQuery(q) {
    let s = normalize(q);
    for (const f of FILLERS) s = s.split(f).join(' ');
    return s.replace(/[?？!！,，。.、~～]/g, ' ').trim();
  }

  function makePinyin(pinyinFn) {
    const cache = new Map();
    return function py(ch) {
      let v = cache.get(ch);
      if (v === undefined) {
        v = pinyinFn ? pinyinFn(ch, { toneType: 'none' }) || ch : ch;
        // 前後鼻音、捲舌常被打錯（ㄣ/ㄥ、ㄓ/ㄗ），統一一下
        v = v.replace(/ü/g, 'v').replace(/ng$/, 'n').replace(/^([zcs])h/, '$1');
        cache.set(ch, v);
      }
      return v;
    };
  }

  // 把一段文字切成 token，回傳 [token, 位置]
  function tokenize(text, py) {
    const s = normalize(text);
    const out = [];
    const chars = Array.from(s);
    let word = '';
    let wordStart = 0;
    let lastCjk = -1; // 上一個中文字的位置（中間只隔空白）
    let lastWord = null; // 上一個英數字詞 [字, 開始, 結束]（中間只隔空白）
    const flushWord = (i) => {
      if (word) {
        out.push(['w:' + word, wordStart, i - 1]);
        // 「能手 5」「5 樓」：數字跟旁邊的中文字黏成一組
        if (lastCjk >= 0) out.push(['b:' + chars[lastCjk] + word, lastCjk, i - 1]);
        lastWord = [word, wordStart];
        lastCjk = -1;
      }
      word = '';
    };
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (CJK.test(c)) {
        flushWord(i);
        const p = py(c);
        if (lastWord) out.push(['b:' + lastWord[0] + c, lastWord[1], i]);
        lastWord = null;
        lastCjk = i;
        out.push(['c:' + c, i, i]);
        out.push(['p:' + p, i, i]);
        const n = chars[i + 1];
        if (n && CJK.test(n)) {
          out.push(['b:' + c + n, i, i + 1]);
          out.push(['q:' + p + '_' + py(n), i, i + 1]);
        }
      } else if (/[a-z0-9]/.test(c)) {
        if (!word) wordStart = i;
        word += c;
        if (word.length === 1 && lastWord) lastWord = null;
      } else {
        flushWord(i);
        if (!/\s/.test(c)) { lastCjk = -1; lastWord = null; }
      }
    }
    flushWord(chars.length);
    return out;
  }

  function createIndex(sections, pinyinFn) {
    const py = makePinyin(pinyinFn);
    const docs = sections.map((sec) => {
      const head = [sec.book, sec.quest, sec.place].filter(Boolean).join(' ');
      const tf = new Map();
      // 標題的字重複計兩次，讓任務名稱命中時排前面
      const toks = tokenize(sec.text, py).concat(tokenize(head, py), tokenize(head, py));
      for (const [t] of toks) tf.set(t, (tf.get(t) || 0) + 1);
      return { sec, tf, len: toks.length };
    });
    const df = new Map();
    for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
    return { docs, df, avg, py, N: docs.length };
  }

  function search(index, query, limit) {
    limit = limit || 8;
    const cleaned = cleanQuery(query);
    const qtoks = tokenize(cleaned, index.py);
    const qset = new Map();
    for (const [t] of qtoks) qset.set(t, (qset.get(t) || 0) + 1);
    if (!qset.size) return { cleaned, results: [] };
    const hasBigram = [...qset.keys()].some((t) => t[0] === 'b' || t[0] === 'w');
    const segs = cleaned.split(/\s+/).filter((g) => Array.from(g).length >= 2);
    const segLen = segs.reduce((a, g) => a + g.length, 0) || 1;
    const k1 = 1.2, b = 0.5;
    const scored = [];
    for (const d of index.docs) {
      let score = 0;
      let strong = 0;
      for (const [t] of qset) {
        const f = d.tf.get(t);
        if (!f) continue;
        const n = index.df.get(t) || 0;
        const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
        const w = WEIGHT[t[0]];
        score += w * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / index.avg));
        if (t[0] === 'b' || t[0] === 'q' || t[0] === 'w') strong++;
      }
      // 有兩字詞可比時，至少要命中一個兩字組（字或拼音），避免只靠單字湊分
      if (score > 0 && (strong > 0 || !hasBigram)) {
        // 整串關鍵字原封不動出現在內文（忽略空白）時加分，例如「不倒翁能手5」
        if (segs.length) {
          const compact = d.compact || (d.compact = normalize(d.sec.text).replace(/\s+/g, ''));
          let hit = 0;
          for (const g of segs) if (compact.includes(g)) hit += g.length;
          score *= 1 + 0.5 * hit / segLen;
        }
        scored.push({ score, sec: d.sec });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const results = scored.slice(0, limit).map((r) => ({
      score: r.score,
      sec: r.sec,
      marks: highlight(r.sec.text, qset, index.py),
    }));
    return { cleaned, results };
  }

  // 回傳要標亮的字元位置
  function highlight(text, qset, py) {
    const marks = new Set();
    for (const [t, a, z] of tokenize(text, py)) {
      const k = t[0];
      if ((k === 'b' || k === 'q' || k === 'w') && qset.has(t)) for (let i = a; i <= z; i++) marks.add(i);
    }
    return marks;
  }

  return { createIndex, search, cleanQuery, tokenize, makePinyin };
});
