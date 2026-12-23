// 収集した jump-index-toc.json の直接リンクを data/catalog.json に収録し、全端末で使えるようにする
// 使い方: node scripts/import-toc.mjs jump-index-toc.json
import { readFile, rename, writeFile } from 'node:fs/promises';
import { catalogRecords, matchTocLinks, serializeCatalog, validateCatalog } from '../js/core.js';

const FILE = new URL('../data/catalog.json', import.meta.url);
const catalog = JSON.parse(await readFile(FILE, 'utf8'));
const { links, unmatched, issueCount } = matchTocLinks(JSON.parse(await readFile(process.argv[2], 'utf8')), catalogRecords(catalog));
for (const e of catalog.entries) if (links[e.entryId]) e.directUrl = links[e.entryId];
const errors = validateCatalog(catalog);
if (errors.length) throw new Error(errors.join('\n'));
const tmp = new URL('catalog.json.tmp', FILE);
await writeFile(tmp, serializeCatalog(catalog));
await rename(tmp, FILE);
console.log(`${issueCount}号 / 直接リンク ${Object.keys(links).length}件`);
for (const r of unmatched) console.log(`不一致: ${r.issue} ${r.title} ${r.chapter}`);
