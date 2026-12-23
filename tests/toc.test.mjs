import test from 'node:test';
import assert from 'node:assert/strict';
import { isOfficialUrl, matchTocLinks } from '../js/core.js';

const url = 'https://shonenjumpplus.com/magazine/1';
const file = (items) => ({ app: 'jump-index-toc', version: 1, issues: [{ url, items: items.map(([title, startAt]) => ({ title, startAt })) }] });
const rec = (id, title, type = 'regular') => ({ id, title, aliases: [], url, type });

test('目次の作品名と一致した掲載にだけ直接リンクを付ける', () => {
  const { links, unmatched } = matchTocLinks(
    file([['作品Ａ(モノクロ冒頭ページ)', 27], ['作品Ａ(巻頭カラー)', 5], ['作品B！', 49], ['作品B特別スピンオフ', 60]]),
    [rec('x', '作品A', 'special'), rec('a', '作品A'), rec('b', '作品B!'), rec('c', '作品C')],
  );
  assert.deepEqual(links, { a: `${url}#mainPage-5`, b: `${url}#mainPage-49` });
  assert.ok(isOfficialUrl(links.a));
  assert.deepEqual(unmatched.map((r) => r.id).sort(), ['c', 'x']);
});

test('不正な目次ファイルを拒否する', () => {
  assert.throws(() => matchTocLinks({ app: 'jump-index', items: [] }, []), /形式/);
  assert.throws(() => matchTocLinks({ app: 'jump-index-toc', issues: [{ url: 'https://example.com/', items: [] }] }, []), /不正/);
  assert.throws(() => matchTocLinks(file([['A', '5"']]), [rec('a', 'A')]), /不正/);
});
