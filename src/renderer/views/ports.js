'use strict';

(function () {
  const st = { sel: '', q: '', proto: 'all', status: 'all', group: 'all', collapsed: new Set() };
  let root = null;

  const EXPO = { all: 'Tüm ağa açık', lan: 'Yerel ağa açık', local: 'Yalnızca yerel' };
  const GROUP_HINT = {
    vscode: 'Editörün eklenti, dil sunucusu ve hata ayıklama süreçleri',
    dev: 'Terminalden ya da projenden başlattığın sunucular',
    db: 'Veritabanı, önbellek, arama ve kuyruk servisleri',
    container: 'Docker ve WSL port yönlendirmeleri',
    browser: 'Tarayıcıların açtığı portlar',
    system: 'İşletim sisteminin kendi servisleri; genelde dokunma',
    app: 'Diğer yüklü uygulamalar'
  };

  const isRemote = () => !!(App.model && App.model.target && App.model.target.remote);
  const nameOf = (r) => (r.label && r.label.name) || r.app;
  const roleOf = (r) => (r.http && r.http.role !== 'none' ? r.http.role : '');
  const ROLE_LABEL = { frontend: 'Ön yüz', backend: 'API' };
  const roleBadge = (r) => (roleOf(r) ? `<span class="role ${roleOf(r)}">${ROLE_LABEL[roleOf(r)]}</span>` : '');
  const urlOf = (r, path) => `${(r.http && r.http.scheme) || 'http'}://localhost:${r.port}${path || ''}`;

  function filtered(rows) {
    const q = st.q.trim().toLowerCase();
    return rows.filter((r) => {
      if (st.proto !== 'all' && r.proto !== st.proto) return false;
      if (st.group !== 'all' && r.group !== st.group) return false;
      if (st.status === 'exposed' && !r.exposed) return false;
      if (st.status === 'conn' && r.conns === 0) return false;
      if (st.status === 'idle' && !r.idle) return false;
      if (st.status === 'listen' && statusOf(r) !== 'listen') return false;
      if (st.status === 'frontend' && roleOf(r) !== 'frontend') return false;
      if (st.status === 'backend' && roleOf(r) !== 'backend') return false;
      if (q && !`${r.port} ${r.app} ${r.kind} ${r.pid} ${r.cat} ${r.proto} ${r.groupLabel || ''} ${r.label ? r.label.name + ' ' + r.label.note : ''} ${r.container ? r.container.name + ' ' + r.container.image + ' ' + r.container.project : ''} ${roleOf(r) === 'frontend' ? 'ön yüz frontend web ' + (r.http.title || '') : roleOf(r) === 'backend' ? 'api arka uç backend' : ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function statsHtml(rows, meta) {
    const idle = rows.filter((r) => r.idle).length;
    const exposed = rows.filter((r) => r.exposed).length;
    const items = [
      ['all', 'Açık port', rows.length, `TCP ${meta.counts.tcp} · UDP ${meta.counts.udp}`, '#E7ECF0'],
      ['conn', 'Aktif bağlantı', meta.counts.connections, `${meta.counts.external} tanesi dış bağlantı`, '#B7F04A'],
      ['exposed', 'Ağa açık', exposed, 'Yerel ağdan erişilebilir', '#FFC879'],
      ['idle', 'Boşta servis', idle, idle ? 'Kapatmayı düşünebilirsin' : 'Şimdilik yok', '#C4B5FF']
    ];
    return items
      .map(([id, label, v, hint, color]) => `<button class="stat ${st.status === id && id !== 'all' ? 'on' : ''}" data-a="stat" data-v="${id}" aria-pressed="${st.status === id && id !== 'all'}"><span class="l">${label}</span><span class="v" style="color:${color}">${v}</span><span class="h">${esc(hint)}</span></button>`)
      .join('');
  }

  function optsHtml(list, cur, action, cls) {
    return list.map(([v, label]) => `<button class="${cls} ${cur === v ? 'on' : ''}" data-a="${action}" data-v="${v}" aria-pressed="${cur === v}">${label}</button>`).join('');
  }

  function groupChipsHtml(meta, rows) {
    const total = rows.length;
    const chips = [['all', 'Tüm gruplar', total]].concat(meta.groups.filter((g) => g.count).map((g) => [g.id, g.label, g.count]));
    return chips
      .map(([id, label, n]) => `<button class="chip ${st.group === id ? 'on' : ''}" data-a="group" data-v="${id}" aria-pressed="${st.group === id}">${esc(label)} <span class="cn">${n}</span></button>`)
      .join('');
  }

  function rowHtml(r) {
    const s = statusOf(r);
    const color = STATUS_COLOR[s];
    const hist = (r.history || []).map((h) => h[0] + h[1]);
    return `<div class="prow">
<button class="main cols" data-a="select" data-id="${esc(r.id)}" aria-haspopup="dialog" aria-label=":${r.port} ${r.proto} ${esc(r.app)} ayrıntılarını aç">
<span class="col"><span class="portno">${r.port}</span><span class="proto">${r.proto}</span></span>
<span class="app"><span class="ava">${esc(initial(nameOf(r)))}</span><span class="col"><span class="ell" style="font-weight:500">${esc(nameOf(r))}${r.label && r.label.note ? ` <span class="sub" title="${esc(r.label.note)}">· ${esc(r.label.note)}</span>` : ''}</span><span class="sub ell">${roleBadge(r)}${r.label && r.label.name ? esc(r.app) + ' · ' : ''}${esc(r.kind)}${roleOf(r) === 'frontend' && r.http.title ? ' · ' + esc(r.http.title) : ''}</span></span></span>
<span><span class="pill ${s}"><i></i>${STATUS_LABEL(r)}</span></span>
<span class="col"><span class="mono ell" style="font-size:12px">${esc(r.bind)}</span><span style="font-size:11px;color:${r.exposed ? 'var(--amber-t)' : 'var(--muted)'}">${EXPO[r.exposure]}</span></span>
<span class="col"><svg width="80" height="22" viewBox="0 0 80 22" fill="none" aria-hidden="true"><polyline points="${polyPoints(hist, 80, 22, Math.max(2, ...hist))}" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"></polyline></svg><span class="mono sub" style="font-size:11px">${r.proto === 'UDP' ? 'UDP' : r.conns + ' bağlantı'}</span></span>
</button>
<div><button class="kill" data-a="kill" data-id="${esc(r.id)}" ${r.protected ? 'disabled' : ''} aria-label="${esc(r.protected ? r.app + ' sistem süreci, korumalı' : r.app + ' sürecini sonlandır')}" title="${esc(r.protected ? 'Sistem süreci, korumalı' : 'Süreci sonlandır')}">${ic(r.protected ? 'lock' : 'power', 15)}</button></div>
</div>`;
  }

  function groupHeadHtml(g, n) {
    const open = !st.collapsed.has(g.id);
    return `<button class="grow" data-a="gtoggle" data-g="${g.id}" aria-expanded="${open}"><span class="chev ${open ? 'open' : ''}">${ic('chev', 14)}</span><b>${esc(g.label)}</b><span class="cn">${n}</span><span class="sub ell">${esc(GROUP_HINT[g.id] || '')}</span></button>`;
  }

  // ---------- Ayrıntı penceresi ----------
  function shortPath(p, keep = 3) {
    if (!p) return '';
    const parts = String(p).split(/[\\/]/).filter(Boolean);
    if (parts.length <= keep + 1) return p;
    return (/^[A-Za-z]:/.test(p) ? parts[0] + '\\' : '/') + '…' + (p.includes('\\') ? '\\' : '/') + parts.slice(-keep).join(p.includes('\\') ? '\\' : '/');
  }

  function peersHtml(list, emptyText) {
    if (!list.length) return `<span class="sub">${emptyText}</span>`;
    return list
      .slice(0, 8)
      .map((p) => `<div class="peer"><span class="ava sm">${esc(initial(p.app))}</span><span class="ell" style="flex:1">${esc(p.app)}${p.ext ? ' <span class="sub">· dış</span>' : ''}</span><span class="mono sub">${esc(p.addr)}</span></div>`)
      .join('') + (list.length > 8 ? `<span class="sub">+${list.length - 8} bağlantı daha</span>` : '');
  }

  // "Ne çalışıyor?" bölümü: ham komut yerine sade özet + anlamlı parametreler
  function whatHtml(r) {
    const c = r.cmdInfo || {};
    const p = r.process;
    const items = [];
    const row = (k, v, mono) => items.push(`<dt>${k}</dt><dd class="${mono ? 'mono' : ''}">${v}</dd>`);
    row('Program', esc(c.program || p.name) + (c.role && !c.script ? ` <span class="sub">· ${esc(c.role)}</span>` : ''));
    if (c.script) row(c.role === 'modül' ? 'Modül' : c.role === 'paket' ? 'Paket' : 'Dosya', `<span title="${esc(c.script)}">${esc(c.role === 'dosya' ? c.script.split(/[\\/]/).pop() : c.script)}</span>`, true);
    if (c.scriptDir) row('Klasör', `<span title="${esc(c.scriptDir)}">${esc(shortPath(c.scriptDir))}</span>`, true);
    else if (p.path) row('Konum', `<span title="${esc(p.path)}">${esc(shortPath(p.path, 2))}</span>`, true);
    const summary = c.summary ? `<p class="sum">${esc(c.summary)}</p>` : `<p class="sum sub">Bu süreç için komut satırı okunamadı${r.protected ? ' (sistem süreci)' : ' — yönetici izni gerekebilir'}.</p>`;
    const params = (c.params || []).length
      ? `<div class="params">${c.params.map((x) => `<div class="par"><span class="pn mono">${esc(x.name)}${x.value ? `<span class="pv">=${esc(x.value.length > 40 ? x.value.slice(0, 38) + '…' : x.value)}</span>` : ''}</span>${x.note ? `<span class="pd">${esc(x.note)}</span>` : ''}</div>`).join('')}</div>`
      : '';
    const hidden = c.hidden ? `<span class="sub">${c.hidden} teknik parametre gizlendi.</span>` : '';
    const raw = p.cmd
      ? `<details data-raw><summary>Ham komut satırı</summary><pre class="rawcmd">${esc(p.cmd)}</pre><button class="btn sm" data-a="copycmd" data-id="${esc(r.id)}">${ic('copy', 13)} Komutu kopyala</button></details>`
      : '';
    return `${summary}<dl class="kv tight">${items.join('')}</dl>${params}${hidden}${raw}`;
  }

  // Kullanıcının bu porta verdiği ad ve not
  function labelHtml(r) {
    const l = r.label || { name: '', note: '' };
    return `<div class="lblsec"><h3>Etiket</h3>
      <div class="lblrow"><input type="text" id="lbl-name" maxlength="40" placeholder="Ad (ör. Mağaza ön yüz)" value="${esc(l.name)}" aria-label="Port adı" autocomplete="off" spellcheck="false">
      <input type="text" id="lbl-note" maxlength="200" placeholder="Not (isteğe bağlı)" value="${esc(l.note)}" aria-label="Port notu" autocomplete="off" spellcheck="false">
      <button class="btn sm primary" data-a="savelabel" data-id="${esc(r.id)}">Kaydet</button></div>
      <span class="sub">Etiket port numarasına bağlıdır; süreç yeniden başlasa da kalır.</span></div>`;
  }

  // Docker: portu yayınlayan konteyner
  function dockerHtml(r) {
    const c = r.container;
    if (!c) return '';
    const rows = [`<dt>Konteyner</dt><dd class="mono">${esc(c.name)}</dd>`, `<dt>İmaj</dt><dd class="mono">${esc(c.image)}</dd>`];
    if (c.project) rows.push(`<dt>Compose</dt><dd>${esc(c.project)}${c.service ? ' · servis: ' + esc(c.service) : ''}</dd>`);
    rows.push(`<dt>İç port</dt><dd class="mono">${Number(c.containerPort) || '—'}</dd>`);
    if (c.status) rows.push(`<dt>Durum</dt><dd>${esc(c.status)}</dd>`);
    return `<div class="websec"><h3>Docker</h3><dl class="kv tight">${rows.join('')}</dl><div><button class="btn sm" data-a="copystop" data-id="${esc(r.id)}">${ic('copy', 13)} docker stop komutunu kopyala</button></div></div>`;
  }

  // Ön yüz / arka uç: Porty'nin yerel "GET /" yoklamasının sonucu
  function webHtml(r) {
    const h = r.http;
    if (!h || h.role === 'none') return '';
    const resp = `${h.status}${h.type ? ' · ' + esc(h.type) : ''}`;
    const rows = [];
    if (h.role === 'frontend') {
      rows.push(`<dt>Tür</dt><dd><span class="role frontend">Ön yüz</span> Tarayıcıda açılan bir sayfa sunuyor.</dd>`);
      if (h.title) rows.push(`<dt>Sayfa başlığı</dt><dd>${esc(h.title)}</dd>`);
    } else {
      rows.push(`<dt>Tür</dt><dd><span class="role backend">API</span> Arka uç servisi; tarayıcı için sayfa sunmuyor.</dd>`);
      rows.push(`<dt>Belgeler</dt><dd>${h.docs ? `<span class="mono">${esc(h.docs)}</span> adresinde API belgeleri var.` : '<span class="sub">Bilinen adreslerde API belgesi bulunamadı.</span>'}</dd>`);
    }
    rows.push(`<dt>Adres</dt><dd class="mono">${esc(urlOf(r, h.path === '/' ? '' : h.path))}</dd>`);
    rows.push(`<dt>Yanıt</dt><dd class="mono">${resp}</dd>`);
    if (h.server) rows.push(`<dt>Sunucu</dt><dd>${esc(h.server)}</dd>`);
    return `<div class="websec"><h3>Web</h3><dl class="kv tight">${rows.join('')}</dl></div>`;
  }

  function detailHtml(r) {
    const s = statusOf(r);
    const hist = r.history || [];
    const inV = hist.map((h) => h[0]);
    const outV = hist.map((h) => h[1]);
    const max = Math.max(1, ...inV, ...outV);
    const p = r.process;
    const grp = (App.model.meta.groups || []).find((g) => g.id === r.group);
    const exposedNote = r.exposed
      ? `<div class="note amber">${ic('warn')}<span>${r.exposure === 'all' ? 'Bu port ağdaki diğer cihazlara açık.' : 'Bu port yerel ağ adresinde dinliyor.'} Yalnızca bu makine kullanıyorsa 127.0.0.1 adresine bağlamayı düşün.</span></div>`
      : '';
    const idleNote = r.idle
      ? `<div class="note lav">${ic('clock')}<span>${esc(r.idleText)} (Porty'nin gözlemine göre). Kullanmıyorsan süreci sonlandırıp portu geri alabilirsin.</span></div>`
      : '';
    const killNote = r.killWarning ? `<div class="note amber">${ic('warn')}<span>${esc(r.killWarning)}</span></div>` : '';
    const role = roleOf(r);
    const web = isRemote() ? '' : role === 'frontend' || (!role && r.web && r.proto === 'TCP')
      ? `<button class="btn" data-a="open" data-id="${esc(r.id)}">${ic('ext', 14)} Tarayıcıda aç</button>`
      : role === 'backend'
        ? (r.http.docs ? `<button class="btn" data-a="opendocs" data-id="${esc(r.id)}">${ic('ext', 14)} API belgelerini aç</button>` : '') + `<button class="btn" data-a="copycurl" data-id="${esc(r.id)}">${ic('copy', 14)} curl komutunu kopyala</button>`
        : '';
    return `
<div class="dh-head">
  <div class="dh-l">
    <div style="display:flex;align-items:baseline;gap:10px"><span class="big">:${r.port}</span><span class="proto">${r.proto}</span></div>
    <div class="dh-name"><span class="ava">${esc(initial(nameOf(r)))}</span><div class="col"><b>${esc(nameOf(r))}</b><span class="sub">${r.label && r.label.name ? esc(r.app) + ' · ' : ''}${esc(r.kind)} · ${esc(r.cat)}</span></div></div>
  </div>
  <div class="dh-r"><span class="pill ${s}"><i></i>${STATUS_LABEL(r)}</span>${grp ? `<span class="gbadge">${esc(grp.label)}</span>` : ''}<button class="dlg-x" data-a="close" aria-label="Kapat">${ic('x', 16)}</button></div>
</div>
<div class="dlg-body">
  ${exposedNote}${idleNote}${killNote}
  <div class="dgrid">
    <section class="dcard">${labelHtml(r)}<h3>Ne çalışıyor?</h3>${whatHtml(r)}${dockerHtml(r)}${webHtml(r)}</section>
    <section class="dcard">
      <h3>Bağlantılar</h3>
      <div class="peers"><span class="sub">Bu porta bağlananlar (${r.incoming.length})</span>${peersHtml(r.incoming, 'Şu an bağlanan yok.')}</div>
      <div class="peers"><span class="sub">Bu sürecin dışarıya bağlantıları (${r.outgoing.length})</span>${peersHtml(r.outgoing, 'Dışarı bağlantı yok.')}</div>
      <svg class="chart" viewBox="0 0 292 56" preserveAspectRatio="none" fill="none" role="img" aria-label="Gelen ve giden bağlantı sayısı grafiği">
        <polyline points="${polyPoints(inV, 292, 56, max)}" stroke="#6CB6FF" stroke-width="1.6" stroke-linejoin="round" style="vector-effect:non-scaling-stroke"></polyline>
        <polyline points="${polyPoints(outV, 292, 56, max)}" stroke="#B7F04A" stroke-width="1.6" stroke-linejoin="round" style="vector-effect:non-scaling-stroke"></polyline>
      </svg>
      <div class="legend"><span><i style="background:#6CB6FF"></i>Gelen</span><span><i style="background:#B7F04A"></i>Giden</span><span class="sub" style="margin-left:auto">son ${hist.length} tarama</span></div>
      <dl class="kv tight">
        <dt>PID</dt><dd class="mono">${p.pid}</dd>
        <dt>Kullanıcı</dt><dd>${esc(p.user || '—')}</dd>
        <dt>Başladı</dt><dd>${esc(fmtDate(p.started))}</dd>
        <dt>Üst süreç</dt><dd>${esc(p.parent || '—')}</dd>
        <dt>Adresler</dt><dd class="mono">${esc(r.binds.join(', '))}</dd>
      </dl>
    </section>
  </div>
</div>
<div class="dlg-foot">
  <button class="btn danger-o" data-a="kill" data-id="${esc(r.id)}" ${r.protected ? 'disabled' : ''}>${ic(r.protected ? 'lock' : 'power', 15)} ${r.protected ? 'Sistem süreci · korumalı' : 'Süreci sonlandır'}</button>
  <span class="grow-sp"></span>
  <button class="btn" data-a="ask" data-id="${esc(r.id)}">${ic('spark', 14)} Asistana sor</button>
  <button class="btn" data-a="copy" data-id="${esc(r.id)}">${ic('copy', 14)} Adresi kopyala</button>${web}
  ${p.path && !isRemote() ? `<button class="btn" data-a="reveal" data-id="${esc(r.id)}">${ic('folder', 14)} Konumu aç</button>` : ''}
</div>`;
  }

  function openDetail(id) {
    st.sel = id;
    const r = App.model.ports.find((x) => x.id === id);
    if (!r) return;
    st.lblBase = { name: (r.label && r.label.name) || '', note: (r.label && r.label.note) || '' };
    const d = App.dialog(`<div id="dlg-detail">${detailHtml(r)}</div>`, { wide: true, onClose: () => { st.sel = ''; } });
    d.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target.id === 'lbl-name' || e.target.id === 'lbl-note')) { e.preventDefault(); const b = d.el.querySelector('[data-a=savelabel]'); if (b) b.click(); } });
    d.el.addEventListener('click', onAction);
  }

  function renderDetail() {
    const box = document.getElementById('dlg-detail');
    if (!box || !st.sel) return;
    const r = App.model.ports.find((x) => x.id === st.sel);
    if (!r) { App.closeDialog(); App.toast('Bu port artık dinlemiyor.'); return; }
    const body = box.querySelector('.dlg-body');
    const top = body ? body.scrollTop : 0;
    const raw = box.querySelector('details[data-raw]');
    const rawOpen = raw && raw.open;
    // Yazılmakta olan etiket taramada silinmesin: değerleri ve imleci koru
    const keep = ['lbl-name', 'lbl-note'].map((id) => { const el = box.querySelector('#' + id); return el ? { id, value: el.value, focus: document.activeElement === el, start: el.selectionStart, end: el.selectionEnd } : null; }).filter(Boolean);
    const saved = r.label || { name: '', note: '' };
    const dirty = keep.length === 2 && (keep[0].value !== (st.lblBase ? st.lblBase.name : saved.name) || keep[1].value !== (st.lblBase ? st.lblBase.note : saved.note));
    box.innerHTML = detailHtml(r);
    if (dirty) for (const k of keep) { const el = box.querySelector('#' + k.id); if (!el) continue; el.value = k.value; if (k.focus) { el.focus(); try { el.setSelectionRange(k.start, k.end); } catch { /* seçim yok */ } } }
    else st.lblBase = { name: saved.name, note: saved.note };
    const nb = box.querySelector('.dlg-body');
    if (nb) nb.scrollTop = top;
    if (rawOpen) { const n = box.querySelector('details[data-raw]'); if (n) n.open = true; }
  }

  async function onAction(e) {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const m = App.model;
    const row = b.dataset.id && m ? m.ports.find((r) => r.id === b.dataset.id) : null;
    switch (b.dataset.a) {
      case 'stat': st.status = st.status === b.dataset.v ? 'all' : b.dataset.v; view.update(); break;
      case 'proto': st.proto = b.dataset.v; view.update(); break;
      case 'status': st.status = st.status === b.dataset.v ? 'all' : b.dataset.v; view.update(); break;
      case 'group': st.group = b.dataset.v; view.update(); break;
      case 'gtoggle': if (st.collapsed.has(b.dataset.g)) st.collapsed.delete(b.dataset.g); else st.collapsed.add(b.dataset.g); view.renderList(); break;
      case 'select': if (row) openDetail(row.id); break;
      case 'close': App.closeDialog(); break;
      case 'reset': st.q = ''; st.proto = 'all'; st.status = 'all'; st.group = 'all'; if (root) $('#q', root).value = ''; view.update(); break;
      case 'kill': if (row && !row.protected) App.confirmKill(row); break;
      case 'ask': if (row && window.Assistant) { App.closeDialog(); window.Assistant.open({ focusId: row.id, ask: `:${row.port} (${row.app}) bu portta ne yapıyor ve kapatmam güvenli mi?` }); } break;
      case 'copy': if (row) copyText('localhost:' + row.port); break;
      case 'savelabel': {
        if (!row) break;
        const box = document.getElementById('dlg-detail');
        const name = $('#lbl-name', box).value;
        const note = $('#lbl-note', box).value;
        try {
          const l = await window.porty.setLabel({ id: row.id, name, note });
          st.lblBase = { name: l ? l.name : '', note: l ? l.note : '' };
          App.toast(l ? `:${row.port} için etiket kaydedildi.` : `:${row.port} etiketi kaldırıldı.`);
        } catch (err) { App.toast(err.message || 'Etiket kaydedilemedi.', true); }
        break;
      }
      case 'copystop': if (row && row.container) copyText(`docker stop ${row.container.name}`); break;
      case 'export': App.exportDialog(filtered(m.ports).map((r) => r.id), m.ports.length); break;
      case 'changes': App.changesDialog(); break;
      case 'copycmd': if (row && row.process.cmd) copyText(row.process.cmd); break;
      case 'open': if (row) window.porty.openUrl(urlOf(row, row.http && row.http.role === 'frontend' && row.http.path !== '/' ? row.http.path : '')); break;
      case 'opendocs': if (row && row.http && row.http.docs) window.porty.openUrl(urlOf(row, row.http.docs)); break;
      case 'copycurl': if (row) copyText(`curl -i ${urlOf(row, '/')}`); break;
      case 'reveal': if (row && row.process.path) window.porty.reveal(row.id); break;
      case 'live': await window.porty.setLive(!App.live); break;
      case 'refresh': {
        b.disabled = true;
        try { await window.porty.refresh(); } finally { b.disabled = false; }
        break;
      }
    }
  }

  const view = {
    title: 'Portlar',

    html() {
      return `
<div class="head"><div><h1>Portlar</h1><p>Hangi port neye hizmet ediyor, kime bağlı ve gereksiz çalışan var mı?</p></div>
  <div style="display:flex;align-items:center;gap:10px">
    <button class="btn" data-a="changes" id="btn-changes" title="Açılan, kapanan ve ağa açılan portlar">${ic('clock', 14)} Değişiklikler <span class="cn" id="chg-n"></span></button>
    <button class="btn" data-a="export" id="btn-export">${ic('ext', 14)} Dışa aktar</button>
    <button class="btn" data-a="live"><span class="dot" id="live-dot"></span><span id="live-lbl"></span></button>
    <button class="btn" data-a="refresh" id="btn-refresh">${ic('refresh', 14)} Yenile</button>
  </div></div>
<div id="err"></div>
<div class="stats" id="stats"></div>
<div class="toolbar">
  <label class="field">${ic('search', 14)}<span class="sr">Port, uygulama veya PID ara</span><input id="q" type="text" autocomplete="off" placeholder="Port, uygulama veya PID ara" value="${esc(st.q)}"></label>
  <div class="seg" id="proto" role="group" aria-label="Protokol"></div>
  <div id="status" role="group" aria-label="Durum" style="display:flex;flex-wrap:wrap;gap:8px"></div>
</div>
<div id="groups" role="group" aria-label="Grup" class="gchips"></div>
<section class="card tablecard" aria-label="Port listesi"><div class="scrollx"><div class="tbl">
  <div class="thead"><div class="cols"><span>Port</span><span>Uygulama</span><span>Durum</span><span>Dinlediği adres</span><span>Bağlantı geçmişi</span></div><span></span></div>
  <div id="rows"></div></div></div>
  <div class="tfoot" id="result"></div></section>`;
    },

    mount(el) {
      root = el;
      el.addEventListener('input', (e) => {
        if (e.target.id === 'q') { st.q = e.target.value; view.renderList(); }
      });
      el.addEventListener('click', onAction);
      // Başka ekrandan dönünce açık pencere kalmasın
    },

    unmount() { root = null; if (st.sel) App.closeDialog(); },

    update() {
      if (!root) return;
      const m = App.model;
      if (!m.meta) { $('#err', root).innerHTML = m.error ? `<div class="banner">${ic('warn')}<span>Tarama başarısız: ${esc(m.error)}</span></div>` : ''; return; }
      $('#err', root).innerHTML = m.error ? `<div class="banner">${ic('warn')}<span>Son tarama başarısız: ${esc(m.error)}</span></div>` : '';
      $('#stats', root).innerHTML = statsHtml(m.ports, m.meta);
      $('#chg-n', root).textContent = (m.changes || []).length || '';
      $('#proto', root).innerHTML = optsHtml([['all', 'Tümü'], ['TCP', 'TCP'], ['UDP', 'UDP']], st.proto, 'proto', '');
      $('#status', root).innerHTML = optsHtml([['all', 'Hepsi'], ['listen', 'Dinliyor'], ['conn', 'Bağlı'], ['idle', 'Boşta'], ['exposed', 'Ağa açık']].concat(m.ports.some(roleOf) ? [['frontend', 'Ön yüz'], ['backend', 'API']] : []), st.status, 'status', 'chip');
      if (st.group !== 'all' && !m.meta.groups.some((g) => g.id === st.group && g.count)) st.group = 'all';
      $('#groups', root).innerHTML = groupChipsHtml(m.meta, m.ports);
      const dot = $('#live-dot', root);
      dot.style.background = App.live ? 'var(--lime)' : 'var(--muted)';
      dot.className = 'dot' + (App.live ? ' pulse' : '');
      $('#live-lbl', root).textContent = App.live ? 'Canlı izleme' : 'Duraklatıldı';
      view.renderList();
      renderDetail();
    },

    renderList() {
      if (!root || !App.model || !App.model.meta) return;
      const m = App.model;
      const list = filtered(m.ports);
      let html = '';
      if (!list.length) {
        html = `<div class="empty"><b>Eşleşen port yok</b><span>Aramayı veya filtreleri değiştirmeyi dene.</span><button class="btn" data-a="reset">Filtreleri temizle</button></div>`;
      } else if (st.group === 'all') {
        for (const g of m.meta.groups) {
          const rows = list.filter((r) => r.group === g.id);
          if (!rows.length) continue;
          html += groupHeadHtml(g, rows.length);
          if (!st.collapsed.has(g.id)) html += rows.map(rowHtml).join('');
        }
      } else {
        html = list.map(rowHtml).join('');
      }
      $('#rows', root).innerHTML = html;
      $('#result', root).textContent = `${list.length} / ${m.ports.length} port gösteriliyor`;
    }
  };

  App.register('ports', view);
})();
