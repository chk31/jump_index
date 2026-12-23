import {
  catalogRecords, compareRecords, emptyUser, exportBackup, filterSeries, groupSeries, importBackup, isTocFile, matchTocLinks,
  mergedRecords, normalizeSearch, readingUrl, reconcile, resumeTarget, sanitizeUser, seriesCsv, startPage, validateCatalog,
} from './core.js';
import { seriesMeta } from './series-meta.js';
import { collectToc } from './collector.js';

const LEGACY_KEY = 'jump-index-data-v1';
const USER_KEY = 'jump-index-user-v2';
const REMOVED_KEY = 'jump-index-removed-custom';
const TYPE_LABEL = { new: '新連載', final: '最終回', oneshot: '読切', special: '特別掲載' };
const $ = (id) => document.getElementById(id);

let official = [];
let issues = [];
let catalogReady = false;
let user = emptyUser();
let selected = null; // 開いている作品。null なら索引
let indexScroll = 0;
let series = [];
let toastTimer;

/* ---------- 保存 ---------- */

function save() {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return true;
  } catch {
    notice('ブラウザに保存できませんでした。この変更はページを閉じると失われます。「データ保存」でバックアップしてください。');
    return false;
  }
}

function loadUser() {
  let raw;
  try {
    raw = localStorage.getItem(USER_KEY);
    if (raw) { user = sanitizeUser(JSON.parse(raw)); return; }
  } catch {
    // 壊れたデータを次の保存で上書きしないよう退避する
    try { if (raw) localStorage.setItem(`${USER_KEY}-broken`, raw); } catch { /* 保存領域が使えない */ }
    notice('保存データを読み込めませんでした。バックアップがあれば「読み込み」から復元してください。');
    return;
  }
  // 初期版のデータを引き継ぐ（元のキーは消さずに残す）
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) { user = importBackup(JSON.parse(legacy), official); save(); }
  } catch {
    notice('初期版の保存データを引き継げませんでした。元のデータは残しています。');
  }
}

/** 索引にない旧版の手動レコードを一覧から外す。元に戻せるよう控えを残せたときだけ消す */
function dropCustom() {
  if (!catalogReady || !user.custom.length) return 0;
  try {
    const kept = JSON.parse(localStorage.getItem(REMOVED_KEY) ?? '[]');
    const removed = user.custom.map((r) => ({ ...r, read: !!user.read[r.id] }));
    localStorage.setItem(REMOVED_KEY, JSON.stringify([...kept, ...removed]));
  } catch { return 0; }
  const count = user.custom.length;
  for (const r of user.custom) delete user.read[r.id];
  user.custom = [];
  return count;
}

async function loadCatalog() {
  try {
    const res = await fetch('data/catalog.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const catalog = await res.json();
    if (validateCatalog(catalog).length) throw new Error('invalid catalog');
    official = catalogRecords(catalog);
    catalogReady = true;
    issues = catalog.issues;
    const complete = issues.filter((i) => i.tocComplete);
    $('catalog-info').textContent = issues.length
      ? `号のリンク：${issues[0].issueLabel}〜${issues.at(-1).issueLabel}の${issues.length}号分。`
        + `掲載作品は${complete.length}号分を収録。最終更新 ${new Date(catalog.updatedAt).toLocaleDateString('ja-JP')}`
      : '公式掲載データはまだ収録されていません。';
  } catch {
    notice('掲載データを読み込めませんでした。通信状態を確認して再読み込みしてください。既読記録は保持されています。');
    $('catalog-info').textContent = '';
  }
}

/* ---------- 表示 ---------- */

function el(tag, props = {}, ...children) {
  const { data, attrs, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, data);
  for (const [k, v] of Object.entries(attrs ?? {})) node.setAttribute(k, v);
  node.append(...children.filter((c) => c != null));
  return node;
}

function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }

function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}

const seriesHash = (id) => `#series/${encodeURIComponent(id)}`;

function render() {
  const focusKey = document.activeElement?.dataset?.key;
  series = groupSeries(mergedRecords(official, user));
  for (const s of series) {
    const { emoji, yomi } = seriesMeta(s);
    s.emoji = emoji;
    s.sortKey = normalizeSearch(yomi[0] ?? s.title);
    s.aliases = [...s.aliases, ...yomi];
  }

  const app = user.mode === 'app';
  $('mode').setAttribute('aria-checked', String(app));
  $('mode-label').textContent = `アプリモード ${app ? 'ON' : 'OFF'}`;
  $('mode-help').textContent = app
    ? 'アプリモード：号のページを開きます。開いたら「目次を見る」から作品を選んでください。'
    : 'ブラウザモード：公式ビューアの掲載ページへ直接移動します。';
  const hidden = official.filter((r) => user.hidden[r.id]).length;
  $('restore').hidden = !hidden;
  $('restore').textContent = `削除した掲載 ${hidden}件を元に戻す`;

  const s = series.find((x) => x.id === selected);
  $('index-panel').hidden = !!s;
  $('detail-panel').hidden = !s;
  document.title = `${s ? `${s.title} — ` : ''}ジャンプの本棚`;
  if (s) renderDetail(s); else renderIndex();
  if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

function favoriteButton(s, long) {
  const on = !!user.favorites[s.id];
  return el('button', {
    type: 'button', className: 'favorite', textContent: `${on ? '★' : '☆'}${long ? ' お気に入り' : ''}`,
    data: { favorite: s.id, key: `f:${s.id}` },
    attrs: { 'aria-pressed': String(on), 'aria-label': `${s.title}をお気に入り${on ? 'から外す' : 'に追加'}` },
  });
}

function seriesCard(s) {
  return el('article', { className: 'card' },
    el('a', { className: 'card-link', href: seriesHash(s.id), data: { key: `s:${s.id}` } },
      el('span', { className: 'emoji', textContent: s.emoji, attrs: { 'aria-hidden': 'true' } }),
      el('span', { className: 'card-copy' },
        el('span', { className: 'card-name', textContent: s.title }),
        s.completed ? el('span', { className: 'tag', textContent: '完結済み' }) : null,
        el('span', { className: 'meta', textContent: `${s.items.length}件${s.readCount ? ` / 既読 ${s.readCount}` : ''}` }))),
    favoriteButton(s));
}

function renderIndex() {
  const query = $('search').value;
  const kind = $('kind').value;
  const inKind = filterSeries(series, '', kind);
  const shown = filterSeries(series, query, kind);
  shown.sort($('order').value === 'count'
    ? (a, b) => b.items.length - a.items.length || a.sortKey.localeCompare(b.sortKey, 'ja')
    : (a, b) => a.sortKey.localeCompare(b.sortKey, 'ja', { numeric: true }));
  // お気に入りは種類の絞り込みにかかわらず上部に固定する
  const favorites = filterSeries(series, query).filter((s) => user.favorites[s.id]).sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'ja'));
  const others = shown.filter((s) => !user.favorites[s.id]);

  $('count').textContent = `${shown.length}作品 / 全${inKind.length}作品・お気に入り ${series.filter((s) => user.favorites[s.id]).length}作品`;
  $('favorites-panel').hidden = !favorites.length;
  $('favorites').replaceChildren(...favorites.map(seriesCard));
  $('catalog').replaceChildren(...others.map(seriesCard));
  $('catalog').hidden = !others.length;
  $('empty').hidden = !!others.length || !!favorites.length;
  if (!$('empty').hidden) {
    const all = kind === 'all' ? 0 : filterSeries(series, query).length;
    $('empty').textContent = !series.length ? '掲載データがありません。'
      : `一致する作品がありません。${all ? `「すべて」に切り替えると${all}作品あります。` : ''}`;
  }
}

function renderDetail(s) {
  $('detail-emoji').textContent = s.emoji;
  $('detail-title').textContent = s.title;
  $('detail-completed').hidden = !s.completed;
  $('detail-meta').textContent = `掲載 ${s.items.length}件・既読 ${s.readCount}件・未読 ${s.items.length - s.readCount}件`;
  $('detail-favorite').replaceChildren(favoriteButton(s, true));

  const allRead = s.readCount === s.items.length;
  setLink($('open-latest'), s.items.at(-1));
  setLink($('open-resume'), allRead ? null : resumeTarget(s.items));
  $('open-resume').textContent = allRead ? 'すべて既読' : s.readCount ? '続きから開く ↗' : '最初から開く ↗';

  const years = [...new Set(s.items.map((r) => r.issue.slice(0, 4)))];
  const year = years.includes($('year').value) ? $('year').value : '';
  $('year').replaceChildren(el('option', { value: '', textContent: 'すべての年' }), ...years.map((y) => el('option', { value: y, textContent: `${y}年` })));
  $('year').value = year;

  const query = normalizeSearch($('issue-search').value);
  const shown = s.items.filter((r) => (!year || r.issue.startsWith(year)) && (!$('unread').checked || !r.read)
    && (!query || normalizeSearch(r.issue).includes(query) || normalizeSearch(r.chapter).includes(query)));
  if ($('issue-order').value === 'new') shown.reverse();
  $('issue-count').textContent = `${shown.length}件を表示 / 全${s.items.length}件`;
  $('records').replaceChildren(...shown.map(renderRecord));
  $('records').hidden = !shown.length;
  $('records-empty').hidden = !!shown.length;
}

/** 開けるURLがあるときだけリンクにする */
function setLink(node, record) {
  const url = record && readingUrl(record, user.mode);
  if (url) node.href = url; else node.removeAttribute('href');
  node.setAttribute('aria-disabled', String(!url));
}

function renderRecord(r) {
  const url = readingUrl(r, user.mode);
  const page = user.mode === 'browser' ? startPage(r) : null;
  const title = el('a', {
    className: 'record-title', target: '_blank', rel: 'noopener noreferrer', textContent: r.issue, data: { key: `o:${r.id}` },
  });
  if (url) title.href = url;
  const box = el('input', { type: 'checkbox', checked: r.read, data: { read: r.id, key: `r:${r.id}` }, attrs: { 'aria-label': `${r.issue}を既読にする` } });
  return el('li', { className: `record${r.read ? ' is-read' : ''}` },
    el('span', { className: 'record-date', textContent: r.date.replaceAll('-', '.') }),
    el('div', { className: 'record-copy' },
      el('div', {}, title, TYPE_LABEL[r.type] ? el('span', { className: `tag tag-${r.type}`, textContent: TYPE_LABEL[r.type] }) : null),
      r.chapter ? el('p', { className: 'chapter', textContent: r.chapter }) : null,
      el('p', { className: 'meta', textContent: !url ? 'リンク未確認' : page != null ? `掲載開始 ${page}ページ` : '号のページを開きます' })),
    el('label', { className: 'check' }, box, '既読'),
    el('button', { type: 'button', className: 'delete', textContent: '削除', data: { delete: r.id }, attrs: { 'aria-label': `${r.issue}を削除` } }));
}

/* ---------- 操作 ---------- */

function remove(record) {
  if (!confirm(`「${record.title}」${record.issue}${record.chapter ? `（${record.chapter}）` : ''}を削除しますか？`)) return;
  user.hidden[record.id] = true;
  save();
  render();
}

function saveFile(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function download() {
  const items = mergedRecords(official, user).sort((a, b) => a.title.localeCompare(b.title, 'ja') || compareRecords(a, b));
  saveFile('jump-index-backup.json', 'application/json', JSON.stringify(exportBackup(user, items), null, 2));
}

function downloadSeries() {
  const s = series.find((x) => x.id === selected);
  if (s) saveFile(`${s.title.replace(/[\\/:*?"<>|]/g, '_')}.csv`, 'text/csv', seriesCsv(s.items));
}

/** URLの # に合わせて索引と作品ページを切り替える（ブラウザの戻るが使える） */
function route() {
  const before = selected;
  const m = /^#series\/(.+)$/.exec(location.hash);
  try { selected = m ? decodeURIComponent(m[1]) : null; } catch { selected = null; }
  if (before === selected) return;
  if (selected) {
    if (!before) indexScroll = scrollY;
    $('issue-search').value = '';
    $('year').value = '';
    $('unread').checked = false;
  }
  render();
  const inDetail = !$('detail-panel').hidden;
  scrollTo(0, inDetail ? 0 : indexScroll);
  if (inDetail) $('detail-title').focus({ preventScroll: true });
  else if (before) document.querySelector(`[data-key="${CSS.escape(`s:${before}`)}"]`)?.focus({ preventScroll: true });
}

function toggle(map, id) {
  if (map[id]) delete map[id]; else map[id] = true;
  save();
  render();
}

/** 直接リンクがまだ1件もない号だけを、新しい順に収集対象にする */
function pendingTocUrls() {
  const done = new Set(mergedRecords(official, user).filter((r) => r.direct).map((r) => r.url));
  return issues.map((i) => i.magazineUrl).filter((u) => u && !done.has(u)).reverse();
}

function openCollector() {
  const count = pendingTocUrls().length;
  $('collect-status').textContent = count
    ? `直接リンクが未登録の${count}号分を集めます。所要時間の目安は約${Math.ceil(count * 1.6 / 60)}分です。`
    : 'すべての号に直接リンクが登録されています。';
  $('collect-copy').disabled = !count;
  $('collect-dialog').showModal();
}

async function copyCollector() {
  try {
    await navigator.clipboard.writeText(`(${collectToc})(${JSON.stringify(pendingTocUrls())})`);
    toast('コピーしました。');
    $('collect-copy').textContent = 'コピーしました';
  } catch {
    alert('コピーできませんでした。ブラウザのクリップボード許可を確認してください。');
  }
}

/** 目次から作った直接リンクを加える。既読や登録済みの直接リンクは変えない */
function importToc(json) {
  const { links, unmatched, issueCount } = matchTocLinks(json, mergedRecords(official, user).filter((r) => !r.direct));
  Object.assign(user.direct, links);
  const ok = save();
  render();
  if ($('collect-dialog').open) $('collect-dialog').close();
  if (ok) {
    alert(`${issueCount}号分の目次から、直接リンクを${Object.keys(links).length}件登録しました。`
      + (unmatched.length ? `\n目次と作品名が一致しなかった${unmatched.length}件は、号のページを開きます。` : ''));
  }
}

async function upload(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  let next;
  try {
    const json = JSON.parse(await file.text());
    if (isTocFile(json)) { importToc(json); return; }
    next = importBackup(json, official, user.mode);
  } catch (e) {
    alert(`読み込めませんでした。\n${e instanceof SyntaxError ? 'JSONの形式が正しくありません。' : e.message}`);
    return;
  }
  if (!confirm('現在の既読記録を、すべてファイルの内容に置き換えます。よろしいですか？')) return;
  user = next;
  const dropped = dropCustom();
  const ok = save();
  render();
  if (ok) toast(dropped ? `読み込みました。索引にない${dropped}件は除きました。` : '読み込みました。');
}

$('search').addEventListener('input', renderIndex);
for (const id of ['kind', 'order']) $(id).addEventListener('change', renderIndex);
$('issue-search').addEventListener('input', render);
for (const id of ['year', 'issue-order', 'unread']) $(id).addEventListener('change', render);
$('mode').addEventListener('click', () => { user.mode = user.mode === 'app' ? 'browser' : 'app'; save(); render(); });
$('save-series').addEventListener('click', downloadSeries);
$('export').addEventListener('click', download);
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', upload);
$('collect').addEventListener('click', openCollector);
$('collect-copy').addEventListener('click', copyCollector);
$('collect-import').addEventListener('click', () => $('import-file').click());
$('collect-close').addEventListener('click', () => $('collect-dialog').close());
$('restore').addEventListener('click', () => { user.hidden = {}; save(); render(); });
document.addEventListener('click', (e) => {
  const favorite = e.target.closest('[data-favorite]');
  if (favorite) { toggle(user.favorites, favorite.dataset.favorite); return; }
  const target = e.target.closest('[data-delete]');
  if (target) remove(official.find((r) => r.id === target.dataset.delete));
});
$('records').addEventListener('change', (e) => { if (e.target.dataset.read) toggle(user.read, e.target.dataset.read); });
window.addEventListener('hashchange', route);
// 別タブでの変更を取り込み、古い状態で上書きしない
window.addEventListener('storage', (e) => {
  if (e.key === USER_KEY && e.newValue) {
    try { user = sanitizeUser(JSON.parse(e.newValue)); render(); } catch { /* 不正な値は無視 */ }
  }
});

await loadCatalog();
loadUser();
if (catalogReady) {
  const merged = reconcile(user, official);
  if (dropCustom() || merged) save();
}
render();
route();
