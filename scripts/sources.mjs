// 公式ページの HTML から書誌情報だけを取り出す。漫画の画像・本文・ログイン情報は扱わない
import { isOfficialUrl, parseIssue } from '../js/core.js';

export const TOC_URL = 'https://www.shonenjump.com/j/weeklyshonenjump/';
export const PLUS_URL = 'https://shonenjumpplus.com/';

const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = (s) => decode(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

export function canonicalLabel(raw) {
  const p = parseIssue(raw);
  if (!p) throw new Error(`号数を解釈できません: ${raw}`);
  return `${p.year}年${p.numbers.join('・')}${p.numbers.length > 1 ? '合併' : ''}号`;
}

/** 発売日は UTC で書かれた公開日時を日本時間に直して求める */
const jstDate = (iso) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);

/** 商品説明の「※「作品名」は休載となります。」から作品名を取り出す */
export function parseHiatus(description) {
  const out = [];
  for (const m of description.matchAll(/((?:[「『][^」』]+[」』][、,・と]?\s*)+)は[^。※／]{0,12}休載/g)) {
    for (const t of m[1].matchAll(/[「『]([^」』]+)[」』]/g)) out.push(t[1].trim());
  }
  return [...new Set(out)];
}

/** 少年ジャンプ＋の号ページ。GIGA など本誌以外は issueLabel が null になる */
export function parseMagazine(html) {
  const raw = [...html.matchAll(/data-value=(?:'([^']*)'|"([^"]*)")/g)].map((m) => m[1] ?? m[2]).find((v) => v.includes('readableProduct'));
  if (!raw) throw new Error('号の情報が見つかりません（ページ構造が変わった可能性があります）');
  const p = JSON.parse(decode(raw)).readableProduct;
  if (p.typeName !== 'magazine' || !isOfficialUrl(p.permalink)) throw new Error('雑誌のページではありません');
  const description = decode(html.match(/<meta name="twitter:description" content="([^"]*)"/)?.[1] ?? '');
  return {
    issueLabel: /^週刊少年ジャンプ\s*\d{4}年/.test(p.title) ? canonicalLabel(p.title) : null,
    title: p.title,
    releaseDate: jstDate(p.publishedAt),
    magazineUrl: p.permalink,
    hiatus: parseHiatus(description),
    prev: isOfficialUrl(p.prevReadableProductUri) ? p.prevReadableProductUri : null,
  };
}

export function parseLatestMagazineUrl(html) {
  const tag = [...html.matchAll(/<a\s[^>]*>/g)].map((m) => m[0]).find((t) => t.includes('latest-magazine-link-wj'));
  const url = tag?.match(/href="([^"]+)"/)?.[1];
  if (!isOfficialUrl(url)) throw new Error('最新号のリンクが見つかりません（ページ構造が変わった可能性があります）');
  return url;
}

function publicationType(tag) {
  if (/読切|読み切り/.test(tag)) return 'oneshot';
  if (/新連載/.test(tag)) return 'new';
  if (/最終回|完結|連載終了/.test(tag)) return 'final';
  if (/特別|出張|番外/.test(tag)) return 'special';
  return 'regular';
}

/** 週刊少年ジャンプ公式「今号のジャンプ情報」 */
export function parseToc(html) {
  const meta = html.match(/class="c-magazineInfo__meta"[^>]*>([\s\S]*?)<\/p>/);
  const start = html.search(/<h1[^>]*>\s*今号の連載陣/);
  if (!meta || start < 0) throw new Error('今号の目次が見つかりません（ページ構造が変わった可能性があります）');
  const rest = html.slice(start + 1);
  const end = rest.search(/<h1[^>]*>/);
  const section = (end < 0 ? rest : rest.slice(0, end)).replace(/<!--[\s\S]*?-->/g, '');
  const items = section.split(/c-lineupCard__figure"/).slice(1).map((card) => {
    const title = text(card.match(/c-lineupCard__title"[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? '');
    const tag = text(card.match(/c-lineupCard__tag"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? '');
    if (!title) throw new Error('作品名を読み取れない項目があります');
    return { title, tag, type: publicationType(tag) };
  });
  return { issueLabel: canonicalLabel(text(meta[1])), items };
}

/**
 * ジャジャン研（https://www.jajanken.net/）の号別ページ。
 * 公式サイトが過去号の目次を公開していないため、過去分の補完にだけ使う非公式の情報源
 */
export const JAJANKEN_URL = 'https://www.jajanken.net/';

export function parseJajanken(html) {
  const h1 = text(html.match(/<h1 class="page-title">([\s\S]*?)<\/h1>/)?.[1] ?? '');
  const table = html.match(/<table class="chapters">[\s\S]*?<\/table>/)?.[0];
  if (!h1.startsWith('週刊少年ジャンプ') || !table) throw new Error('号別データが見つかりません（ページ構造が変わった可能性があります）');
  const items = [...table.matchAll(/<tr class="([^"]*)">([\s\S]*?)<\/tr>/g)].map(([, cls, row]) => {
    const cell = (name) => row.match(new RegExp(`<td class="${name}">([\\s\\S]*?)</td>`))?.[1] ?? '';
    const pills = [...cell('title').matchAll(/<span class="chapter-pill[^"]*">([\s\S]*?)<\/span>/g)].map((m) => text(m[1])).join(' ');
    const chapter = text(cell('title').replace(/<span class="chapter-pill[^"]*">[\s\S]*?<\/span>/g, '')).slice(0, 80);
    const type = /番外編/.test(chapter) ? 'special' : /yomikiri/.test(cls) ? 'oneshot' : publicationType(pills);
    return {
      title: text(cell('sakuhin')),
      chapter,
      tag: pills,
      type,
    };
  });
  // /issues/latest のページには固定URLが書かれていない
  const self = html.match(/href="\/en(\/issues\/\d{4}-\d{2}-\d{2})"/)?.[1];
  const prev = html.match(/class="prev-issue-link" href="(\/issues\/\d{4}-\d{2}-\d{2})"/)?.[1];
  return { issueLabel: canonicalLabel(h1), items, sourceUrl: new URL(self ?? '/', JAJANKEN_URL).href, prev: prev ? new URL(prev, JAJANKEN_URL).href : null };
}
