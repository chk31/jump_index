// 掲載データの更新。検証がすべて通ったときだけ data/catalog.json を置き換える
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { applyDetails, applyIssue, applyToc, issueKey, normalizeTitle, parseIssue, serializeCatalog } from '../js/core.js';
import { JAJANKEN_URL, PLUS_URL, TOC_URL, parseJajanken, parseLatestMagazineUrl, parseMagazine, parseToc } from './sources.mjs';

const FILE = new URL('../data/catalog.json', import.meta.url);
const FIRST = { year: 2022, number: 31 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'jump-index-updater/1.0' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (n === 3) throw new Error(`${url} を取得できません: ${e.message}`);
      await sleep(n * 5000);
    }
  }
}

const before = JSON.parse(await readFile(FILE, 'utf8'));
let catalog = before;
const log = [];

// 1. 最新号から前号リンクをたどり、未収録の号の公式URL・発売日・休載告知を集める
const known = new Set(before.issues.filter((i) => i.magazineUrl).map((i) => issueKey(i.issueLabel)));
let url = parseLatestMagazineUrl(await get(PLUS_URL));
let latest = null;
while (url) {
  const m = parseMagazine(await get(url));
  if (m.issueLabel) {
    const p = parseIssue(m.issueLabel);
    if (p.year < FIRST.year || (p.year === FIRST.year && p.numbers[0] < FIRST.number)) break;
    latest ??= m;
    if (known.has(issueKey(m.issueLabel))) break;
    catalog = applyIssue(catalog, m);
    log.push(`号を追加: ${m.issueLabel}（${m.releaseDate}）`);
  }
  url = m.prev;
  await sleep(1000);
}

// 2. 公式サイトの今号の目次から掲載作品を登録する
const toc = parseToc(await get(TOC_URL));
const issue = catalog.issues.find((i) => issueKey(i.issueLabel) === issueKey(toc.issueLabel));
if (!issue) throw new Error(`目次の号（${toc.issueLabel}）に対応する電子版が見つかりません`);
const resting = new Set((issue.hiatus ?? []).map(normalizeTitle));
const items = toc.items.filter((i) => !resting.has(normalizeTitle(i.title)) && !/休載/.test(i.tag));
const result = applyToc(catalog, { ...toc, issueLabel: issue.issueLabel, sourceUrl: TOC_URL, items });
catalog = result.catalog;
for (const id of result.added) {
  const e = catalog.entries.find((x) => x.entryId === id);
  log.push(`掲載を追加: ${issue.issueLabel} ${catalog.series.find((s) => s.seriesId === e.seriesId).title}（${e.publicationType}）`);
}
if (latest && issueKey(latest.issueLabel) !== issueKey(toc.issueLabel)) {
  log.push(`注意: 電子版の最新号は${latest.issueLabel}、公式目次は${toc.issueLabel}です。次回の実行で補完します`);
}

// 3. 話数と、公式目次を取りこぼした号を非公式の号別データで補う。失敗しても公式分の更新は止めない
try {
  const order = (label) => { const p = parseIssue(label); return p.year * 100 + p.numbers[0]; };
  let pending = catalog.issues.filter((i) => !i.detailUrl).map((i) => order(i.issueLabel));
  let page = new URL('issues/latest', JAJANKEN_URL).href;
  while (page && pending.length) {
    const detail = parseJajanken(await get(page));
    const key = order(detail.issueLabel);
    if (key < Math.min(...pending)) break; // 未補完の号が相手側にない
    if (pending.includes(key)) {
      const r = applyDetails(catalog, detail);
      catalog = r.catalog;
      log.push(`号別データで補完: ${detail.issueLabel}（掲載の追加 ${r.added.length}件）`);
      pending = pending.filter((k) => k !== key);
    }
    page = detail.prev;
    await sleep(1000);
  }
} catch (e) {
  log.push(`注意: 号別データでの補完を中断しました（${e.message}）`);
}

if (JSON.stringify(catalog) === JSON.stringify(before)) log.push('変更なし');
else {
  catalog.updatedAt = new Date().toISOString();
  catalog.sources = [TOC_URL, PLUS_URL, JAJANKEN_URL];
  const tmp = new URL('catalog.json.tmp', FILE);
  await writeFile(tmp, serializeCatalog(catalog));
  await rename(tmp, FILE);
}
console.log(log.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## 更新結果\n\n${log.map((l) => `- ${l}`).join('\n')}\n`);
