// toc/*.json を検査して data/catalog.json に取り込む。不正なファイルは飛ばし、最後にまとめて知らせる
import { appendFile, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { serializeCatalog } from '../js/core.js';
import { applyTocFile } from './toc-files.mjs';

const FILE = new URL('../data/catalog.json', import.meta.url);
const DIR = new URL('../toc/', import.meta.url);
const before = await readFile(FILE, 'utf8');
let catalog = JSON.parse(before);
const log = [];
let rejected = false;

for (const name of (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort()) {
  try {
    const text = (await readFile(new URL(encodeURIComponent(name), DIR), 'utf8')).replace(/^\uFEFF/, '');
    const r = applyTocFile(catalog, JSON.parse(text), name);
    catalog = r.catalog;
    log.push(...r.log.map((l) => `${name}: ${l}`));
    if (r.pending.length) log.push(`${name}: ${r.pending.length}号は掲載データが未収録のため、次回の更新で取り込みます`);
  } catch (e) {
    rejected = true;
    log.push(`${name}: 取り込みませんでした（${e instanceof SyntaxError ? 'JSONの書式が正しくありません' : e.message}）`);
  }
}

if (serializeCatalog(catalog) !== before) {
  catalog.updatedAt = new Date().toISOString();
  const tmp = new URL('catalog.json.tmp', FILE);
  await writeFile(tmp, serializeCatalog(catalog));
  await rename(tmp, FILE);
}
const lines = (log.length ? log : ['新しく取り込む目次はありません']).map((l) => `- ${l}`);
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## 目次ファイル\n\n${lines.join('\n')}\n`);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `rejected=${rejected}\n`);
