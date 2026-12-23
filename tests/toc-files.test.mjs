import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDetails, applyIssue, applyToc } from '../js/core.js';
import { applyTocFile } from '../scripts/toc-files.mjs';

const url = (n) => `https://shonenjumpplus.com/magazine/${n}`;
const names = Array.from({ length: 16 }, (_, i) => `作品${String.fromCharCode(65 + i)}`);
let catalog = { schemaVersion: 1, updatedAt: null, sources: [], series: [], issues: [], entries: [] };
for (const n of [1, 2, 3]) {
  catalog = applyIssue(catalog, { issueLabel: `2099年${n}号`, releaseDate: `2099-01-0${n}`, magazineUrl: url(n), hiatus: n === 2 ? ['電子限定B'] : [] });
}
catalog = applyToc(catalog, { issueLabel: '2099年1号', items: [...names, '電子限定', '電子限定B'].map((title) => ({ title })) }).catalog;
catalog = applyToc(catalog, { issueLabel: '2099年2号', items: names.map((title) => ({ title })) }).catalog;

const items = (list = names, step = 20) => list.map((title, i) => ({ title, startAt: 5 + i * step }));
const file = (n, list = items()) => ({ app: 'jump-index-toc', version: 1, issues: [{ url: url(n), items: list }] });
const linkOf = (c, issueId, title) => c.entries.find((e) => e.issueId === issueId && e.seriesId === c.series.find((s) => s.title === title).seriesId)?.directUrl;

test('正しい目次を取り込み、再実行しても変わらない', () => {
  const r = applyTocFile(catalog, file(2, [...items(), { title: '次号予告', startAt: 900 }]), '2099-02.json');
  assert.equal(linkOf(r.catalog, 'wj-2099-02', '作品B'), `${url(2)}#mainPage-25`);
  assert.equal(linkOf(catalog, 'wj-2099-02', '作品B'), null);
  const again = applyTocFile(r.catalog, file(2), '2099-02.json');
  assert.deepEqual([again.log, again.catalog], [[], r.catalog]);
});

test('電子版だけの連載を補い、休載告知のある作品と未知の作品は足さない', () => {
  const r = applyTocFile(catalog, file(2, items([...names, '電子限定', '電子限定B', '電子限定≡', '知らない企画'])), 'a.json');
  assert.equal(linkOf(r.catalog, 'wj-2099-02', '電子限定'), `${url(2)}#mainPage-325`);
  assert.equal(linkOf(r.catalog, 'wj-2099-02', '電子限定B'), undefined);
  assert.equal(r.catalog.series.length, catalog.series.length);
  assert.equal(linkOf(applyTocFile(catalog, file(2, items([...names, '電子限定≡'])), 'a.json').catalog, 'wj-2099-02', '電子限定'), undefined);
  // 後から号別データの補完が走っても、足した掲載とリンクは残る
  const later = applyDetails(r.catalog, { issueLabel: '2099年2号', items: names.map((title) => ({ title, chapter: '第1話', type: 'regular' })), sourceUrl: 'x' }).catalog;
  assert.equal(linkOf(later, 'wj-2099-02', '電子限定'), `${url(2)}#mainPage-325`);
});

test('同じファイルの訂正は上書きし、別ファイルとの食い違いは拒否する', () => {
  const r = applyTocFile(catalog, file(2), 'a.json').catalog;
  assert.equal(linkOf(applyTocFile(r, file(2, items(names, 22)), 'a.json').catalog, 'wj-2099-02', '作品B'), `${url(2)}#mainPage-27`);
  assert.throws(() => applyTocFile(r, file(2, items(names, 22)), 'b.json'), /収録済み/);
});

test('掲載データがまだない号は保留にする', () => {
  for (const n of [3, 9]) {
    const r = applyTocFile(catalog, file(n), 'a.json');
    assert.deepEqual([r.pending, r.catalog], [[url(n)], catalog]);
  }
});

test('不正な目次を拒否する', () => {
  const bad = (list) => () => applyTocFile(catalog, file(2, list), 'a.json');
  assert.throws(bad(items().slice(0, 5)), /少なすぎ/);
  assert.throws(bad(items().reverse()), /前の項目/);
  assert.throws(bad(items(names.map((n) => `別${n}`))), /一致しません/);
  assert.throws(bad(items().map((x) => ({ ...x, startAt: String(x.startAt) }))), /ページ番号/);
  assert.throws(bad([...items(), { title: 'x\n::error::y', startAt: 999 }]), /作品名/);
  assert.throws(() => applyTocFile(catalog, { ...file(2), issues: [{ url: 'https://shonenjumpplus.com/magazine/2.evil/', items: items() }] }, 'a.json'), /URL/);
  assert.throws(() => applyTocFile(catalog, { app: 'other' }, 'a.json'), /形式/);
});
