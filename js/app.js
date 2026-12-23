import {
  catalogRecords, compareRecords, emptyUser, exportBackup, filterSeries, groupSeries, importBackup, isTocFile,
  matchTocLinks, mergedRecords, readingUrl, reconcile, resumeTarget, sanitizeUser, validateCatalog,
} from './core.js';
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
let selected = null;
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

function render() {
  const focusKey = document.activeElement?.dataset?.key;
  const merged = mergedRecords(official, user);
  series = groupSeries(merged);
  if (!series.some((s) => s.id === selected)) selected = (series.find((s) => !s.oneshot) ?? series[0])?.id ?? null;

  $('totals').textContent = `${series.length.toLocaleString()}作品 / ${merged.length.toLocaleString()}件`;
  for (const r of document.querySelectorAll('[name=mode]')) r.checked = r.value === user.mode;
  $('mode-help').textContent = user.mode === 'app'
    ? '号のページを開きます。アプリで開いたら、目次から作品を選んでください。'
    : '確認済みの直接リンクがあれば作品の冒頭を、なければ号のページを開きます。';
  const hidden = official.filter((r) => user.hidden[r.id]).length;
  $('restore').hidden = !hidden;
  $('restore').textContent = `削除した公式掲載 ${hidden}件を元に戻す`;

  renderList();
  renderDetail();
  if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

function noMatch() {
  const all = $('kind').value === 'all' ? 0 : filterSeries(series, $('search').value).length;
  return `一致する作品がありません。${all ? `「すべて」に切り替えると${all}作品あります。` : ''}`;
}

function renderList() {
  const box = $('series-list');
  const scroll = box.scrollTop;
  const shown = filterSeries(series, $('search').value, $('kind').value);
  if (!shown.length) {
    box.replaceChildren(el('p', { className: 'empty', textContent: series.length
      ? noMatch() : '掲載データがありません。' }));
    return;
  }
  box.replaceChildren(...shown.map((s) => el('button', {
    type: 'button', className: 'series', data: { series: s.id, key: `s:${s.id}` },
    attrs: { 'aria-pressed': String(s.id === selected) },
  },
  el('span', { className: 'series-icon', textContent: [...s.title][0], attrs: { 'aria-hidden': 'true' } }),
  el('span', { className: 'series-text' },
    el('span', { className: 'series-title', textContent: s.title }),
    el('span', { className: 'muted', textContent: `${s.readCount}/${s.items.length} 件チェック` })))));
  box.scrollTop = scroll;
}

function renderDetail() {
  const s = series.find((x) => x.id === selected);
  if (!s) {
    $('detail').replaceChildren(el('p', { className: 'empty', textContent: '作品を選ぶと、ここに掲載号が古い順に並びます。' }));
    return;
  }
  const allRead = s.readCount === s.items.length;
  $('detail').replaceChildren(
    el('div', { className: 'detail-head' },
      el('div', {},
        el('h2', { textContent: s.title }),
        el('p', { className: 'muted', textContent: `${s.items.length}件の掲載リンク・古い号から順に表示` })),
      el('div', { className: 'actions' },
        el('button', {
          type: 'button', className: 'primary', data: { act: 'resume', key: 'resume' },
          textContent: allRead ? '最新の号を開く' : '続きから開く',
          disabled: !readingUrl(resumeTarget(s.items), user.mode),
        }))),
    el('ul', { className: 'records' }, ...s.items.map(renderRecord)),
  );
}

function renderRecord(r) {
  const heading = r.chapter || r.issue;
  const sub = [r.chapter && r.issue, r.date].filter(Boolean).join('・');
  const url = readingUrl(r, user.mode);
  const direct = user.mode === 'browser' && r.direct;
  const button = (act, text, extra = {}) => el('button', {
    type: 'button', textContent: text, data: { act, id: r.id, key: `${act}:${r.id}` },
    attrs: { 'aria-label': `${heading}：${text}` }, ...extra,
  });
  return el('li', { className: `record${r.read ? ' is-read' : ''}` },
    el('div', {},
      el('p', { className: 'record-title', textContent: heading }),
      sub ? el('p', { className: 'muted', textContent: sub }) : null,
      el('div', { className: 'tags' },
        TYPE_LABEL[r.type] ? el('span', { className: 'tag type', textContent: TYPE_LABEL[r.type] }) : null,
        el('span', { className: 'tag', textContent: !url ? 'リンク未確認' : direct ? '作品へ直接' : '号のページ' }),
        el('span', { className: `tag${r.read ? ' done' : ''}`, textContent: r.read ? '✓ 既読' : '未読' }))),
    el('div', { className: 'actions' },
      button('open', '読む ↗', { disabled: !url }),
      button('read', r.read ? '未読に戻す' : '読了チェック'),
      button('delete', '削除')));
}

/* ---------- 操作 ---------- */

function open(record) {
  const url = record && readingUrl(record, user.mode);
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
}

function remove(record) {
  if (!confirm(`「${record.title}」${record.issue}${record.chapter ? `（${record.chapter}）` : ''}を削除しますか？`)) return;
  user.hidden[record.id] = true;
  save();
  render();
}

function download() {
  const items = mergedRecords(official, user).sort((a, b) => a.title.localeCompare(b.title, 'ja') || compareRecords(a, b));
  const blob = new Blob([JSON.stringify(exportBackup(user, items), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: 'jump-index-backup.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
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

$('search').addEventListener('input', renderList);
$('kind').addEventListener('change', renderList);
$('export').addEventListener('click', download);
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', upload);
$('collect').addEventListener('click', openCollector);
$('collect-copy').addEventListener('click', copyCollector);
$('collect-import').addEventListener('click', () => $('import-file').click());
$('collect-close').addEventListener('click', () => $('collect-dialog').close());
$('restore').addEventListener('click', () => { user.hidden = {}; save(); render(); });
for (const r of document.querySelectorAll('[name=mode]')) {
  r.addEventListener('change', () => { user.mode = r.value; save(); render(); });
}
$('series-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-series]');
  if (b) { selected = b.dataset.series; render(); }
});
$('detail').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  const s = series.find((x) => x.id === selected);
  if (!b || !s) return;
  const record = s.items.find((r) => r.id === b.dataset.id);
  const { act } = b.dataset;
  if (act === 'resume') open(resumeTarget(s.items));
  else if (act === 'open') open(record);
  else if (act === 'delete') remove(record);
  else if (act === 'read') {
    if (record.read) delete user.read[record.id]; else user.read[record.id] = true;
    save();
    render();
  }
});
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
