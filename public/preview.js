// 文件预览页：图片、PDF、纯文本直接渲染；Office 与其它格式给下载入口。
const $ = (id) => document.getElementById(id);
const body = $('body');
const nameEl = $('name');
const subEl = $('sub');
const dlEl = $('download');
const backEl = $('back');

const qs = new URLSearchParams(location.search);
const target = qs.get('path') || '';

function fmtSize(n) {
  if (!n || n < 0) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

function downloadUrl(p) {
  return `/api/download?path=${encodeURIComponent(p)}`;
}

function note(html) {
  body.innerHTML = `<div class="pv-note">${html}</div>`;
}

function actions(p) {
  return `<div class="pv-actions">
      <a class="btn primary" href="${downloadUrl(p)}">下载这个文件</a>
      <button class="btn" id="backTo">回到列表</button>
    </div>`;
}

function wireBackToList() {
  const b = $('backTo');
  if (b) b.onclick = () => history.back();
}

function enableZoom(wrap, img) {
  const MAX = 5;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let startDist = 0;
  let startScale = 1;
  let startMid = { x: 0, y: 0 };
  let startTx = 0;
  let startTy = 0;
  let startPt = null;
  let moved = 0;
  let lastTapAt = 0;
  let lastTapPos = { x: 0, y: 0 };

  const size = () => ({ w: img.clientWidth || 1, h: img.clientHeight || 1 });

  function clamp() {
    const { w, h } = size();
    const maxX = Math.max(0, (w * scale - w) / 2);
    const maxY = Math.max(0, (h * scale - h) / 2);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  }

  function apply(smooth) {
    img.style.transition = smooth ? 'transform .18s ease-out' : 'none';
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    wrap.style.touchAction = scale > 1.01 ? 'none' : 'pan-y';
  }

  function reset() {
    scale = 1;
    tx = 0;
    ty = 0;
    apply(true);
  }

  function toggleAt(x, y) {
    if (scale > 1.01) { reset(); return; }
    const rect = img.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    scale = 2.5;
    tx = (cx - x) * (scale - 1);
    ty = (cy - y) * (scale - 1);
    clamp();
    apply(true);
  }

  wrap.addEventListener('touchstart', (e) => {
    moved = 0;
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      startScale = scale;
      startMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      startTx = tx;
      startTy = ty;
    } else if (e.touches.length === 1) {
      startPt = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx, ty };
    }
  }, { passive: true });

  wrap.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && startDist) {
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      const next = Math.min(MAX, Math.max(1, startScale * (d / startDist)));
      const mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      const k = scale ? next / startScale : 1;
      tx = startTx * k + (mid.x - startMid.x);
      ty = startTy * k + (mid.y - startMid.y);
      scale = next;
      clamp();
      apply(false);
      e.preventDefault();
    } else if (e.touches.length === 1 && startPt) {
      const t = e.touches[0];
      const dx = t.clientX - startPt.x;
      const dy = t.clientY - startPt.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      if (scale > 1.01) {
        tx = startPt.tx + dx;
        ty = startPt.ty + dy;
        clamp();
        apply(false);
        e.preventDefault();
      }
    }
  }, { passive: false });

  wrap.addEventListener('touchend', (e) => {
    if (e.touches.length > 0) return;
    const t = e.changedTouches[0];
    if (moved < 8) {
      const now = Date.now();
      if (now - lastTapAt < 320 && Math.hypot(t.clientX - lastTapPos.x, t.clientY - lastTapPos.y) < 48) {
        toggleAt(t.clientX, t.clientY);
        lastTapAt = 0;
      } else {
        lastTapAt = now;
        lastTapPos = { x: t.clientX, y: t.clientY };
      }
    }
    startPt = null;
    startDist = 0;
    if (scale < 1.05) reset();
  });

  wrap.addEventListener('dblclick', (e) => toggleAt(e.clientX, e.clientY));

  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    const next = Math.min(MAX, Math.max(1, scale * (e.deltaY < 0 ? 1.12 : 0.89)));
    if (next < 1.05) { reset(); return; }
    scale = next;
    clamp();
    apply(false);
  }, { passive: false });

  function zoomBy(factor) {
    const rect = img.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const next = Math.min(MAX, Math.max(1, scale * factor));
    if (next < 1.05) { reset(); return; }
    tx = tx * (next / scale);
    ty = ty * (next / scale);
    scale = next;
    clamp();
    apply(true);
  }

  return { zoomBy, reset, toggleAt };
}

async function showImage(info) {
  const wrap = document.createElement('div');
  wrap.className = 'pv-img-wrap';
  const img = document.createElement('img');
  img.className = 'pv-img';
  img.alt = info.name;
  img.src = `/api/download?path=${encodeURIComponent(info.path)}&inline=1`;
  img.onerror = () => note(`<span class="big">🖼️</span><b>这张图打不开</b><br>可能是格式手机浏览器不支持（例如 HEIC），可以下载后用相册看。${actions(info.path)}`) || wireBackToList();
  wrap.appendChild(img);
  const tip = document.createElement('div');
  tip.className = 'pv-zoom-tip';
  tip.textContent = '双指捏合或双击放大，拖动看细节';
  wrap.appendChild(tip);
  const zoom = enableZoom(wrap, img);
  const bar = document.createElement('div');
  bar.className = 'pv-zoom-bar';
  const mk = (label, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = label;
    b.title = title;
    b.onclick = fn;
    bar.appendChild(b);
    return b;
  };
  mk('＋', '放大', () => zoom.zoomBy(1.6));
  mk('－', '缩小', () => zoom.zoomBy(1 / 1.6));
  mk('复位', '恢复原始大小', () => zoom.reset());
  wrap.appendChild(bar);
  body.replaceChildren(wrap);
  setTimeout(() => { tip.style.opacity = '0'; }, 3200);
}

async function showText(info) {
  const res = await fetch(`/api/download?path=${encodeURIComponent(info.path)}&inline=1`, { headers: { Range: 'bytes=0-204799' } });
  const text = await res.text();
  const pre = document.createElement('pre');
  pre.className = 'pv-pre';
  pre.textContent = text.length >= 204800 ? text + '\n\n—— 只显示前 200 KB ——' : text;
  body.replaceChildren(pre);
}

async function showPdf(info, url) {
  const hint = document.createElement('div');
  hint.className = 'pv-progress';
  hint.textContent = '正在载入 PDF…';
  body.replaceChildren(hint);

  let pdfjsLib;
  try {
    pdfjsLib = await import('/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  } catch (err) {
    note(`<span class="big">📄</span><b>PDF 渲染器没加载起来</b><br>${err.message}${actions(info.path)}`);
    wireBackToList();
    return;
  }

  try {
    const doc = await pdfjsLib.getDocument({ url, withCredentials: true }).promise;
    subEl.textContent = ` · ${doc.numPages} 页`;
    const pages = document.createElement('div');
    body.replaceChildren(pages);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const cssWidth = Math.min(window.innerWidth - 16, base.width);
      const scale = (cssWidth / base.width) * dpr;
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-page';
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = `${Math.floor(cssWidth)}px`;
      pages.appendChild(canvas);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
  } catch (err) {
    note(`<span class="big">📄</span><b>这个 PDF 打不开</b><br>${err.message}<br>可能加了密码，或者文件损坏。${actions(info.path)}`);
    wireBackToList();
  }
}

async function showOffice(info) {
  note(`<span class="big">📄</span><b>Office 文件先下载再看</b><br>
    手机里的 WPS / Office 打开最稳（${info.name}）。<br>
    电脑上装了 Word / Excel 的，可以让我做「转成 PDF 再看」这条路。${actions(info.path)}`);
  wireBackToList();
}

async function showOther(info) {
  note(`<span class="big">📦</span><b>这个格式不预览</b><br>${info.name}${actions(info.path)}`);
  wireBackToList();
}

async function main() {
  if (!target) {
    note('没带文件路径。');
    return;
  }
  dlEl.href = downloadUrl(target);
  backEl.href = '/';

  let info;
  try {
    const res = await fetch(`/api/preview-info?path=${encodeURIComponent(target)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    info = await res.json();
  } catch (err) {
    note(`<span class="big">⚠️</span><b>读不到这个文件</b><br>${err.message}`);
    return;
  }

  nameEl.textContent = info.name;
  document.title = `DropSluice · ${info.name}`;
  if (info.isDirectory) {
    note('这是个文件夹，回到列表里点「打包下载」。');
    return;
  }
  subEl.textContent = ` · ${fmtSize(info.size)}`;

  const inlineUrl = `/api/download?path=${encodeURIComponent(info.path)}&inline=1`;
  if (info.kind === 'image') return showImage(info);
  if (info.kind === 'pdf') return showPdf(info, inlineUrl);
  if (info.kind === 'text') return showText(info);
  if (info.kind === 'office') return showOffice(info);
  return showOther(info);
}

main();
