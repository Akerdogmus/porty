'use strict';

(function () {
  const PRESETS = [
    ['Web / ön yüz', 3000],
    ['API / arka uç', 8000],
    ['Veritabanı', 5400],
    ['Araç / hata ayıklama', 9200]
  ];
  const st = { start: 3000, pick: 0, check: '', checkRes: null, probeKey: '', probed: null, busy: {}, denied: {}, loading: false };
  let root = null;
  let checkTimer = null;

  // ---------- Veri ----------
  function usedMap() {
    const map = new Map();
    for (const p of App.model.ports) {
      if (!map.has(p.port)) map.set(p.port, []);
      map.get(p.port).push(p);
    }
    return map;
  }
  const inExcl = (p) => (App.model.meta.excludedRanges || []).some(([a, b]) => p >= a && p <= b);

  function ctx() {
    return { used: usedMap(), rsv: App.reservations };
  }

  function kindOf(p, c) {
    if (c.used.has(p) || st.busy[p]) return 'used';
    if (inExcl(p) || st.denied[p]) return 'excl';
    if (c.rsv[p]) return 'rsv';
    return 'free';
  }

  function range() {
    const start = Math.min(65436, Math.max(1, st.start));
    return { start, end: Math.min(65535, start + 99) };
  }

  const score = (p) => (p % 100 === 0 ? 0 : p % 10 === 0 ? 1 : p % 10 === 1 ? 2 : p % 5 === 0 ? 3 : 4);

  function candidates(c) {
    const { start, end } = range();
    const free = [];
    for (let p = start; p <= end; p++) if (kindOf(p, c) === 'free') free.push(p);
    return free.sort((a, b) => score(a) - score(b) || a - b).slice(0, 14);
  }

  // ---------- Bileşenler ----------
  function presetsHtml() {
    const chips = PRESETS.map(([label, s]) => `<button class="chip ${st.start === s ? 'on' : ''}" data-a="preset" data-v="${s}" aria-pressed="${st.start === s}" style="height:32px;padding:0 14px">${label} <span class="mono" style="opacity:.75;margin-left:4px">${s}–${s + 99}</span></button>`).join('');
    return chips + `<label class="field" style="height:32px;border-radius:999px;padding:0 12px;width:210px"><span class="sr">Özel başlangıç portu</span><span class="sub">Başlangıç</span><input id="start" type="text" inputmode="numeric" value="${PRESETS.some((p) => p[1] === st.start) ? '' : st.start}" placeholder="örn. 4000" class="mono"></label>`;
  }

  function suggHtml(c) {
    if (st.loading && !st.probed) return `<span class="sub">Boş portlar yoklanıyor…</span>`;
    const list = (st.probed || []).slice(0, 6);
    if (!list.length) return `<div class="empty" style="padding:20px"><b style="font-size:13px">Bu aralıkta uygun boş port yok</b><span>Başka bir aralık seç.</span></div>`;
    return list
      .map((p) => {
        const nb = c.used.has(p - 1) ? p - 1 : c.used.has(p + 1) ? p + 1 : 0;
        const who = nb ? c.used.get(nb)[0].app : '';
        return `<div class="sugg"><div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px"><span class="p">:${p}</span><span style="font-size:11px;color:var(--lime)">Boş</span></div>
<span class="sub" style="min-height:32px">${nb ? `Yanındaki :${nb} portunu ${esc(who)} kullanıyor.` : 'Çevresindeki portların hiçbiri kullanılmıyor.'}</span>
<div style="display:flex;gap:8px"><button class="btn sm" style="flex:1" data-a="copy" data-p="${p}">Kopyala</button><button class="btn sm primary" style="flex:1" data-a="reserve" data-p="${p}">Ayır</button></div></div>`;
      })
      .join('');
  }

  function cellsHtml(c) {
    const { start, end } = range();
    const KL = { free: 'Boş', used: 'Kullanımda', excl: 'Windows rezervli', rsv: 'Ayrılmış' };
    let out = '';
    const counts = { free: 0, used: 0, excl: 0, rsv: 0 };
    for (let p = start; p <= end; p++) {
      const k = kindOf(p, c);
      counts[k]++;
      const who = c.used.has(p) ? ' · ' + c.used.get(p)[0].app : c.rsv[p] ? ' · ' + c.rsv[p] : '';
      out += `<button class="cell ${k} ${p === st.pick ? 'pick' : ''}" data-a="cell" data-p="${p}" aria-label=":${p} · ${KL[k]}${esc(who)}" title=":${p} · ${KL[k]}${esc(who)}"><span class="mono">${String(p).slice(-2)}</span></button>`;
    }
    return { out, counts };
  }

  function infoText(p, c) {
    const k = kindOf(p, c);
    if (k === 'used') {
      const rows = c.used.get(p);
      return rows ? `${rows.map((r) => esc(r.app) + ' (' + r.proto + ')').join(', ')} bu portu kullanıyor. Başka bir uygulama buraya bağlanamaz.` : 'Bu portu Porty’nin göremediği bir süreç kullanıyor. Tam liste için yönetici modunda çalıştır.';
    }
    if (k === 'excl') return 'Bu port Windows tarafından (Hyper-V / WinNAT) ayrılmış ya da bağlanmaya izin verilmiyor. Buraya bağlanmaya çalışırsan hata alırsın.';
    if (k === 'rsv') return `"${esc(c.rsv[p])}" projesi için ayrıldı. Aynı portu iki projeye vermemek için Porty bunu hatırlar.`;
    return 'Şu an boş ve ayrılmamış. Güvenle kullanabilirsin.';
  }

  function rsvHtml(c) {
    const ports = Object.keys(c.rsv).map(Number).sort((a, b) => a - b);
    if (!ports.length) return `<span class="sub">Henüz ayrılmış port yok. Bir portu "Ayır" ile bir projeye ver; çakışma olursa Porty uyarır.</span>`;
    return ports
      .map((p) => {
        const using = c.used.get(p);
        return `<div class="rsvrow"><span class="mono" style="font-weight:600;width:64px">:${p}</span><span class="ell" style="flex:1">${esc(c.rsv[p])}</span>${using ? `<span class="pill idle" style="color:var(--amber-t);background:rgba(255,179,71,.14)"><i></i>Şu an ${esc(using[0].app)} kullanıyor</span>` : ''}<button class="btn sm" data-a="unreserve" data-p="${p}">Kaldır</button></div>`;
      })
      .join('');
  }

  function checkResHtml() {
    const r = st.checkRes;
    if (!r) return `<span class="dot" style="background:var(--muted)"></span><span class="sub">1 ile 65535 arası bir port yaz.</span>`;
    const color = { good: 'var(--lime)', info: 'var(--sky-t)', warn: 'var(--amber-t)', bad: 'var(--red-t)' }[r.tone];
    return `<span class="dot" style="background:${color}"></span><span><b style="color:${color}">${esc(r.title)}</b> <span class="sub">${r.text}</span></span>${r.canReserve ? `<button class="btn sm primary" data-a="reserve" data-p="${r.port}" style="margin-left:auto">Ayır</button>` : ''}`;
  }

  // ---------- Davranış ----------
  async function refreshSuggestions(force) {
    if (!root || !App.model || !App.model.meta) return;
    const c = ctx();
    const cands = candidates(c);
    const key = st.start + '|' + cands.join(',');
    if (!force && key === st.probeKey) return;
    st.probeKey = key;
    st.loading = true;
    const res = await window.porty.probe(cands);
    if (st.probeKey !== key) return; // bu arada değişti
    st.loading = false;
    let changed = false;
    for (const p of cands) {
      if (res[p] === 'busy' && !st.busy[p]) { st.busy[p] = true; changed = true; }
      if (res[p] === 'denied' && !st.denied[p]) { st.denied[p] = true; changed = true; }
    }
    st.probed = cands.filter((p) => res[p] === 'free');
    if (root) { view.renderAll(); if (changed) st.probeKey = ''; }
  }

  async function runCheck() {
    const raw = st.check.trim();
    if (!raw) { st.checkRes = null; return view.renderCheck(); }
    const p = Number(raw);
    if (!/^\d+$/.test(raw) || p < 1 || p > 65535) {
      st.checkRes = { tone: 'bad', title: 'Geçersiz port.', text: 'Port 1–65535 arasında olmalı.' };
      return view.renderCheck();
    }
    const c = ctx();
    if (c.used.has(p)) {
      st.checkRes = { tone: 'info', title: 'Kullanımda.', text: esc(c.used.get(p).map((r) => r.app).join(', ')) + ' dinliyor.' };
    } else if (c.rsv[p]) {
      st.checkRes = { tone: 'warn', title: 'Ayrılmış.', text: `"${esc(c.rsv[p])}" projesi için ayrıldı.` };
    } else {
      const res = (await window.porty.probe([p]))[p];
      st.checkRes = res === 'free'
        ? { tone: 'good', title: 'Boş.', text: `:${p} portunu kullanabilirsin.`, canReserve: true, port: p }
        : res === 'busy'
          ? { tone: 'info', title: 'Kullanımda.', text: 'Porty’nin göremediği bir süreç dinliyor (yönetici modu gerekebilir).' }
          : { tone: 'warn', title: 'Bağlanılamıyor.', text: 'Windows tarafından ayrılmış ya da izin yok.' };
    }
    view.renderCheck();
  }

  function reserveDialog(port) {
    const d = App.dialog(`
      <h2>:${port} portunu ayır</h2>
      <p>Bu portu hangi proje için ayırıyorsun? Porty bunu hatırlar ve başka biri kullanırsa uyarır.</p>
      <label>Proje adı<input id="rsv-name" type="text" maxlength="60" value="Yeni proje"></label>
      <div class="row"><button class="btn" data-x="cancel">Vazgeç</button><button class="btn primary" data-x="ok">Ayır</button></div>`);
    const input = $('#rsv-name', d.el);
    input.select();
    const submit = async () => {
      const name = input.value.trim();
      if (!name) return;
      App.reservations = await window.porty.setReservation(port, name);
      st.pick = port;
      d.close();
      App.toast(`:${port} "${name}" için ayrıldı`);
      st.probeKey = '';
      view.renderAll();
      refreshSuggestions(true);
      runCheck();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    d.el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'ok') submit(); else d.close();
    });
  }

  const view = {
    title: 'Boş port bulucu',

    html() {
      return `
<div class="head"><div><h1>Boş port bulucu</h1><p>Yeni uygulaman için çakışmayan, işletim sisteminin de ayırmadığı bir port seç.</p></div></div>
<div id="err"></div>
<div class="fp">
  <div class="fpl">
    <section class="card panel" aria-label="Aralık seç"><h2>Ne için port arıyorsun?</h2><div id="presets" role="group" aria-label="Aralık" style="display:flex;flex-wrap:wrap;gap:8px"></div></section>
    <section class="card panel" aria-label="Önerilen portlar">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:8px"><h2>Önerilen boş portlar</h2><span class="sub">Gerçekten bağlanılabildiği yoklanır · hatırlaması kolay olanlar önce</span></div>
      <div class="suggs" id="sugg"></div></section>
    <section class="card panel" aria-label="Port kontrol"><h2>Belirli bir portu kontrol et</h2>
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">
        <label class="field" style="flex:0 1 200px;height:38px"><span class="mono">:</span><span class="sr">Port numarası</span><input id="chk" class="mono" type="text" inputmode="numeric" placeholder="örn. 8080" style="font-size:14px" value="${esc(st.check)}"></label>
        <div id="chkres" style="flex:1 1 240px;display:flex;gap:10px;align-items:center;min-width:0"></div></div></section>
    <section class="card panel" aria-label="Ayrılmış portlar"><h2>Ayrılmış portlar</h2><div id="rsv"></div></section>
  </div>
  <section class="card panel mapw" aria-label="Port haritası">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:8px"><h2>Port haritası</h2><span class="mono" id="rangetxt" style="font-size:12px;color:var(--text2)"></span></div>
    <div class="grid10" id="cells"></div>
    <div class="legend2" id="legend"></div>
    <div style="border-top:1px solid var(--line);padding-top:14px;display:flex;flex-direction:column;gap:6px;min-height:56px"><span class="mono" style="font-size:15px;font-weight:600" id="infop"></span><span style="color:var(--text2);font-size:12px;line-height:1.5" id="infot"></span></div>
    <div class="note info">${ic('info')}<span id="exnote"></span></div>
  </section>
</div>`;
    },

    mount(el) {
      root = el;
      el.addEventListener('input', (e) => {
        if (e.target.id === 'chk') { st.check = e.target.value; clearTimeout(checkTimer); checkTimer = setTimeout(runCheck, 180); }
        if (e.target.id === 'start') {
          const n = Number(e.target.value.trim());
          if (Number.isInteger(n) && n >= 1 && n <= 65436) { st.start = n; st.pick = 0; st.probed = null; view.renderAll(); refreshSuggestions(); }
        }
      });
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-a]');
        if (!b) return;
        const p = Number(b.dataset.p);
        switch (b.dataset.a) {
          case 'preset': st.start = Number(b.dataset.v); st.pick = 0; st.probed = null; view.renderAll(); refreshSuggestions(); break;
          case 'cell': st.pick = p; view.renderAll(); break;
          case 'copy': copyText(':' + p); break;
          case 'reserve': reserveDialog(p); break;
          case 'unreserve':
            App.reservations = await window.porty.setReservation(p, null);
            App.toast(`:${p} ayrılmışlıktan çıkarıldı`);
            st.probeKey = '';
            view.renderAll();
            refreshSuggestions(true);
            break;
        }
      });
    },

    unmount() { root = null; clearTimeout(checkTimer); },

    update() {
      if (!root) return;
      const m = App.model;
      if (!m.meta) { $('#err', root).innerHTML = m.error ? `<div class="banner">${ic('warn')}<span>Tarama başarısız: ${esc(m.error)}</span></div>` : ''; return; }
      $('#err', root).innerHTML = '';
      view.renderAll();
      refreshSuggestions();
      if (st.check && !st.checkRes) runCheck();
    },

    renderAll() {
      if (!root || !App.model || !App.model.meta) return;
      const c = ctx();
      const { start, end } = range();
      const active = document.activeElement;
      if (!(active && active.id === 'start')) $('#presets', root).innerHTML = presetsHtml();
      $('#sugg', root).innerHTML = suggHtml(c);
      const cells = cellsHtml(c);
      $('#cells', root).innerHTML = cells.out;
      $('#rangetxt', root).textContent = `${start}–${end}`;
      $('#legend', root).innerHTML = `<span><i style="background:rgba(183,240,74,.18);border:1px solid rgba(183,240,74,.5)"></i>Boş · ${cells.counts.free}</span><span><i style="background:rgba(108,182,255,.3);border:1px solid rgba(108,182,255,.6)"></i>Kullanımda · ${cells.counts.used}</span><span><i style="border:1px dashed #FFB347;background:rgba(255,179,71,.12)"></i>Ayrılmış · ${cells.counts.rsv}</span><span><i style="background:repeating-linear-gradient(135deg,#1A2026,#1A2026 2px,#2E3841 2px,#2E3841 4px);border:1px solid #3A4650"></i>Sistem rezervli · ${cells.counts.excl}</span>`;
      const ip = st.pick || start;
      $('#infop', root).textContent = ':' + ip;
      $('#infot', root).innerHTML = infoText(ip, c);
      $('#exnote', root).textContent = window.porty.platform === 'win32'
        ? 'Windows; Hyper-V, WSL ve Docker için bazı aralıkları ayırır. Bu portlara bağlanmak "izin reddedildi" hatası verir; Porty onları önermez.'
        : '1024 altındaki portlar root yetkisi ister; Porty bağlanamadığı portları önermez.';
      $('#rsv', root).innerHTML = rsvHtml(c);
      view.renderCheck();
    },

    renderCheck() {
      if (root) $('#chkres', root).innerHTML = checkResHtml();
    }
  };

  App.register('free', view);
})();
