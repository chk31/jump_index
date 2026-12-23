import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../scripts/sources.mjs';
import { applyIssue, applyToc, planRange } from '../js/core.js';

const magazine = (over = {}, desc = '') => {
  const j = JSON.stringify({ readableProduct: { typeName: 'magazine', title: '週刊少年ジャンプ 2099年36･37合併号', publishedAt: '2099-08-09T15:00:00Z', permalink: 'https://shonenjumpplus.com/magazine/2', prevReadableProductUri: 'https://shonenjumpplus.com/magazine/1', ...over } });
  return `<meta name="twitter:description" content="${desc}"><script id='episode-json' data-value='${j.replaceAll('"', '&quot;')}'></script>`;
};

test('号ページから号数・日本時間の発売日・休載を読む', () => {
  const m = s.parseMagazine(magazine({}, '※「作品A」「作品B」は休載となります。【記事ページ】／『作品C』'));
  assert.equal(m.issueLabel, '2099年36・37合併号');
  assert.equal(m.releaseDate, '2099-08-10');
  assert.deepEqual(m.hiatus, ['作品A', '作品B']);
  assert.equal(s.parseMagazine(magazine({ title: 'ジャンプGIGA 2099 SUMMER' })).issueLabel, null);
  assert.throws(() => s.parseMagazine('<html></html>'), /構造/);
});

test('今号の目次だけを読み、読切を区別する', () => {
  const card = (t, tag = '') => `<li><figure class="c-lineupCard__figure"></figure>${tag && `<span class="c-lineupCard__tag">${tag}</span>`}<h3 class="c-lineupCard__title">${t}</h3></li>`;
  const html = `<p class="c-magazineInfo__meta">12/21(月)発売 2099年 3・4合併特大号<br>特別定価</p><h1 class="c">今号の連載陣</h1>${card('A &amp; B', 'センターカラー')}${card('C')}${card('D', '特別読切')}<h1>次号のジャンプ情報</h1>${card('E')}`;
  const toc = s.parseToc(html);
  assert.equal(toc.issueLabel, '2099年3・4合併号');
  assert.deepEqual(toc.items.map((i) => [i.title, i.type]), [['A & B', 'regular'], ['C', 'regular'], ['D', 'oneshot']]);
  assert.throws(() => s.parseToc('<html></html>'), /構造/);
});

test('期間追加は休載号と登録済みの号を除く', () => {
  let cat = { schemaVersion: 1, updatedAt: null, sources: [], series: [], issues: [], entries: [] };
  for (let n = 1; n <= 4; n++) {
    cat = applyIssue(cat, { issueLabel: `2099年${n}号`, releaseDate: `2099-01-0${n}`, magazineUrl: `https://shonenjumpplus.com/magazine/${n}`, hiatus: n === 2 ? ['作品Ａ'] : [] });
  }
  const p = planRange(cat.issues, '作品A', '2099年1号', '2099年4号', new Set(['2099-3']));
  assert.deepEqual(p.add.map((r) => r.issue), ['2099年1号', '2099年4号']);
  assert.deepEqual([p.hiatus, p.registered], [['2099年2号'], 1]);
  assert.ok(planRange(cat.issues, 'A', '2099年4号', '2099年1号', new Set()).error);
  assert.ok(planRange(cat.issues, 'A', '2000年1号', '2099年1号', new Set()).error);
  // 目次を後から統合しても号の書誌は保たれる
  const got = applyToc(cat, { issueLabel: '2099年2号', items: [{ title: 'B' }] }, { minItems: 1 }).catalog.issues[1];
  assert.deepEqual([got.magazineUrl, got.hiatus, got.tocComplete], ['https://shonenjumpplus.com/magazine/2', ['作品Ａ'], true]);
});
