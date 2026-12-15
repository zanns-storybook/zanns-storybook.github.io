// node story_helper/tools/test.cjs  → 跑錯字搜尋測試
const path = require('path');
const S = require('../search.js');
const { pinyin } = require(process.env.PINYIN || '../vendor/pinyin-pro.js');
const guide = require('../data/guide.json');
const faq = require('../data/faq.json').map((f) => ({ doc: '常見問題', book: '常見問題', quest: f.title, text: f.text }));
const idx = S.createIndex(faq.concat(guide.sections), pinyin);
const cases = [
  ['有人知道阿修蕾在哪嗎  進去沒看到npc', '阿修蕾'],
  ['阿修雷在哪', '阿修蕾'],     // 同音錯字
  ['阿休蕾', '阿修蕾'],         // 同音錯字
  ['阿修', '阿修蕾'],           // 只打一半
  ['阿秀類', '阿修蕾'],         // 三個字全錯但同音
  ['奈米的便當', '奈咪'],        // 同音錯字
  ['愛奧斯達67樓', '愛奧斯塔 67 樓'],
  ['不倒翁能手5在哪', '能手 5'],
  ['玩具鼓去哪打', '玩具鼓'],
  ['白色發條老鼠', '白色發條鼠'],
  ['卡霍在哪', '卡霍'],
  ['咕咕鐘的蛋', '咕咕鐘'],
  ['赫麗那', '赫麗娜'],          // 同音錯字
  ['艾琳森林', '艾靈森林'],      // ㄣ/ㄥ 混淆
  ['機器章魚王', '機器章魚王'],
  // 1~6 本
  ['約翰的粉紅花藍', '約翰的粉紅花籃'],   // 籃→藍
  ['布路斯博士在哪', '布魯斯博士'],       // 魯→路
  ['僵屍磨菇王的符咒', '殭屍蘑菇王的符咒'], // 殭→僵、蘑→磨
  ['斧戟要去哪買', '斧戟'],
  ['赫麗娜料理食譜要給誰', '卡蜜拉'],
  // 網頁上的範例問題
  ['有人知道阿修蕾在哪嗎', '阿修蕾'],
  ['弓手村的赫麗娜的料理食譜，最後一個任務「保管箱的鑰匙」要怎麼接取呢？', '保管箱的鑰匙'],
  ['陷入危機的格雷', '陷入危機的葛雷'],
  ['馬加提雅城  線索這一環怎麼完成啊', '10 線索'],
];
let fail = 0;
for (const [q, expect] of cases) {
  const { cleaned, results } = S.search(idx, q, 3);
  const top = results[0];
  const ok = top && (top.sec.text + top.sec.quest).includes(expect);
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  「${q}」→ 關鍵字「${cleaned}」→ ${top ? (top.sec.quest || '').slice(0, 24) + ' / ' + top.sec.text.split('\n').find(l=>l.includes(expect.slice(0,2)))?.slice(0,30) : '(沒結果)'}`);
}
console.log(`\n${cases.length - fail}/${cases.length} 通過`);
process.exit(fail ? 1 : 0);
