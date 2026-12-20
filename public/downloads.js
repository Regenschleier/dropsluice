/* 下载页：正在下载 + 手机里已下载的文件 + 这台电脑的传输记录 */
(() => {
  const $ = (id) => document.getElementById(id);
  const bridge = window.DropSluiceNative || null;

  function fmtBytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
  }

  function fmtSpeed(bps) {
    if (!bps) return '—';
    return `${fmtBytes(bps)}/s`;
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const KIND = { download: '下载', upload: '上传', zip: '打包下载' };

  function row(name, sub, onClick, actions) {
    const li = document.createElement('li');
    li.className = 'row';
    const left = document.createElement('div');
    left.className = 'row-main';
    const t = document.createElement('div');
    t.className = 'row-name';
    t.textContent = name;
    const s = document.createElement('div');
    s.className = 'row-sub';
    s.textContent = sub;
    left.append(t, s);
    li.append(left);
    if (onClick) {
      li.style.cursor = 'pointer';
      li.addEventListener('click', onClick);
    }
    if (actions && actions.length) {
      const box = document.createElement('div');
      box.className = 'row-actions';
      for (const a of actions) {
        const b = document.createElement('button');
        b.className = 'mini';
        b.textContent = a.label;
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          a.run();
        });
        box.append(b);
      }
      li.append(box);
    }
    return li;
  }

  /* ---------- 正在下载 ---------- */
  async function pollActive() {
    let data;
    try {
      const r = await fetch('/api/transfers', { cache: 'no-store' });
      if (!r.ok) return;
      data = await r.json();
    } catch {
      return;
    }
    const list = (data.transfers || []).filter((t) => !t.done);
    const box = $('active');
    box.textContent = '';
    $('activeEmpty').classList.toggle('hidden', list.length > 0);
    for (const t of list) {
      const pct = t.total ? Math.round((t.bytes / t.total) * 100) : null;
      const sub = `${KIND[t.kind] || t.kind} · ${fmtBytes(t.bytes)}${t.total ? ` / ${fmtBytes(t.total)}` : ''}` +
        `${pct === null ? '' : ` · ${pct}%`} · ${fmtSpeed(t.speed)}`;
      box.append(row(t.name, sub));
    }
  }

  /* ---------- 手机里已下载的文件 ---------- */
  let localItems = [];
  let localQuery = '';
  let onlyZip = false;
  const selected = new Set();

  function loadLocal() {
    if (!bridge || typeof bridge.listDownloads !== 'function') {
      localItems = [];
      return;
    }
    try {
      const arr = JSON.parse(bridge.listDownloads() || '[]');
      localItems = Array.isArray(arr) ? arr : [];
    } catch {
      localItems = [];
    }
    // 已经不在列表里的选中项清掉
    for (const id of [...selected]) {
      if (!localItems.some((it) => String(it.id) === String(id))) selected.delete(id);
    }
  }

  function filteredLocal() {
    const q = localQuery.trim().toLowerCase();
    return localItems.filter((it) => {
      if (onlyZip && !/\.zip$/i.test(it.name || '')) return false;
      if (q && !String(it.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function askDelete(ids, names) {
    if (!ids.length) return;
    const label = ids.length <= 3 ? names.join('、') : `${names.slice(0, 3).join('、')} 等 ${ids.length} 个`;
    if (!confirm(`从手机里删掉这 ${ids.length} 个文件？\n${label}\n\n删掉后手机上就没有了，电脑里的文件不受影响。`)) return;
    let n = 0;
    if (ids.length === 1 && typeof bridge.deleteDownload === 'function') {
      n = bridge.deleteDownload(ids[0]) ? 1 : 0;
    } else if (typeof bridge.deleteDownloads === 'function') {
      n = bridge.deleteDownloads(ids.join(',')) || 0;
    }
    ids.forEach((id) => selected.delete(String(id)));
    if (n === 0) alert('没删掉：可能文件已经不在手机里了。');
    else alert(`已删除 ${n} 个文件。`);
    renderLocal();
  }

  function renderSelection() {
    const bar = $('cancelSelect');
    if (!bar) return;
    const n = selected.size;
    bar.classList.toggle('hidden', n === 0);
    if (n > 0 && $('selInfo')) $('selInfo').textContent = `已选 ${n} 个`;
  }

  function renderLocal() {
    const box = $('local');
    const tools = $('localTools');
    box.textContent = '';
    if (!bridge || typeof bridge.listDownloads !== 'function') {
      $('localEmpty').classList.add('hidden');
      $('openFolder').classList.add('hidden');
      if (tools) tools.classList.add('hidden');
      $('localHint').classList.remove('hidden');
      $('localHint').textContent = '这一栏只有 DropSluice App 里才看得到（手机浏览器打不开网页版）。在 App 里能看到下过的文件，点一下就打开。';
      return;
    }
    loadLocal();
    if (tools) tools.classList.remove('hidden');

    const zipItems = localItems.filter((it) => /\.zip$/i.test(it.name || ''));
    const total = localItems.reduce((s, it) => s + (Number(it.size) || 0), 0);
    if ($('localSummary')) {
      const z = zipItems.length ? ` · 压缩包 ${zipItems.length} 个（${fmtBytes(zipItems.reduce((s, it) => s + (Number(it.size) || 0), 0))}）` : '';
      $('localSummary').textContent = localItems.length
        ? `共 ${localItems.length} 个 · ${fmtBytes(total)}${z} · 位置：手机 › 下载`
        : '还没下过文件';
    }
    if ($('cleanZips')) $('cleanZips').classList.toggle('hidden', zipItems.length === 0);
    if ($('onlyZip')) $('onlyZip').classList.toggle('on', onlyZip);

    const list = filteredLocal();
    $('localEmpty').classList.toggle('hidden', list.length > 0);
    $('localEmpty').textContent = localItems.length > 0 && list.length === 0
      ? (localQuery.trim() ? '没有名字里带这个字眼的已下载文件' : '没有压缩包（压缩包是打包下载的 .zip 文件）')
      : '还没下过文件';

    for (const it of list) {
      const isZip = /\.zip$/i.test(it.name || '');
      const idStr = String(it.id);
      const li = document.createElement('li');
      li.className = 'row';

      if (typeof bridge.deleteDownload === 'function') {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'selbox';
        cb.checked = selected.has(idStr);
        cb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (cb.checked) selected.add(idStr);
          else selected.delete(idStr);
          renderSelection();
        });
        li.append(cb);
      }

      const left = document.createElement('div');
      left.className = 'row-main';
      left.style.cursor = 'pointer';
      const t = document.createElement('div');
      t.className = 'row-name';
      t.textContent = it.name;
      const s = document.createElement('div');
      s.className = 'row-sub';
      s.textContent = `${fmtBytes(it.size)} · ${fmtTime(it.at)} · 手机 › 下载${isZip ? ' · 压缩包' : ''}`;
      left.append(t, s);
      left.addEventListener('click', () => {
        const ok = bridge.openDownload(it.id);
        if (!ok) alert('打不开这个文件：可能已经被删掉了，或者手机上没有能打开它的应用。');
      });
      li.append(left);

      const actions = [];
      if (isZip && typeof bridge.unzipDownload === 'function') {
        actions.push({
          label: '解压',
          run: () => {
            let res;
            try {
              res = JSON.parse(bridge.unzipDownload(it.id) || '{}');
            } catch {
              res = { ok: false, error: 'parse' };
            }
            if (res && res.ok) {
              const where = res.dir || '下载/解压';
              const imgs = res.images || 0;
              const tail = imgs > 0 ? `\n\n其中 ${imgs} 张图片已经放进相册（${res.album || '相册/DropSluice'}）。` : '';
              const del = typeof bridge.deleteDownload === 'function'
                ? confirm(`解压好了：${where}（${res.count || 0} 个文件）${tail}\n\n要删掉这个 zip 包吗？（删了省空间，电脑里不受影响）`)
                : false;
              if (del && bridge.deleteDownload(it.id)) {
                selected.delete(idStr);
                alert('已删掉这个 zip 包。');
                renderLocal();
                return;
              }
              if (confirm('要现在打开「下载」目录去找解压出来的文件吗？')) {
                if (typeof bridge.openDownloadFolder === 'function') bridge.openDownloadFolder(it.id);
              }
            } else {
              alert(`解压失败：${(res && res.error) || '未知原因'}\n\n如果是加密压缩包，或者文件已经不在了，就换个方式打开吧。`);
            }
          },
        });
      }
      if (typeof bridge.openDownloadFolder === 'function') {
        actions.push({
          label: '下载目录',
          run: () => bridge.openDownloadFolder(it.id),
        });
      }
      if (typeof bridge.deleteDownload === 'function') {
        actions.push({
          label: '删除',
          run: () => askDelete([it.id], [it.name]),
        });
      }
      if (actions.length) {
        const boxEl = document.createElement('div');
        boxEl.className = 'row-actions';
        for (const a of actions) {
          const b = document.createElement('button');
          b.className = 'mini';
          b.textContent = a.label;
          b.addEventListener('click', (ev) => { ev.stopPropagation(); a.run(); });
          boxEl.append(b);
        }
        li.append(boxEl);
      }
      box.append(li);
    }
    renderSelection();
  }

  if ($('localSearch')) {
    $('localSearch').addEventListener('input', () => {
      localQuery = $('localSearch').value || '';
      renderLocal();
    });
  }
  if ($('onlyZip')) {
    $('onlyZip').addEventListener('click', () => {
      onlyZip = !onlyZip;
      renderLocal();
    });
  }
  if ($('cleanZips')) {
    $('cleanZips').addEventListener('click', () => {
      const zips = localItems.filter((it) => /\.zip$/i.test(it.name || ''));
      if (!zips.length) return;
      askDelete(zips.map((z) => z.id), zips.map((z) => z.name));
    });
  }
  if ($('delSel')) {
    $('delSel').addEventListener('click', () => {
      const ids = [...selected];
      const names = localItems.filter((it) => selected.has(String(it.id))).map((it) => it.name);
      if (ids.length) askDelete(ids, names);
    });
  }
  if ($('cancelSel')) {
    $('cancelSel').addEventListener('click', () => {
      selected.clear();
      renderLocal();
    });
  }

  /* ---------- 传输记录 ---------- */
  async function loadHistory() {
    let data;
    try {
      const r = await fetch('/api/history', { cache: 'no-store' });
      if (!r.ok) return;
      data = await r.json();
    } catch {
      return;
    }
    const list = data.history || [];
    const box = $('history');
    box.textContent = '';
    $('historyEmpty').classList.toggle('hidden', list.length > 0);
    for (const h of list) {
      const sub = `${KIND[h.kind] || h.kind} · ${fmtBytes(h.bytes)}` +
        `${h.total && h.total > h.bytes ? ` / ${fmtBytes(h.total)}` : ''}` +
        ` · ${fmtTime(h.startedAt)}${h.ok ? '' : ' · 失败'}`;
      box.append(row(h.name, sub));
    }
  }

  $('refresh').addEventListener('click', async () => {
    const btn = $('refresh');
    if (btn.classList.contains('spin')) return;
    btn.classList.add('spin');
    const started = Date.now();
    try {
      pollActive();
      renderLocal();
      await loadHistory();
    } finally {
      const rest = 450 - (Date.now() - started);
      if (rest > 0) await new Promise((r) => setTimeout(r, rest));
      btn.classList.remove('spin');
    }
  });

  $('openFolder').addEventListener('click', () => {
    if (bridge && typeof bridge.openDownloadsFolder === 'function') bridge.openDownloadsFolder();
  });

  pollActive();
  setInterval(pollActive, 900);
  renderLocal();
  loadHistory();
})();
