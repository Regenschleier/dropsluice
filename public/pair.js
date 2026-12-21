/* 配对页：电脑本机显示二维码；手机扫进来则只需输 5 位码（像 Steam 手机令牌，每 30 秒换一次）。 */
(() => {
  const $ = (id) => document.getElementById(id);
  const msg = $('msg');
  const codeInput = $('code');
  const nameInput = $('name');
  const qrBox = $('qrBox');
  const qrImg = $('qr');
  const codeText = $('codeText');

  function guessName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) {
      const m = ua.match(/Android[^;]*;\s*([^)]+?)(?:\s+Build|\))/);
      return (m?.[1] || 'Android 手机').trim().slice(0, 32);
    }
    if (/Windows/.test(ua)) return '电脑上的浏览器';
    if (/Macintosh/.test(ua)) return 'Mac';
    return '浏览器';
  }

  /** App 提供的原生桥（浏览器里没有，全部 try 兜底）。 */
  function bridge(name, ...args) {
    try {
      const b = window.DropSluiceNative;
      if (b && typeof b[name] === 'function') return b[name](...args);
    } catch { /* 浏览器或老版本 App，忽略 */ }
    return '';
  }

  /** 新设备的默认名：App 里取手机型号；浏览器退回 UA 里的设备名。 */
  function defaultDeviceName() {
    const model = bridge('deviceModel');
    return (model && String(model).trim()) || guessName();
  }

  /** 这台手机上次改过的名字（App 里存一份，浏览器退回 localStorage）。 */
  function savedDeviceName() {
    try {
      const fromApp = bridge('savedDeviceName');
      if (fromApp && String(fromApp).trim()) return String(fromApp).trim().slice(0, 32);
    } catch { /* ignore */ }
    try {
      const fromStorage = localStorage.getItem('ds.deviceName');
      if (fromStorage && fromStorage.trim()) return fromStorage.trim().slice(0, 32);
    } catch { /* ignore */ }
    return '';
  }

  function setMsg(text, ok) {
    msg.textContent = text;
    msg.className = `msg ${ok ? 'ok' : 'err'}`;
  }

  async function submit() {
    const code = codeInput.value.trim().toUpperCase();
    if (!/^[0-9A-Z]{5}$/.test(code)) {
      setMsg('请输入 5 位配对码（字母和数字）', false);
      return;
    }
    const def = defaultDeviceName();
    const typed = nameInput.value.trim();
    const name = (typed || def).slice(0, 32);
    $('go').disabled = true;
    setMsg('正在连接…', true);
    try {
      const res = await fetch('/api/pair', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          name,
          defaultName: def,
          deviceKey: (typeof bridge === 'function' ? String(bridge('deviceKey') || '') : '') || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.message || '配对失败', false);
        $('go').disabled = false;
        return;
      }
      // 记住用户改过的名字（= 和默认设备名不一样才记）；没改过就清掉，让下次还用设备名
      try {
        if (typed && typed !== def) {
          bridge('saveDeviceName', typed);
          localStorage.setItem('ds.deviceName', typed);
        } else {
          bridge('saveDeviceName', '');
          localStorage.removeItem('ds.deviceName');
        }
      } catch { /* ignore */ }
      setMsg('连接成功，正在进入…', true);
      location.href = '/';
    } catch (err) {
      setMsg(`网络错误：${err.message}`, false);
      $('go').disabled = false;
    }
  }

  $('go').onclick = submit;
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 5);
    if (codeInput.value.length === 5) submit();
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });

  (async () => {
    const def = defaultDeviceName();
    nameInput.value = savedDeviceName() || def;
    nameInput.placeholder = `例如 ${def}`;
    const fromUrl = new URLSearchParams(location.search).get('c');
    if (fromUrl) {
      codeInput.value = fromUrl.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 5);
      submit();
      return;
    }
    // 只有在电脑本机（127.0.0.1）打开时，服务端才允许取二维码；码每 30 秒换一次，这里每秒对一下
    try {
      const res = await fetch('/api/pairing', { credentials: 'same-origin' });
      if (!res.ok) return;
      const info = await res.json();
      if (!info.open) {
        setMsg('电脑那边的配对窗口没打开：请重新运行 DropSluice 或点"重新配对"。', false);
        return;
      }
      let shown = '';
      qrBox.classList.remove('hidden');
      const show = (it) => {
        const code = String(it.code || '').toUpperCase();
        if (code === shown) return;
        shown = code;
        qrImg.src = `/qr.svg?t=${encodeURIComponent(code)}`;
        codeText.textContent = code || '-----';
      };
      show(info);
      const refresh = async () => {
        try {
          const r = await fetch('/api/pairing', { credentials: 'same-origin', cache: 'no-store' });
          if (!r.ok) return;
          const it = await r.json();
          if (!it.open) {
            qrBox.classList.add('hidden');
            setMsg('配对窗口已关闭：请在电脑上重新点"换一个配对码"。', false);
            clearInterval(timer);
            return;
          }
          show(it);
        } catch { /* ignore */ }
      };
      const timer = setInterval(refresh, 1000);
    } catch {
      /* 手机端会 403，正常 */
    }
  })();
})();
