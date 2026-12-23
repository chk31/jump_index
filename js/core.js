// 掲載データ層とユーザーデータ層の純粋なロジック（ブラウザ・Node 共用、DOM 非依存）

export const OFFICIAL_HOST = 'shonenjumpplus.com';
export const MAX_IMPORT_ITEMS = 10000;
export const LIMITS = { title: 100, chapter: 80, issue: 60 };

/** 表記揺れ吸収用キー。全半角・大小文字・空白・中黒・波線の差を無視する */
export function normalizeTitle(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase()
    .replace(/[\s・･]/g, '')
    .replace(/[〜～∼]/g, '~')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”]/g, '"');
}

export function normalizeSearch(s) {
  return String(s ?? '').normalize('NFKC').trim().toLowerCase();
}

/** 少年ジャンプ＋の HTTPS URL だけを許可する */
export function isOfficialUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === OFFICIAL_HOST && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** 「2026年4・5合併号」などから年と号数を取り出す */
export function parseIssue(label) {
  const m = String(label ?? '').normalize('NFKC')
    .match(/(\d{4})\s*年\s*(?:第\s*)?(\d{1,2})(?:\s*[・･,、/&+~\-]\s*(\d{1,2}))?\s*(?:合併)?特?大?号/);
  if (!m) return null;
  return { year: +m[1], numbers: m[3] ? [+m[2], +m[3]] : [+m[2]] };
}

export function issueKey(label) {
  const p = parseIssue(label);
  return p ? `${p.year}-${p.numbers[0]}` : normalizeSearch(label).replace(/\s/g, '');
}

export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
}

/** 年末発売の翌年1号を正しく並べるため号数を優先し、読めない場合だけ発売日から概算する */
function sortKey(r) {
  const p = parseIssue(r.issue);
  if (p) return p.year * 100 + p.numbers[0];
  if (r.date) {
    const [y, m, d] = r.date.split('-').map(Number);
    return y * 100 + ((m - 1) * 30.4 + d) / 7 + 4;
  }
  return Infinity;
}

export function compareRecords(a, b) {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return (a.date || '').localeCompare(b.date || '')
    || (a.chapter || '').localeCompare(b.chapter || '', 'ja', { numeric: true })
    || a.id.localeCompare(b.id);
}

/* ---------- 掲載データ層 ---------- */

/** 差分を追いやすいよう1件1行で書き出す */
export function serializeCatalog(c) {
  return `{\n${Object.entries(c).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v) && v.length
    ? `[\n${v.map((x) => JSON.stringify(x)).join(',\n')}\n]` : JSON.stringify(v)}`).join(',\n')}\n}\n`;
}

export function validateCatalog(c) {
  const errors = [];
  if (!c || c.schemaVersion !== 1) return ['schemaVersion が不正です'];
  for (const k of ['series', 'issues', 'entries']) if (!Array.isArray(c[k])) errors.push(`${k} が配列ではありません`);
  if (errors.length) return errors;

  const unique = (list, key, name) => {
    const seen = new Set();
    for (const x of list) {
      if (!x[key]) errors.push(`${name}: ${key} がありません`);
      if (seen.has(x[key])) errors.push(`${name}: ${key} が重複しています (${x[key]})`);
      seen.add(x[key]);
    }
    return seen;
  };
  const seriesIds = unique(c.series, 'seriesId', 'series');
  const issueIds = unique(c.issues, 'issueId', 'issues');
  unique(c.entries, 'entryId', 'entries');

  const names = new Map();
  for (const s of c.series) {
    if (!s.title) errors.push(`series ${s.seriesId}: title がありません`);
    for (const n of [s.title, ...(s.aliases ?? [])].map(normalizeTitle)) {
      if (names.has(n) && names.get(n) !== s.seriesId) errors.push(`作品名が複数作品に重複しています (${n})`);
      names.set(n, s.seriesId);
    }
  }
  for (const i of c.issues) {
    if (!parseIssue(i.issueLabel)) errors.push(`issues ${i.issueId}: 号数を解釈できません (${i.issueLabel})`);
    if (i.releaseDate && !isDate(i.releaseDate)) errors.push(`issues ${i.issueId}: 発売日が不正です`);
    if (i.magazineUrl && !isOfficialUrl(i.magazineUrl)) errors.push(`issues ${i.issueId}: URL が不正です`);
  }
  for (const e of c.entries) {
    if (!seriesIds.has(e.seriesId)) errors.push(`entries ${e.entryId}: 不明な作品 ${e.seriesId}`);
    if (!issueIds.has(e.issueId)) errors.push(`entries ${e.entryId}: 不明な号 ${e.issueId}`);
    if (e.directUrl && !isOfficialUrl(e.directUrl)) errors.push(`entries ${e.entryId}: 直接URLが不正です`);
  }
  return errors;
}

/** 正規化されたカタログを、画面で使う平坦なレコードへ展開する */
export function catalogRecords(catalog) {
  const series = new Map(catalog.series.map((s) => [s.seriesId, s]));
  const issues = new Map(catalog.issues.map((i) => [i.issueId, i]));
  return catalog.entries.map((e) => {
    const s = series.get(e.seriesId);
    const i = issues.get(e.issueId);
    return {
      id: e.entryId, seriesId: s.seriesId, title: s.title, aliases: s.aliases ?? [],
      chapter: e.chapter ?? '', issue: i.issueLabel, date: i.releaseDate ?? '',
      url: i.magazineUrl ?? '', direct: e.directUrl ?? '',
      type: e.publicationType ?? 'regular', official: true,
    };
  });
}

/* ---------- ユーザーデータ層 ---------- */

export function emptyUser() {
  return { version: 2, mode: 'browser', read: {}, hidden: {}, direct: {}, custom: [] };
}

export function sanitizeUser(raw) {
  const u = emptyUser();
  if (!raw || typeof raw !== 'object') return u;
  if (raw.mode === 'app') u.mode = 'app';
  for (const k of ['read', 'hidden']) {
    for (const [id, v] of Object.entries(raw[k] ?? {})) if (v === true) u[k][id] = true;
  }
  for (const [id, v] of Object.entries(raw.direct ?? {})) if (isOfficialUrl(v)) u.direct[id] = v;
  if (Array.isArray(raw.custom)) {
    for (const r of raw.custom) {
      const { value } = validateRecord(r);
      if (value && typeof r.id === 'string') u.custom.push({ id: r.id, ...value });
    }
  }
  return u;
}

/** 手動追加・読み込み共通の検証。{value} または {error} を返す */
export function validateRecord(input) {
  const get = (k) => (typeof input?.[k] === 'string' ? input[k].trim() : '');
  const v = { title: get('title'), chapter: get('chapter'), issue: get('issue'), date: get('date'), url: get('url'), direct: get('direct') };
  if (!v.title) return { error: '作品名を入力してください。' };
  if (!v.issue) return { error: '掲載号を入力してください。' };
  for (const [k, name] of [['title', '作品名'], ['chapter', '話数'], ['issue', '掲載号']]) {
    if (v[k].length > LIMITS[k]) return { error: `${name}は${LIMITS[k]}文字以内で入力してください。` };
  }
  if (v.date && !isDate(v.date)) return { error: '掲載日が正しくありません。' };
  if (!isOfficialUrl(v.url)) return { error: `号の公式URLは https://${OFFICIAL_HOST}/ で始まるURLを入力してください。` };
  if (v.direct && !isOfficialUrl(v.direct)) return { error: `作品先頭へのURLは https://${OFFICIAL_HOST}/ で始まるURLを入力してください。` };
  return { value: v };
}

const isExtra = (r) => r.type === 'oneshot' || r.type === 'special';

/** 同じ作品・同じ号の公式レコードを探すための索引 */
function officialIndex(records) {
  const map = new Map();
  for (const r of records) {
    for (const t of [r.title, ...(r.aliases ?? [])]) {
      const k = `${normalizeTitle(t)}|${issueKey(r.issue)}`;
      if (!map.has(k)) map.set(k, []);
      if (!map.get(k).includes(r)) map.get(k).push(r);
    }
  }
  return (item) => {
    const hits = map.get(`${normalizeTitle(item.title)}|${issueKey(item.issue)}`) ?? [];
    if (!item.chapter) return hits.length === 1 ? hits[0] : hits.find((h) => !isExtra(h));
    return hits.find((h) => h.chapter === item.chapter)
      ?? (hits.length === 1 && !hits[0].chapter ? hits[0] : undefined);
  };
}

/** 手動レコードと同じ掲載が公式側に追加されたら、既読と直接URLを引き継いで一本化する */
export function reconcile(user, records) {
  const find = officialIndex(records);
  const claimed = new Set();
  const custom = [];
  let changed = false;
  for (const r of user.custom) {
    const hit = find(r);
    // 話数違いの手動レコードが1件の公式レコードに潰れるのを防ぐ
    if (!hit || claimed.has(hit.id)) { custom.push(r); continue; }
    claimed.add(hit.id);
    if (user.read[r.id]) user.read[hit.id] = true;
    delete user.read[r.id];
    delete user.hidden[hit.id];
    if (r.direct && !hit.direct) user.direct[hit.id] = r.direct;
    changed = true;
  }
  user.custom = custom;
  return changed;
}

/** 掲載データとユーザーデータを合成した表示用レコード */
export function mergedRecords(records, user) {
  const official = records.filter((r) => !user.hidden[r.id])
    .map((r) => ({ ...r, direct: r.direct || user.direct[r.id] || '', read: !!user.read[r.id] }));
  const byName = new Map();
  for (const r of records) for (const t of [r.title, ...r.aliases]) byName.set(normalizeTitle(t), r);
  const custom = user.custom.map((r) => {
    const s = byName.get(normalizeTitle(r.title));
    return {
      ...r, title: s?.title ?? r.title, aliases: s?.aliases ?? [],
      seriesId: s?.seriesId ?? `custom:${normalizeTitle(r.title)}`,
      type: 'custom', official: false, read: !!user.read[r.id],
    };
  });
  return [...official, ...custom];
}

export function groupSeries(merged) {
  const map = new Map();
  for (const r of merged) {
    if (!map.has(r.seriesId)) map.set(r.seriesId, { id: r.seriesId, title: r.title, aliases: r.aliases, items: [] });
    map.get(r.seriesId).items.push(r);
  }
  const list = [...map.values()];
  for (const s of list) {
    s.items.sort(compareRecords);
    s.readCount = s.items.filter((r) => r.read).length;
    s.oneshot = s.items.every(isExtra);
  }
  return list.sort((a, b) => a.title.localeCompare(b.title, 'ja', { numeric: true }));
}

export function filterSeries(list, query, kind = 'all') {
  const q = normalizeSearch(query);
  return list.filter((s) => {
    if (kind === 'serial' && s.oneshot) return false;
    if (kind === 'oneshot' && !s.oneshot) return false;
    return !q || [s.title, ...s.aliases].some((t) => normalizeSearch(t).includes(q))
      || s.items.some((r) => normalizeSearch(r.issue).includes(q));
  });
}

/** 続きから開く対象。最古の未読、なければ最新号 */
export function resumeTarget(items) {
  return items.find((r) => !r.read) ?? items.at(-1);
}

/** 閲覧モードに応じた遷移先。確認済みURLだけを使い、推測はしない */
export function readingUrl(record, mode) {
  const url = mode === 'app' ? record.url : (record.direct || record.url);
  return isOfficialUrl(url) ? url : '';
}

/* ---------- バックアップ ---------- */

export function exportBackup(user, merged) {
  return {
    app: 'jump-index', version: 1, exportedAt: new Date().toISOString(),
    items: merged.map(({ id, title, chapter, issue, date, url, direct, read, official }) => (
      { id, title, chapter, issue, date, url, direct, read, ...(official ? { source: 'official' } : {}) }
    )),
    // v1 の items だけでは表せない情報（削除済みの公式掲載など）
    user: { mode: user.mode, read: user.read, hidden: user.hidden, direct: user.direct },
  };
}

/** 初期版の配列形式 / {items} 形式を読み、新しいユーザーデータを作る。不正なら例外 */
export function importBackup(json, records, currentMode = 'browser', newId = () => crypto.randomUUID()) {
  const items = Array.isArray(json) ? json : json?.items;
  if (!Array.isArray(items)) throw new Error('対応していない形式です。');
  if (items.length > MAX_IMPORT_ITEMS) throw new Error(`件数が上限（${MAX_IMPORT_ITEMS.toLocaleString()}件）を超えています。`);

  const extra = Array.isArray(json) ? {} : json.user;
  const user = sanitizeUser({ mode: currentMode, ...(extra ?? {}), custom: [] });
  const known = new Set(records.map((r) => r.id));
  items.forEach((item, n) => {
    if (item?.source === 'official' && typeof item.id === 'string') {
      // 公式掲載の実体はカタログ側にあるため、既読だけを復元する
      if (item.read === true) user.read[item.id] = true;
      if (known.has(item.id) || item.read !== true || !item.url) return;
    }
    const { value, error } = validateRecord(item);
    if (error) throw new Error(`${n + 1}件目: ${error}`);
    const id = newId();
    user.custom.push({ id, ...value });
    if (item.read === true) user.read[id] = true;
  });
  reconcile(user, records);
  return user;
}

/* ---------- 電子版の目次から作品冒頭への直接リンクを作る ---------- */

export const isTocFile = (json) => json?.app === 'jump-index-toc';

const looseTitle = (s) => normalizeTitle(s).replace(/[^\p{L}\p{N}]/gu, '');

/**
 * 目次（作品名と開始ページ）を掲載レコードと照合し、{レコードID: 直接URL} を作る。
 * 作品名が一致したものだけを対象にし、ページ番号は推測しない。
 */
export function matchTocLinks(json, records) {
  if (!isTocFile(json) || !Array.isArray(json.issues)) throw new Error('目次ファイルの形式が正しくありません。');
  const byUrl = new Map();
  for (const r of records) {
    if (!byUrl.has(r.url)) byUrl.set(r.url, []);
    byUrl.get(r.url).push(r);
  }
  const links = {};
  const unmatched = [];
  let issueCount = 0;
  for (const { url, items } of json.issues) {
    if (!isOfficialUrl(url) || !Array.isArray(items)) throw new Error('目次ファイルに不正な号が含まれています。');
    const targets = url ? byUrl.get(url) : undefined;
    if (!targets) continue;
    issueCount++;
    const pages = new Map();
    for (const { title, startAt } of items) {
      if (typeof title !== 'string' || !Number.isInteger(startAt) || startAt < 0) throw new Error('目次ファイルに不正な項目が含まれています。');
      // 「作品名(巻頭カラー)」「作品名(モノクロ冒頭ページ)」のように分かれる場合は先頭を使う
      for (const key of new Set([looseTitle(title), looseTitle(title.normalize('NFKC').replace(/\s*\([^()]*\)\s*$/, ''))])) {
        if (key) pages.set(key, Math.min(startAt, pages.get(key) ?? Infinity));
      }
    }
    const used = new Set();
    // 同じ号に本編と番外編があるときは、本編にだけ割り当てる
    for (const r of [...targets].sort((a, b) => isExtra(a) - isExtra(b))) {
      const key = [r.title, ...(r.aliases ?? [])].map(looseTitle).find((k) => pages.has(k));
      if (!key || used.has(key)) { unmatched.push(r); continue; }
      used.add(key);
      links[r.id] = `${url}#mainPage-${pages.get(key)}`;
    }
  }
  return { links, unmatched, issueCount };
}

/* ---------- 公式目次からの更新 ---------- */

const PUB_TYPES = new Set(['regular', 'new', 'final', 'oneshot', 'special']);

/** 作品名から安定したIDを作る。以後は名称が変わっても別名照合でIDを維持する */
export function makeSeriesId(title, used) {
  const n = normalizeTitle(title);
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(n)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  const ascii = /^[\x20-\x7e]+$/.test(n) ? n.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
  let id = ascii || `s-${h.toString(36)}`;
  while (used.has(id)) id += '-x';
  return id;
}

/** 号の書誌（URL・発売日・休載告知）をカタログへ追加・補完する。掲載作品には触れない */
export function applyIssue(catalog, info) {
  const p = parseIssue(info.issueLabel);
  if (!p) throw new Error(`号数を解釈できません: ${info.issueLabel}`);
  const next = structuredClone(catalog);
  const issueId = `wj-${p.year}-${String(p.numbers[0]).padStart(2, '0')}`;
  let issue = next.issues.find((i) => i.issueId === issueId);
  if (!issue) {
    issue = { issueId, issueLabel: info.issueLabel, year: p.year, issueNumbers: p.numbers, releaseDate: '', magazineUrl: '', sourceUrl: '' };
    next.issues.push(issue);
  }
  Object.assign(issue, { releaseDate: info.releaseDate, magazineUrl: info.magazineUrl, hiatus: info.hiatus });
  next.issues.sort((a, b) => a.issueId.localeCompare(b.issueId));
  const errors = validateCatalog(next);
  if (errors.length) throw new Error(errors.join('\n'));
  return next;
}

/**
 * 利用者が指定した連載期間から手動レコードの候補を作る。
 * 公式の休載告知がある号と登録済みの号は除く。
 */
export function planRange(issues, title, fromLabel, toLabel, registeredKeys) {
  const at = (label) => issues.findIndex((i) => issueKey(i.issueLabel) === issueKey(label));
  const [from, to] = [at(fromLabel), at(toLabel)];
  if (from < 0 || to < 0) return { error: 'まとめて追加するときは、候補に出る掲載号から選んでください。' };
  if (from > to) return { error: '最後の号は、最初の号より後の号を選んでください。' };
  const plan = { add: [], hiatus: [], registered: 0 };
  for (const i of issues.slice(from, to + 1)) {
    if ((i.hiatus ?? []).some((h) => normalizeTitle(h) === normalizeTitle(title))) plan.hiatus.push(i.issueLabel);
    else if (registeredKeys.has(issueKey(i.issueLabel))) plan.registered++;
    else if (i.magazineUrl) plan.add.push({ title, chapter: '', issue: i.issueLabel, date: i.releaseDate, url: i.magazineUrl, direct: '' });
  }
  return plan;
}

/**
 * 取得した1号分の目次をカタログへ統合する（元のカタログは変更しない）。
 * toc: {issueLabel, releaseDate, magazineUrl, sourceUrl, items:[{title, chapter?, type?}]}
 */
export function applyToc(catalog, toc, { minItems = 10 } = {}) {
  const p = parseIssue(toc.issueLabel);
  if (!p) throw new Error(`号数を解釈できません: ${toc.issueLabel}`);
  if (toc.releaseDate && !isDate(toc.releaseDate)) throw new Error(`発売日が不正です: ${toc.releaseDate}`);
  if (toc.magazineUrl && !isOfficialUrl(toc.magazineUrl)) throw new Error(`公式URLが不正です: ${toc.magazineUrl}`);
  if (toc.items.length < minItems) throw new Error(`目次が不完全な可能性があります（${toc.items.length}作品）`);

  const next = structuredClone(catalog);
  const issueId = `wj-${p.year}-${String(p.numbers[0]).padStart(2, '0')}`;
  let issue = next.issues.find((i) => i.issueId === issueId);
  if (!issue) {
    issue = { issueId, issueLabel: toc.issueLabel, year: p.year, issueNumbers: p.numbers, releaseDate: '', magazineUrl: '', sourceUrl: '' };
    next.issues.push(issue);
  }
  for (const k of ['releaseDate', 'magazineUrl', 'sourceUrl']) if (toc[k]) issue[k] = toc[k];

  issue.tocComplete = true;

  const names = new Map();
  for (const s of next.series) for (const t of [s.title, ...s.aliases]) names.set(normalizeTitle(t), s);
  const used = new Set(next.series.map((s) => s.seriesId));
  const added = [];
  const counts = new Map();
  for (const item of toc.items) {
    const title = item.title.trim();
    if (!title) throw new Error('作品名が空の項目があります');
    let s = names.get(normalizeTitle(title));
    if (!s) {
      s = { seriesId: makeSeriesId(title, used), title, aliases: [] };
      used.add(s.seriesId);
      next.series.push(s);
      names.set(normalizeTitle(title), s);
    }
    const n = (counts.get(s.seriesId) ?? 0) + 1;
    counts.set(s.seriesId, n);
    // 同じ号に同一作品が複数話載る例外は連番で区別する
    const entryId = `${s.seriesId}-${p.year}-${String(p.numbers[0]).padStart(2, '0')}${n > 1 ? `-${n}` : ''}`;
    const type = PUB_TYPES.has(item.type) ? item.type : 'regular';
    const old = next.entries.find((e) => e.entryId === entryId);
    if (old) {
      if (!old.chapter && item.chapter) old.chapter = item.chapter;
      if (old.publicationType === 'regular') old.publicationType = type;
      continue;
    }
    next.entries.push({ entryId, seriesId: s.seriesId, issueId, chapter: item.chapter ?? '', directUrl: null, publicationType: type });
    added.push(entryId);
  }
  next.issues.sort((a, b) => a.issueId.localeCompare(b.issueId));
  const errors = validateCatalog(next);
  if (errors.length) throw new Error(errors.join('\n'));
  return { catalog: next, added };
}

/**
 * 非公式の号別データで補完する。公式目次がある号には話数だけを足し、作品は増やさない。
 * 公式目次がない号は掲載作品ごと登録する。
 */
export function applyDetails(catalog, detail, opts) {
  const find = (c) => c.issues.find((i) => issueKey(i.issueLabel) === issueKey(detail.issueLabel));
  const issue = find(catalog);
  if (!issue) throw new Error(`号が未登録です: ${detail.issueLabel}`);
  const conflict = detail.items.find((x) => !isExtra(x) && (issue.hiatus ?? []).some((h) => normalizeTitle(h) === normalizeTitle(x.title)));
  if (conflict) throw new Error(`公式の休載告知と矛盾しています: ${detail.issueLabel} ${conflict.title}`);

  let next;
  let added = [];
  if (issue.tocComplete) {
    next = structuredClone(catalog);
    const titles = new Map(next.series.map((s) => [s.seriesId, [s.title, ...s.aliases].map(normalizeTitle)]));
    const rest = [...detail.items];
    for (const e of next.entries.filter((x) => x.issueId === issue.issueId)) {
      const n = rest.findIndex((x) => titles.get(e.seriesId).includes(normalizeTitle(x.title)));
      if (n < 0) continue;
      const [x] = rest.splice(n, 1);
      if (!e.chapter) e.chapter = x.chapter;
      if (e.publicationType === 'regular') e.publicationType = x.type;
    }
  } else {
    ({ catalog: next, added } = applyToc(catalog, { ...detail, issueLabel: issue.issueLabel }, opts));
  }
  find(next).detailUrl = detail.sourceUrl;
  return { catalog: next, added };
}
