/**
 * 少年ジャンプ＋を開いた利用者自身のブラウザで動かす、目次の収集処理。
 * この関数の文字列をコンソールに貼って使うため、外側の変数や import は参照しない。
 * 取り出すのは目次の作品名と開始ページだけで、画像・本文・ログイン情報は扱わない。
 */
export async function collectToc(urls, wait = 1000) {
  if (location.hostname !== 'shonenjumpplus.com') {
    alert('少年ジャンプ＋（shonenjumpplus.com）を開いたタブで実行してください。');
    return;
  }
  const issues = [];
  let empty = 0;
  let failed = 0;
  for (const [n, url] of urls.entries()) {
    try {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const page = new DOMParser().parseFromString(await res.text(), 'text/html');
      const toc = JSON.parse(page.querySelector('#episode-json').dataset.value).readableProduct.toc;
      failed = 0;
      if (toc?.items?.length) issues.push({ url, items: toc.items.map(({ title, startAt }) => ({ title, startAt })) });
      else empty++;
      console.log(`${n + 1}/${urls.length} ${toc?.title ?? '目次なし（未購入・未ログイン）'}`);
    } catch (e) {
      failed++;
      console.warn(`${n + 1}/${urls.length} 取得失敗 ${e.message}`);
      // 相手側が拒否・停止しているときは続けない
      if (failed === 3) { console.warn('失敗が続いたため中断します。'); break; }
    }
    if (n === 9 && !issues.length && !confirm('最初の10号で目次を取得できませんでした。ログイン状態を確認してください。このまま続けますか？')) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  if (!issues.length) {
    alert('目次を取得できませんでした。購読中のアカウントでログインしているか確認してください。');
    return;
  }
  const blob = new Blob([JSON.stringify({ app: 'jump-index-toc', version: 1, issues })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'jump-index-toc.json';
  a.click();
  alert(`${issues.length}号分の目次を保存しました（目次なし：${empty}号）。JUMP INDEX で読み込んでください。`);
}
