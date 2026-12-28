import { normalizeTitle } from './format';

// 常见繁体字 → 简体字（覆盖影视片名里高频出现的字，避免用户输入繁体搜不到）
const T2S = {
  劇: '剧', 國: '国', 電: '电', 視: '视', 動: '动', 畫: '画', 愛: '爱', 龍: '龙', 門: '门', 風: '风',
  雲: '云', 時: '时', 間: '间', 東: '东', 車: '车', 馬: '马', 鳥: '鸟', 魚: '鱼', 貓: '猫', 戰: '战',
  記: '记', 說: '说', 話: '话', 樂: '乐', 麗: '丽', 雙: '双', 夢: '梦', 飛: '飞', 機: '机', 槍: '枪',
  頭: '头', 體: '体', 無: '无', 聲: '声', 線: '线', 總: '总', 統: '统', 結: '结', 局: '局', 絕: '绝',
  續: '续', 傳: '传', 奇: '奇', 俠: '侠', 劍: '剑', 仙: '仙', 靈: '灵', 異: '异', 聞: '闻', 錄: '录',
  與: '与', 為: '为', 這: '这', 個: '个', 們: '们', 嗎: '吗', 麼: '么', 樣: '样', 開: '开', 關: '关',
  長: '长', 門: '门', 問: '问', 題: '题', 經: '经', 歷: '历', 歲: '岁', 萬: '万', 億: '亿', 號: '号',
  紅: '红', 綠: '绿', 藍: '蓝', 黃: '黄', 銀: '银', 鐵: '铁', 網: '网', 羅: '罗', 蘭: '兰', 達: '达',
  貝: '贝', 賽: '赛', 車: '车', 艦: '舰', 隊: '队', 軍: '军', 師: '师', 醫: '医', 藥: '药', 學: '学',
  間: '间', 陰: '阴', 陽: '阳', 島: '岛', 灣: '湾', 漢: '汉', 語: '语', 譯: '译', 戲: '戏',
};

export function toSimplified(input) {
  const s = String(input || '');
  let out = '';
  for (const ch of s) out += T2S[ch] || ch;
  return out;
}

/** 对外部采集源搜索前的输入预处理：全角转半角、去书名号、繁体转简体、压缩空白 */
export function preprocessQuery(raw) {
  let s = String(raw || '');
  try {
    s = s.normalize('NFKC');
  } catch {
    /* ignore */
  }
  s = s.trim();
  s = s.trim();
  // 去掉书名号、引号、括号等装饰符号（不论出现在首尾还是中间，例如「《三体》高清」）
  s = s.replace(/[《》〈〉「」『』“”"‘’【】\[\]（）()]/g, '');
  s = s.replace(/^[\s·\-—_]+|[\s·\-—_]+$/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = toSimplified(s);
  return s;
}

/**
 * 生成用于外部源搜索的候选词链：
 * 原词 → 去空格 → 去掉「高清/完整版/在线观看」等后缀。
 * 第一个词没有结果时会依次用后面的词再试，提高命中率。
 */
export function expandQueries(raw) {
  const clean = preprocessQuery(raw);
  if (!clean) return [];
  const out = [clean];
  const push = (v) => {
    const t = String(v || '').trim();
    if (t && !out.includes(t)) out.push(t);
  };
  push(clean.replace(/\s+/g, ''));
  const stripped = clean
    .replace(/(高清|超清|蓝光|完整版|未删减版?|在线观看|免费观看|在线播放|国语版?|粤语版?|中文字幕|中字|全集|电影|电视剧)$/g, '')
    .trim();
  if (stripped.length >= 2) push(stripped);
  if (clean.includes(' ')) {
    const first = clean.split(' ')[0];
    if (first.length >= 2) push(first);
  }
  return out;
}

/**
 * 根据输入给出片名建议词条（来自片库、首页片单、最近搜索、热词）。
 * 返回去重后的建议列表，按匹配度排序。
 */
export function buildTitleSuggestions(input, pool, limit = 8) {
  const q = preprocessQuery(input);
  const key = normalizeTitle(q);
  if (!key) return [];
  const scored = [];
  for (const it of pool || []) {
    if (!it || !it.name) continue;
    const n = normalizeTitle(it.name);
    if (!n) continue;
    let rank = 0;
    if (n === key) rank = 100;
    else if (n.startsWith(key)) rank = 86 - Math.min(24, n.length - key.length) * 2;
    else if (n.includes(key)) rank = 64 - Math.min(24, n.indexOf(key) * 2);
    else if (key.length >= 3 && n.length >= 2 && key.includes(n)) rank = 40;
    if (rank <= 0) continue;
    scored.push({
      key: `${it.siteKey || ''}::${it.vodId || it.id || n}`,
      name: it.name,
      pic: it.pic || '',
      year: it.year || '',
      yearNum: parseInt(String(it.year || '0'), 10) || 0,
      typeName: it.typeName || '',
      siteKey: it.siteKey || '',
      vodId: it.vodId || '',
      siteName: it.siteName || '',
      source: it.source || '',
      rank,
    });
  }
  scored.sort((a, b) => b.rank - a.rank || b.yearNum - a.yearNum);
  const out = [];
  const seen = new Set();
  for (const s of scored) {
    const k = normalizeTitle(s.name);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}