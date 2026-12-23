import {
  catalogRecords, compareRecords, emptyUser, exportBackup, filterSeries, groupSeries, importBackup, issueKey,
  isTocFile, matchTocLinks, mergedRecords, normalizeTitle, planRange, readingUrl, reconcile, resumeTarget, sanitizeUser, validateCatalog, validateRecord,
} from './core.js';
import { collectToc } from './collector.js';

const LEGACY_KEY = 'jump-index-data-v1';
const USER_KEY = 'jump-index-user-v2';
const TYPE_LABEL = { new: '新連載', final: '最終回', oneshot: '読切', special: '特別掲載', custom: '手動追加' };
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

async function loadCatalog() {
  try {
    const res = await fetch('data/catalog.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const catalog = await res.json();
    if (validateCatalog(catalog).length) throw new Error('invalid catalog');
    official = catalogRecords(catalog);
    catalogReady = true;
    issues = catalog.issues;
    $('issues').replaceChildren(...issues.toReversed().map((i) => el('option', { value: i.issueLabel })));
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
  $('titles').replaceChildren(...series.map((s) => el('option', { value: s.title })));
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
      ? noMatch() : '掲載データがありません。「＋リンク追加」から登録できます。' }));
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
    $('detail').replaceChildren(el('p', { className: 'empty', textContent: '作品を登録すると、ここに掲載号が古い順に並びます。' }));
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
        }),
        el('button', { type: 'button', data: { act: 'add', key: 'add' }, textContent: 'この作品に追加' }))),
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

function openForm(title = '') {
  $('add-form').reset();
  $('form-error').textContent = '';
  $('add-form').elements.title.value = title;
  $('add-dialog').showModal();
  $('add-form').elements[title ? 'chapter' : 'title'].focus();
}

/** 収録済みの号が選ばれたら、公式URLと発売日を補う（手で入れた値は上書きしない） */
function fillIssue() {
  const f = $('add-form').elements;
  const hit = f.issue.value.trim() && issues.find((i) => issueKey(i.issueLabel) === issueKey(f.issue.value));
  if (!hit) return;
  for (const [input, value] of [[f.url, hit.magazineUrl], [f.date, hit.releaseDate]]) {
    if (input.value && input.value !== input.dataset.auto) continue;
    input.value = value;
    input.dataset.auto = input.value;
  }
}

function submitForm(event) {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(event.target));
  const { value, error } = validateRecord(input);
  if (error) { $('form-error').textContent = error; return; }

  const current = mergedRecords(official, user);
  const names = (r) => [r.title, ...r.aliases].map(normalizeTitle);
  const finish = (message) => {
    reconcile(user, official);
    const ok = save();
    $('search').value = '';
    selected = mergedRecords(official, user).find((r) => names(r).includes(normalizeTitle(value.title)))?.seriesId ?? selected;
    $('kind').value = groupSeries(mergedRecords(official, user)).find((s) => s.id === selected)?.oneshot ? 'all' : 'serial';
    $('add-dialog').close();
    render();
    document.querySelector('.series[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    if (ok) toast(message);
  };

  if (input.until.trim()) {
    if (value.chapter || value.direct) {
      $('form-error').textContent = 'まとめて追加するときは、話数と作品先頭へのURLを空欄にしてください。';
      return;
    }
    const registered = new Set(current.filter((r) => names(r).includes(normalizeTitle(value.title))).map((r) => issueKey(r.issue)));
    const plan = planRange(issues, value.title, value.issue, input.until, registered);
    if (plan.error || !plan.add.length) {
      $('form-error').textContent = plan.error ?? '追加できる号がありません。';
      return;
    }
    if (!confirm(`「${value.title}」を${plan.add.length}件追加しますか？\n公式告知による休載で除外：${plan.hiatus.join('、') || 'なし'}\n登録済み：${plan.registered}件`)) return;
    for (const r of plan.add) user.custom.push({ id: crypto.randomUUID(), ...r });
    finish(`${plan.add.length}件追加しました。`);
    return;
  }

  const same = current.find((r) => names(r).includes(normalizeTitle(value.title))
    && issueKey(r.issue) === issueKey(value.issue) && (!value.chapter || !r.chapter || r.chapter === value.chapter));
  // 登録済みの公式掲載には、確認した直接URLだけを足せる
  if (same && !(same.official && value.direct && !same.direct)) {
    $('form-error').textContent = 'この作品の同じ号はすでに登録されています。';
    return;
  }

  const id = crypto.randomUUID();
  if (same) user.direct[same.id] = value.direct;
  else user.custom.push({ id, ...value });
  finish(same ? '直接リンクを登録しました。' : '追加しました。');
}

function remove(record) {
  if (!confirm(`「${record.title}」${record.issue}${record.chapter ? `（${record.chapter}）` : ''}を削除しますか？`)) return;
  if (record.official) user.hidden[record.id] = true;
  else {
    user.custom = user.custom.filter((r) => r.id !== record.id);
    delete user.read[record.id];
  }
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
  const custom = new Map(user.custom.map((r) => [r.id, r]));
  for (const [id, url] of Object.entries(links)) {
    if (custom.has(id)) custom.get(id).direct = url;
    else user.direct[id] = url;
  }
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
  if (!confirm('現在の既読記録と手動追加した掲載を、すべてファイルの内容に置き換えます。よろしいですか？')) return;
  user = next;
  const ok = save();
  render();
  if (ok) toast('読み込みました。');
}

$('search').addEventListener('input', renderList);
$('kind').addEventListener('change', renderList);
$('add').addEventListener('click', () => openForm());
$('cancel').addEventListener('click', () => $('add-dialog').close());
$('add-form').elements.issue.addEventListener('change', fillIssue);
$('add-form').addEventListener('submit', submitForm);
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
  else if (act === 'add') openForm(s.title);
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
if (catalogReady && reconcile(user, official)) save();
render();
