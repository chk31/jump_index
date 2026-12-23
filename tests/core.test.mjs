import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';

const URL1 = 'https://shonenjumpplus.com/magazine/1';
const base = () => ({ schemaVersion: 1, updatedAt: null, sources: [], series: [], issues: [], entries: [] });
const toc = (issueLabel, titles, extra = {}) => ({ issueLabel, releaseDate: '2026-11-09', magazineUrl: URL1, items: titles.map((title) => ({ title })), ...extra });
const build = (...tocs) => tocs.reduce((cat, t) => c.applyToc(cat, t, { minItems: 1 }).catalog, base());

test('公式ホストの HTTPS だけを許可する', () => {
  assert.ok(c.isOfficialUrl(URL1));
  for (const u of ['http://shonenjumpplus.com/', 'https://shonenjumpplus.com.evil.test/', 'https://a.shonenjumpplus.com/', 'javascript:alert(1)', '']) assert.equal(c.isOfficialUrl(u), false, u);
});

test('合併号を解釈し、年末発売の翌年号も正しく並べる', () => {
  assert.deepEqual(c.parseIssue('2026年4・5合併号'), { year: 2026, numbers: [4, 5] });
  assert.deepEqual(c.parseIssue('2022年36-37号'), { year: 2022, numbers: [36, 37] });
  const r = [['a', '2027年1号', '2026-12-07'], ['b', '2026年52号', '2026-11-30'], ['c', '2026年4・5合併号', '2025-12-22']]
    .map(([id, issue, date]) => ({ id, issue, date }));
  assert.deepEqual(r.sort(c.compareRecords).map((x) => x.id), ['c', 'b', 'a']);
});

test('同じ目次の再適用で重複せず、表記揺れでもIDを維持する', () => {
  const cat = build(toc('2026年50号', ['ＯＮＥ ＰＩＥＣＥ', 'カグラバチ']));
  const again = c.applyToc(cat, toc('2026年50号', ['ONE PIECE', 'カグラバチ']), { minItems: 1 });
  assert.equal(again.added.length, 0);
  assert.equal(again.catalog.series.length, 2);
});

test('別名を登録すれば改題しても同じ作品になる', () => {
  const cat = build(toc('2026年50号', ['旧題']));
  cat.series[0].title = '新題';
  cat.series[0].aliases = ['旧題'];
  assert.equal(c.applyToc(cat, toc('2026年51号', ['新題']), { minItems: 1 }).catalog.series.length, 1);
});

test('同じ号の複数話は別IDになる', () => {
  assert.equal(new Set(build(toc('2026年50号', ['A', 'A'])).entries.map((e) => e.entryId)).size, 2);
});

test('不完全な目次は反映せず元データも変えない', () => {
  const cat = base();
  assert.throws(() => c.applyToc(cat, toc('2026年50号', ['A'])), /不完全/);
  assert.deepEqual(cat, base());
});

test('更新しても既読は残り、新規掲載は未読になる', () => {
  const one = build(toc('2026年50号', ['A']));
  const user = c.emptyUser();
  user.read[one.entries[0].entryId] = true;
  const two = c.applyToc(one, toc('2026年51号', ['A']), { minItems: 1 }).catalog;
  const [s] = c.groupSeries(c.mergedRecords(c.catalogRecords(two), user));
  assert.deepEqual(s.items.map((r) => r.read), [true, false]);
  assert.equal(c.resumeTarget(s.items).issue, '2026年51号');
  s.items[1].read = true;
  assert.equal(c.resumeTarget(s.items).issue, '2026年51号');
});

test('初期版の配列を読み込み、公式掲載と一致するものは既読を移す', () => {
  const recs = c.catalogRecords(build(toc('2026年50号', ['A'])));
  const u = c.importBackup([
    { title: 'A', issue: '2026年50号', url: URL1, read: true },
    { title: 'B', issue: '2020年1号', url: URL1, read: true },
  ], recs);
  assert.equal(u.custom.length, 1);
  assert.ok(u.read[recs[0].id]);
  assert.ok(u.read[u.custom[0].id]);
});

test('書き出しと読み込みで状態が復元される', () => {
  const recs = c.catalogRecords(build(toc('2026年50号', ['A', 'B'], { magazineUrl: '' })));
  const u = c.emptyUser();
  u.mode = 'app';
  u.read[recs[0].id] = true;
  u.hidden[recs[1].id] = true;
  u.direct[recs[0].id] = `${URL1}#mainPage-3`;
  const got = c.importBackup(JSON.parse(JSON.stringify(c.exportBackup(u, c.mergedRecords(recs, u)))), recs);
  const view = (user) => c.mergedRecords(recs, user).map(({ id, ...r }) => r);
  assert.deepEqual(view(got), view(u));
  assert.equal(got.mode, 'app');
});

test('不正な読み込みを拒否する', () => {
  assert.throws(() => c.importBackup({}, []), /形式/);
  assert.throws(() => c.importBackup(Array(10001).fill({}), []), /上限/);
  assert.throws(() => c.importBackup([{ title: 'A', issue: '1', url: 'https://example.com/' }], []), /1件目/);
});

test('モードごとに確認済みURLだけを使う', () => {
  const r = { url: URL1, direct: `${URL1}#p` };
  assert.equal(c.readingUrl(r, 'browser'), r.direct);
  assert.equal(c.readingUrl(r, 'app'), URL1);
  assert.equal(c.readingUrl({ url: '', direct: '' }, 'browser'), '');
});

test('作品名と号数で検索できる', () => {
  const l = c.groupSeries(c.mergedRecords(c.catalogRecords(build(toc('2026年50号', ['ONE PIECE']), toc('2026年51号', ['カグラバチ']))), c.emptyUser()));
  assert.deepEqual(c.filterSeries(l, ' one ').map((s) => s.title), ['ONE PIECE']);
  assert.deepEqual(c.filterSeries(l, '51号').map((s) => s.title), ['カグラバチ']);
  assert.equal(c.filterSeries(l, 'zzz').length, 0);
});

test('お気に入りを保存・復元できる', () => {
  const recs = c.catalogRecords(build(toc('2026年50号', ['A'])));
  const u = c.emptyUser();
  u.favorites[recs[0].seriesId] = true;
  assert.deepEqual(c.importBackup(JSON.parse(JSON.stringify(c.exportBackup(u, c.mergedRecords(recs, u)))), recs).favorites, u.favorites);
});

test('最終回で完結とみなし、連載再開や番外編を区別する', () => {
  const group = (types) => c.groupSeries(types.map((type, i) => ({ id: `${i}`, seriesId: 's', title: 'A', aliases: [], chapter: '', issue: `2026年${i + 1}号`, date: '', type })))[0].completed;
  assert.equal(group(['new', 'regular', 'final']), true);
  assert.equal(group(['regular', 'final', 'special']), true);
  assert.equal(group(['final', 'regular']), false);
});

test('かなの違いを無視して検索し、CSV を安全に書き出す', () => {
  const [s] = c.groupSeries([{ id: '1', seriesId: 's', title: 'カグラバチ', aliases: [], chapter: '=1+1', issue: '2026年1号', date: '', url: URL1, direct: `${URL1}#mainPage-67`, type: 'regular' }]);
  assert.equal(c.filterSeries([s], 'かぐら').length, 1);
  assert.equal(c.startPage(s.items[0]), 67);
  assert.match(c.seriesCsv(s.items), /"'=1\+1","67"/);
});
