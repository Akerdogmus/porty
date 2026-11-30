'use strict';

(function () {
  const st = { focus: '', scope: 'all' };
  let root = null;

  const SLOT = 76;
  const NODE_H = 60;
  const HEAD = 32;

  function layerTitle(i, L) {
    if (L === 1) return 'Süreçler';
    if (i === 0) return 'İstemciler';
    if (i === L - 1) return 'Hedef servisler';
    return 'Servisler';
  }

  function layout(graph) {
    const L = Math.max(1, graph.layers);
    const w = L === 1 ? 30 : Math.min(22, 92 / L);
    const left = (i) => (L === 1 ? 35 : (i * (100 - w)) / (L - 1));
    const cols = Array.from({ length: L }, () => []);
    graph.nodes.forEach((n) => cols[Math.min(n.layer, L - 1)].push(n));
    const maxK = Math.max(1, ...cols.map((c) => c.length));
    const H = maxK * SLOT;
    const pos = new Map();
    cols.forEach((c, i) => {
      const off = ((maxK - c.length) * SLOT) / 2;
      c.forEach((n, j) => pos.set(n.id, { layer: i, left: left(i), top: off + j * SLOT, w }));
    });
    return { L, w, left, cols, maxK, H, pos };
  }

  function mapHtml(graph) {
    if (!graph.nodes.length) {
      return `<div class="empty"><b>Yerel servisler arasında bağlantı yok</b><span>Bir geliştirme sunucusu ya da veritabanı istemcisi açtığında burada görünür.</span></div>`;
    }
    const g = layout(graph);
    const f = st.focus;
    const touching = new Set();
    graph.edges.forEach((e) => { if (e.from === f) touching.add(e.to); if (e.to === f) touching.add(e.from); });

    const heads = Array.from({ length: g.L }, (_, i) => `<div class="colhead" style="left:${g.left(i)}%;width:${g.w}%">${layerTitle(i, g.L)}</div>`).join('');
    const edges = graph.edges
      .map((e) => {
        const a = g.pos.get(e.from), b = g.pos.get(e.to);
        if (!a || !b || a.layer === b.layer) return '';
        const x1 = (a.left + a.w) * 10, x2 = b.left * 10;
        const y1 = a.top + NODE_H / 2, y2 = b.top + NODE_H / 2;
        const xm = (x1 + x2) / 2;
        const hot = f && (e.from === f || e.to === f);
        return `<path class="edge" d="M${x1},${y1} C${xm},${y1} ${xm},${y2} ${x2},${y2}" stroke="${hot ? '#B7F04A' : '#4A5764'}" stroke-width="${(1.5 + Math.min(e.count, 6) * 1.2).toFixed(1)}" stroke-opacity="${f ? (hot ? 1 : 0.25) : 0.8}"></path>`;
      })
      .join('');
    const nodes = graph.nodes
      .map((n) => {
        const p = g.pos.get(n.id);
        if (!p) return '';
        const on = f === n.id;
        const dim = f && !on && !touching.has(n.id);
        const port = n.ports.length ? ':' + n.ports[0] + (n.ports.length > 1 ? ` +${n.ports.length - 1}` : '') : '';
        const sub = n.idle ? 'Boşta · bağlantı almıyor' : `${n.kind}${n.count ? ' · ' + n.count + ' bağlantı' : ''}`;
        return `<button class="node ${on ? 'on' : ''} ${dim ? 'dim' : ''}" data-a="focus" data-id="${esc(n.id)}" aria-pressed="${on}" style="top:${HEAD + p.top}px;left:${p.left}%;width:${p.w}%"><span class="t"><b class="ell">${esc(n.name)}</b><span>${esc(port)}</span></span><span class="s ${n.idle ? 'idle' : ''} ell">${esc(sub)}</span></button>`;
      })
      .join('');
    return `<div class="mapscroll"><div class="map" style="height:${HEAD + g.H}px">${heads}<svg viewBox="0 0 1000 ${g.H}" preserveAspectRatio="none" aria-hidden="true" style="height:${g.H}px">${edges}</svg>${nodes}</div></div>`;
  }

  const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);

  function nodeId(pid, app, listenerPids) {
    return pid != null && listenerPids.has(pid) ? 'p' + pid : 'n:' + app;
  }

  function rowsHtml(m) {
    const listenerPids = new Set(m.ports.filter((p) => p.proto === 'TCP').map((p) => p.pid));
    const f = st.focus;
    const list = m.connections.filter((c) => {
      if (st.scope === 'local' && c.ext) return false;
      if (st.scope === 'ext' && !c.ext) return false;
      if (f) {
        const a = c.fromPid != null ? nodeId(c.fromPid, c.fromApp, listenerPids) : null;
        const b = c.toPid != null ? nodeId(c.toPid, c.toApp, listenerPids) : null;
        if (a !== f && b !== f) return false;
      }
      return true;
    });
    const shown = list.slice(0, 300);
    const body = shown
      .map((c) => `<div class="crow">
<span class="col"><span class="ell" style="font-weight:500">${esc(c.fromApp)}</span><span class="mono sub ell" style="font-size:11px">${esc(c.fromAddr)}</span></span>
<span class="col"><span class="ell">${esc(c.toApp)}${c.ext ? ` <span class="sub">· ${isPrivate(c.toApp) ? 'LAN' : 'dış'}</span>` : ''}</span><span class="mono sub ell" style="font-size:11px">${esc(c.toAddr)}</span></span>
<span><span class="st ${c.state === 'Established' ? 'est' : 'cw'}">${c.state === 'Established' ? 'ESTABLISHED' : 'CLOSE_WAIT'}</span></span>
<span class="sub">${c.dir === 'in' ? 'Gelen' : 'Giden'}</span></div>`)
      .join('');
    return { count: list.length, html: body || `<div class="empty"><span>Bu filtreyle eşleşen bağlantı yok.</span></div>`, more: list.length - shown.length };
  }

  const view = {
    title: 'Bağlantılar',

    html() {
      return `
<div class="head"><div><h1>Bağlantılar</h1><p>Kim kime bağlı? Bir kutuya tıkla, yalnızca onun bağlantıları öne çıksın.</p></div>
  <span style="display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--text2)" id="livebadge"></span></div>
<div id="err"></div>
<section class="card mapcard" aria-label="Servis haritası">
  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:baseline"><h2 style="font-size:14px;font-weight:600">Servis haritası</h2><span class="sub" id="maphint"></span></div>
  <div id="map"></div>
</section>
<section class="card" aria-label="Aktif bağlantılar" style="overflow:hidden">
  <div class="chead"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h2 style="font-size:14px;font-weight:600" id="ctitle"></h2><span id="focuschip"></span></div>
    <div role="group" aria-label="Kapsam" id="scope" style="display:flex;gap:8px"></div></div>
  <div class="scrollx"><div style="min-width:760px">
    <div class="crow h" style="grid-template-columns:minmax(180px,1fr) minmax(200px,1.2fr) 120px 80px"><span>Kaynak</span><span>Hedef</span><span>Durum</span><span>Yön</span></div>
    <div id="crows"></div></div></div>
  <div class="tfoot" id="cmore" hidden></div>
</section>`;
    },

    mount(el) {
      root = el;
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]');
        if (!b) return;
        if (b.dataset.a === 'focus') st.focus = st.focus === b.dataset.id ? '' : b.dataset.id;
        else if (b.dataset.a === 'clear') st.focus = '';
        else if (b.dataset.a === 'scope') st.scope = b.dataset.v;
        view.update();
      });
    },

    unmount() { root = null; },

    update() {
      if (!root) return;
      const m = App.model;
      $('#livebadge', root).innerHTML = `<span class="dot ${App.live ? 'pulse' : ''}" style="background:${App.live ? 'var(--lime)' : 'var(--muted)'}"></span>${App.live ? 'Canlı izleme' : 'Duraklatıldı'}`;
      if (!m.meta) { $('#err', root).innerHTML = m.error ? `<div class="banner">${ic('warn')}<span>Tarama başarısız: ${esc(m.error)}</span></div>` : ''; return; }
      $('#err', root).innerHTML = m.error ? `<div class="banner">${ic('warn')}<span>Son tarama başarısız: ${esc(m.error)}</span></div>` : '';
      if (st.focus && !m.graph.nodes.some((n) => n.id === st.focus)) st.focus = '';
      const fnode = m.graph.nodes.find((n) => n.id === st.focus);
      $('#maphint', root).textContent = 'Çizgi kalınlığı bağlantı sayısını gösterir · ' + (fnode ? fnode.name + ' seçili' : 'bir kutuya tıkla');
      $('#map', root).innerHTML = mapHtml(m.graph);
      const rows = rowsHtml(m);
      $('#ctitle', root).textContent = `Aktif bağlantılar · ${rows.count}`;
      $('#focuschip', root).innerHTML = fnode ? `<button class="btn sm" data-a="clear">${esc(fnode.name)}${fnode.ports.length ? ' :' + fnode.ports[0] : ''} ${ic('x', 12)}<span class="sr">süzgeci kaldır</span></button>` : '';
      $('#scope', root).innerHTML = [['all', 'Tümü'], ['local', 'Yerel'], ['ext', 'Dış']]
        .map(([v, l]) => `<button class="chip ${st.scope === v ? 'on' : ''}" data-a="scope" data-v="${v}" aria-pressed="${st.scope === v}">${l}</button>`).join('');
      $('#crows', root).innerHTML = rows.html;
      const more = $('#cmore', root);
      more.hidden = rows.more <= 0;
      more.textContent = `+${rows.more} bağlantı daha (ilk 300 gösteriliyor)`;
    }
  };

  App.register('connections', view);
})();
