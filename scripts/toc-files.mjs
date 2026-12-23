// toc/ に置かれた目次ファイルの検査と取り込み。外部から書き込まれるため、内容を信用せずに検査する
import { catalogRecords, isTocFile, matchTocLinks, normalizeTitle, stripTocNote, validateCatalog } from '../js/core.js';

const MIN_ITEMS = 15;
const MAX_PAGE = 1000;
const MIN_MATCH = 0.8;

function checkItems(items) {
  if (!Array.isArray(items) || items.length < MIN_ITEMS) throw new Error(`目次の項目が少なすぎます（${items?.length ?? 0}件）`);
  let last = -1;
  for (const { title, startAt } of items) {
    if (typeof title !== 'string' || !title.trim() || title.length > 200 || /\p{Cc}/u.test(title)) throw new Error('作品名が不正な項目があります');
    if (!Number.isInteger(startAt) || startAt < 0 || startAt > MAX_PAGE) throw new Error(`ページ番号が不正です: ${title}`);
    if (startAt <= last) throw new Error(`ページ番号が前の項目より後になっていません: ${title}`);
    last = startAt;
  }
}

/**
 * 1ファイルを取り込む（元のカタログは変更しない）。問題があれば例外を投げ、そのファイルは一切反映しない。
 * 未収録の号は pending に入れ、次回の更新で改めて取り込む。
 */
export function applyTocFile(catalog, json, name) {
  if (!isTocFile(json) || !Array.isArray(json.issues) || !json.issues.length) throw new Error('形式が正しくありません');
  let next = structuredClone(catalog);
  const pending = [];
  const log = [];
  for (const { url: raw, items } of json.issues) {
    const url = /^https:\/\/shonenjumpplus\.com\/magazine\/\d+/.exec(raw)?.[0];
    if (!url || !/^([#?]|$)/.test(raw.slice(url.length))) throw new Error(`号のURLが不正です: ${JSON.stringify(raw)}`);
    checkItems(items);
    const issue = next.issues.find((i) => i.magazineUrl === url);
    if (!issue || !next.entries.some((e) => e.issueId === issue.issueId)) { pending.push(url); continue; }

    // 電子版だけに載る連載（ルリドラゴンなど）を補う。索引に既にある作品に限り、
    // 「呪術廻戦」と「呪術廻戦≡」のような別作品を取り違えないよう記号まで区別する
    const oneshots = new Map();
    for (const e of next.entries) oneshots.set(e.seriesId, (oneshots.get(e.seriesId) ?? true) && ['oneshot', 'special'].includes(e.publicationType));
    const here = new Set(next.entries.filter((e) => e.issueId === issue.issueId).map((e) => e.seriesId));
    const resting = new Set((issue.hiatus ?? []).map(normalizeTitle));
    const extra = [];
    for (const { title } of items) {
      const s = next.series.find((x) => [x.title, ...x.aliases].some((t) => normalizeTitle(t) === normalizeTitle(stripTocNote(title))));
      if (!s || here.has(s.seriesId) || oneshots.get(s.seriesId) || resting.has(normalizeTitle(s.title))) continue;
      here.add(s.seriesId);
      extra.push(s);
    }

    const records = catalogRecords(next).filter((r) => r.url === url);
    const { links } = matchTocLinks({ ...json, issues: [{ url, items }] }, records);
    const main = records.filter((r) => r.type !== 'oneshot' && r.type !== 'special');
    const hit = main.filter((r) => links[r.id]).length;
    if (hit < main.length * MIN_MATCH) throw new Error(`${issue.issueLabel}: 索引の連載${main.length}作品のうち${hit}作品しか一致しません`);

    for (const s of extra) {
      const entryId = `${s.seriesId}-${issue.issueId.slice(3)}`;
      next.entries.push({ entryId, seriesId: s.seriesId, issueId: issue.issueId, chapter: '', directUrl: null, publicationType: 'regular' });
      log.push(`${issue.issueLabel}: ${s.title} を追加`);
    }
    Object.assign(links, matchTocLinks({ ...json, issues: [{ url, items }] }, catalogRecords(next).filter((r) => r.url === url)).links);

    let count = 0;
    for (const e of next.entries) {
      const link = links[e.entryId];
      if (!link || e.directUrl === link) continue;
      // 目次ファイル以外で確認済みのリンクは書き換えない。食い違いは読み取りミスの可能性が高い
      if (e.directUrl && issue.tocFile !== name) {
        throw new Error(`${issue.issueLabel}: 収録済みのページ番号と違います（${next.series.find((s) => s.seriesId === e.seriesId).title} 収録済み ${e.directUrl.split('-').pop()} / ファイル ${link.split('-').pop()}）`);
      }
      e.directUrl = link;
      count++;
    }
    if (count) {
      issue.tocFile = name;
      log.push(`${issue.issueLabel}: 直接リンクを${count}件登録`);
    }
  }
  const errors = validateCatalog(next);
  if (errors.length) throw new Error(errors.join(' / '));
  return { catalog: next, pending, log };
}
