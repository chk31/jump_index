import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogRecords, emptyUser, groupSeries, mergedRecords } from '../js/core.js';
import { seriesMeta } from '../js/series-meta.js';

test('収録済みの全作品に絵文字があり、新連載にも決まった絵文字が付く', () => {
  const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
  for (const s of groupSeries(mergedRecords(catalogRecords(catalog), emptyUser()))) assert.ok(seriesMeta(s).emoji, s.title);
  const fresh = { id: 'x-new', title: '未知の新連載', aliases: [], oneshot: false };
  assert.equal(seriesMeta(fresh).emoji, seriesMeta(fresh).emoji);
  assert.notEqual(seriesMeta(fresh).emoji, '📄');
});
