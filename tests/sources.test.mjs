import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../scripts/sources.mjs';
import { applyDetails, applyIssue, applyToc, planRange } from '../js/core.js';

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

const jj = (label, rows) => `<a href="/en/issues/2099-01-15">English</a><a class="prev-issue-link" href="/issues/2099-01-08">1号</a>
<h1 class="page-title"><span>週刊少年ジャンプ</span><span>${label}</span></h1><table class="chapters"><tbody>${rows.map(([t, c, pill = '', cls = '']) => `<tr class="${cls}"><td class="order">1</td><td class="sakuhin"><a>${t}</a></td><td class="title">${pill && `<span class="chapter-pill">${pill}</span>`}${c}</td></tr>`).join('')}</tbody></table>`;

test('号別データから話数と種別を読む', () => {
  const d = s.parseJajanken(jj('2099年2号', [['A', '第1話 始まり', '新連載 巻頭カラー', 'new-sakuhins'], ['B', '', '読切', 'yomikiri'], ['C', '最後', '連載終了'], ['A', '番外編 X', '読切', 'yomikiri']]));
  assert.deepEqual(d.items.map((i) => [i.title, i.chapter, i.type]), [['A', '第1話 始まり', 'new'], ['B', '', 'oneshot'], ['C', '最後', 'final'], ['A', '番外編 X', 'special']]);
  assert.equal(d.prev, 'https://www.jajanken.net/issues/2099-01-08');
  assert.equal(d.sourceUrl, 'https://www.jajanken.net/issues/2099-01-15');
});

test('公式目次がある号は話数だけ補い、ない号は作品ごと補う', () => {
  const blank = { schemaVersion: 1, updatedAt: null, sources: [], series: [], issues: [], entries: [] };
  let cat = applyIssue(blank, { issueLabel: '2099年1号', releaseDate: '2099-01-01', magazineUrl: '', hiatus: [] });
  cat = applyIssue(cat, { issueLabel: '2099年2号', releaseDate: '2099-01-08', magazineUrl: '', hiatus: ['Z'] });
  cat = applyToc(cat, { issueLabel: '2099年1号', items: [{ title: 'A' }] }, { minItems: 1 }).catalog;
  const items = [{ title: 'Ａ', chapter: '第1話', type: 'new' }, { title: 'B', chapter: '', type: 'regular' }];
  const one = applyDetails(cat, { issueLabel: '2099年1号', items, sourceUrl: 'x' }).catalog;
  assert.deepEqual(one.entries.map((e) => [e.chapter, e.publicationType]), [['第1話', 'new']]);
  assert.equal(applyDetails(cat, { issueLabel: '2099年2号', items, sourceUrl: 'x' }, { minItems: 1 }).added.length, 2);
  assert.throws(() => applyDetails(cat, { issueLabel: '2099年2号', items: [{ title: 'Z', type: 'regular' }], sourceUrl: 'x' }, { minItems: 1 }), /矛盾/);
});
