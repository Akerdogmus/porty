'use strict';
// Ortak yardımcılar, yönlendirme, kabuk güncellemesi, diyalog/bildirim.

window.__errors = [];
window.addEventListener('error', (e) => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason)));

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

const ICONS = {
  search: '<circle cx="7" cy="7" r="4.5"></circle><path d="M10.5 10.5L14 14"></path>',
  refresh: '<path d="M13.5 8a5.5 5.5 0 10-1.6 3.9M13.5 3v3.5H10"></path>',
  power: '<path d="M8 2v5.5M4.6 4.4a5.5 5.5 0 106.8 0"></path>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"></rect><path d="M5.5 7V5a2.5 2.5 0 015 0v2"></path>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"></rect><path d="M10.5 5.5v-1a1.5 1.5 0 00-1.5-1.5H4.5A1.5 1.5 0 003 4.5V9a1.5 1.5 0 001.5 1.5h1"></path>',
  ext: '<path d="M9 3h4v4M13 3L7.5 8.5M12 9.5V12a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1h2.5"></path>',
  warn: '<path d="M8 1.5l5 2v4c0 3-2.2 5.2-5 7-2.8-1.8-5-4-5-7v-4l5-2z"></path><path d="M8 5.5v3M8 10.6v.1"></path>',
  shield: '<path d="M8 1.5l5 2v4c0 3-2.2 5.2-5 7-2.8-1.8-5-4-5-7v-4l5-2z"></path><path d="M5.8 8l1.6 1.6L10.4 6.6"></path>',
  clock: '<circle cx="8" cy="8" r="6"></circle><path d="M8 4.5V8l2.5 1.5"></path>',
  folder: '<path d="M2 4.5A1.5 1.5 0 013.5 3H6l1.5 1.5h5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5v-7z"></path>',
  plus: '<path d="M8 3v10M3 8h10"></path>',
  info: '<circle cx="8" cy="8" r="6"></circle><path d="M8 7.2V11M8 5v.1"></path>',
  x: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"></path>',
  check: '<path d="M3 8.5l3 3 7-7"></path>',
  chev: '<path d="M6 3.5l4.5 4.5L6 12.5"></path>',
  spark: '<path d="M8 1.8l1.4 3.8 3.8 1.4-3.8 1.4L8 12.2 6.6 8.4 2.8 7l3.8-1.4L8 1.8z"></path><path d="M12.5 11.5v3M11 13h3"></path>',
  send: '<path d="M2.5 8l11-5-4 11-2-4.5-5-1.5z"></path>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"></path>',
  gear: '<circle cx="8" cy="8" r="2"></circle><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"></path>',
  graph: '<circle cx="3.5" cy="8" r="1.8"></circle><circle cx="12.5" cy="4" r="1.8"></circle><circle cx="12.5" cy="12" r="1.8"></circle><path d="M5.2 7.4l5.6-2.8M5.2 8.6l5.6 2.8"></path>'
};
const ic = (name, size = 16, extra = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${ICONS[name]}</svg>`;

const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
};

const App = {
  model: null,
  reservations: {},
  settings: { idleMinutes: 60, intervalSec: 15 },
  views: {},
  current: null,
  currentName: '',
  live: true,

  register(name, view) { this.views[name] = view; },

  // ---------- Yönlendirme ----------
  route() {
    const name = (location.hash.replace(/^#\//, '') || 'ports').split('/')[0];
    this.show(this.views[name] ? name : 'ports');
  },

  show(name) {
    if (this.current && this.current.unmount) this.current.unmount();
    this.current = this.views[name];
    this.currentName = name;
    // Her ekran kendi dinleyicilerini ekler; aynı elemanı yeniden kullanırsak dinleyiciler birikir
    // ve geçiş (toggle) yapan düğmeler çift tetiklenip birbirini iptal eder. Taze eleman kullan.
    const old = $('#view');
    const root = old.cloneNode(false);
    old.replaceWith(root);
    root.innerHTML = this.current.html();
    root.scrollTop = 0;
    this.current.mount(root);
    if (this.model) this.current.update();
    $$('.navlink').forEach((a) => {
      const on = a.dataset.route === name;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('#where').textContent = this.current.title;
    document.title = 'Porty · ' + this.current.title;
  },

  // ---------- Veri ----------
  setModel(model) {
    this.model = model;
    this.live = model.live !== false;
    if (model.settings) this.settings = model.settings;
    this.renderShell();
    if (this.current) this.current.update();
  },

  renderShell() {
    const m = this.model;
    const remote = !!(m && m.target && m.target.remote);
    if (!m || !m.meta) {
      $('#foot-l').textContent = m && m.error ? 'Tarama başarısız' : 'Taranıyor…';
      if (remote) { $('#host').textContent = m.target.name; $('#oslabel').textContent = 'SSH · bağlanılamadı'; }
      return;
    }
    $('#nav-ports').textContent = m.meta.counts.listening;
    $('#nav-conns').textContent = m.meta.counts.connections;
    $('#host').textContent = remote ? m.target.name : m.meta.hostname || '—';
    $('#oslabel').textContent = (m.meta.osLabel || '') + (remote ? ' · SSH' : ' · Yerel');

    const win = window.porty.platform === 'win32';
    $('#admin').innerHTML = remote
      ? `<div class="adm"><span style="color:var(--sky-t)">${ic('graph')}</span><div>Uzak sunucu izleniyor.<br><span class="sub">${esc(m.target.address)} adresine SSH ile bağlanılıyor. Yalnızca bu kullanıcının yetkisi olan süreçler kapatılabilir${m.meta.isAdmin ? ' (root olarak bağlısın)' : ''}.</span></div></div>`
      : m.meta.isAdmin
      ? `<div class="adm warn"><span>${ic('warn')}</span><div>${win ? 'Yönetici olarak çalışıyor.' : 'root olarak çalışıyor.'}<br><span class="sub">Tüm süreçler görünüyor. Gerekmedikçe önerilmez; yerel asistan bu modda kapalıdır.</span></div></div>`
      : `<div class="adm"><span style="color:var(--lime)">${ic('shield')}</span><div>Standart izinlerle çalışıyor.<br><span class="sub">Bazı sistem süreçlerinin ayrıntısı görünmeyebilir. Bir süreci kapatmak için yönetici izni gerekirse Porty yalnızca o işlem için sorar.</span></div></div>`;

    const t = new Date(m.meta.scannedAt).toLocaleTimeString('tr-TR');
    const err = m.error ? ' · ⚠ ' + esc(m.error) : '';
    $('#foot-l').innerHTML = (this.live ? `Canlı · ${Number(this.settings.intervalSec) || 0} sn aralıkla tarıyor` : 'Duraklatıldı') + ' · son tarama ' + t + err;
    $('#foot-r').textContent = (remote ? 'SSH · ss + /proc' : win ? 'Windows ağ yığını (PowerShell)' : 'ss + /proc') + ' · v' + (m.appVersion || '');
  },

  // ---------- Bildirim ----------
  toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = isErr ? 'err' : '';
    t.hidden = false;
    clearTimeout(this._tt);
    this._tt = setTimeout(() => { t.hidden = true; }, isErr ? 6000 : 3800);
  },

  // ---------- Diyalog ----------
  dialog(html, opts = {}) {
    if (this._closeDlg) this._closeDlg(); // tek pencere: öncekini düzgünce kapat
    const ov = $('#overlay');
    ov.innerHTML = `<div class="dialog ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true" ${opts.id ? `id="${opts.id}"` : ''}>${html}</div>`;
    ov.hidden = false;
    const prev = document.activeElement;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      ov.hidden = true; ov.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      if (this._closeDlg === close) this._closeDlg = null;
      if (opts.onClose) opts.onClose();
      if (prev && prev.focus && document.contains(prev)) prev.focus();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    ov.onmousedown = (e) => { if (e.target === ov) close(); };
    this._closeDlg = close;
    const first = $('input,select,button.primary,button.danger,.dlg-x', ov);
    if (first) first.focus();
    return { el: $('.dialog', ov), close };
  },

  closeDialog() { if (this._closeDlg) this._closeDlg(); },

  confirmKill(row) {
    const win = window.porty.platform === 'win32' && !(this.model.target && this.model.target.remote);
    const impact = row.conns > 0 ? `${row.conns} aktif bağlantı kopacak.` : 'Şu an aktif bağlantısı yok.';
    const warn = row.killWarning ? `<div class="note amber">${ic('warn')}<span>${esc(row.killWarning)}</span></div>` : '';
    const d = this.dialog(`
      <h2 id="dlg-t">${esc(row.app)} sonlandırılsın mı?</h2>
      <p><span class="mono">PID ${row.pid}</span> · <span class="mono">:${row.port}</span> portunu kullanıyor. ${impact}${win ? ' Alt süreçleri de kapatılır.' : ''}</p>
      ${warn}
      <div class="row"><button class="btn" data-x="cancel">Vazgeç</button><button class="btn danger" data-x="ok">Sonlandır</button></div>`);
    d.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'cancel') return d.close();
      b.disabled = true;
      b.textContent = 'Sonlandırılıyor…';
      let res;
      try { res = await window.porty.kill({ id: row.id }); } catch (err) { res = { ok: false, error: err.message }; }
      d.close();
      if (res.ok) this.toast(`${row.app} sonlandırıldı. :${row.port} serbest kalmalı.`);
      else if (res.needsAdmin) this.confirmElevatedKill(row);
      else this.toast(res.error || 'Süreç sonlandırılamadı.', true);
    });
  },

  // ---------- İzlenen makine: bu bilgisayar ya da SSH ile bir Linux sunucu ----------
  async hostsDialog() {
    let v;
    try { v = await window.porty.hostsGet(); } catch (e) { return this.toast(e.message, true); }
    const body = (v) => {
      const item = (id, name, sub, removable) => `<div class="hostrow ${v.target.id === id ? 'on' : ''}"><div class="col" style="flex:1;min-width:0"><b class="ell">${esc(name)}</b><span class="sub ell">${esc(sub)}</span></div>${v.target.id === id ? '<span class="gbadge">İzleniyor</span>' : `<button class="btn sm" data-h="use" data-id="${esc(id)}">İzle</button>`}${removable ? `<button class="btn sm" data-h="del" data-id="${esc(id)}" aria-label="${esc(name)} sunucusunu sil">${ic('trash', 13)}</button>` : ''}</div>`;
      return `
      <h2>İzlenen makine</h2>
      <div class="hosts">${item('local', 'Bu bilgisayar', 'Yerel tarama', false)}${v.hosts.map((h) => item(h.id, h.name, h.target + (h.port ? ':' + h.port : ''), true)).join('')}</div>
      <div class="sep"></div>
      <h3 class="dh">Sunucu ekle (Linux, SSH)</h3>
      ${v.sshAvailable ? '' : '<p class="sub" style="color:var(--amber-t)">Bu bilgisayarda OpenSSH istemcisi bulunamadı; uzak tarama çalışmaz.</p>'}
      <label>Görünen ad <input type="text" id="h-name" maxlength="40" placeholder="Üretim sunucusu" autocomplete="off" spellcheck="false"></label>
      <label>SSH adresi <input type="text" id="h-target" maxlength="320" placeholder="kullanici@sunucu ya da ssh takma adı" autocomplete="off" spellcheck="false"></label>
      <label>Port (boşsa 22 ya da ssh ayarındaki) <input type="text" id="h-port" inputmode="numeric" maxlength="5" placeholder="22" autocomplete="off"></label>
      <p class="sub">Porty parola ya da anahtar saklamaz ve sormaz: bağlantı bu bilgisayardaki <span class="mono">ssh</span> ile, senin SSH anahtarın ya da ssh-agent üzerinden kurulur. Sunucuya daha önce terminalden bağlanmış olmalısın. Sunucuda yalnızca okuma yapan sabit bir betik çalışır (<span class="mono">ss</span> ve <span class="mono">/proc</span>).</p>
      <div class="row"><button class="btn" data-x="cancel">Kapat</button><button class="btn primary" data-h="add">Sunucuyu ekle</button></div>`;
    };
    const d = this.dialog(body(v), { id: 'dlg-hosts' });
    const redraw = (nv) => { v = nv; d.el.innerHTML = body(v); };
    d.el.addEventListener('click', async (e) => {
      if (e.target.closest('button[data-x="cancel"]')) return d.close();
      const b = e.target.closest('button[data-h]');
      if (!b) return;
      try {
        if (b.dataset.h === 'add') {
          const portTxt = $('#h-port', d.el).value.trim();
          redraw(await window.porty.hostAdd({ name: $('#h-name', d.el).value, target: $('#h-target', d.el).value.trim(), port: portTxt ? Number(portTxt) : null }));
          this.toast('Sunucu eklendi. İzlemek için "İzle"ye bas.');
        } else if (b.dataset.h === 'del') {
          redraw(await window.porty.hostRemove(b.dataset.id));
        } else if (b.dataset.h === 'use') {
          b.disabled = true;
          b.textContent = 'Bağlanılıyor…';
          const nv = await window.porty.setTarget(b.dataset.id);
          d.close();
          if (this.model && this.model.error) this.toast(this.model.error, true);
          else this.toast(nv.target.remote ? `${nv.target.name} izleniyor.` : 'Bu bilgisayar izleniyor.');
        }
      } catch (err) {
        this.toast((err.message || 'İşlem başarısız.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
        b.disabled = false;
      }
    });
  },

  // ---------- Son port değişiklikleri ----------
  changesDialog() {
    const list = (this.model && this.model.changes) || [];
    const TYPE = { open: ['Açıldı', 'conn'], closed: ['Kapandı', 'idle'], exposed: ['Ağa açıldı', 'warnp'] };
    const rows = list.map((e) => `<div class="chg"><span class="mono sub">${esc(new Date(e.at).toLocaleTimeString('tr-TR'))}</span><span class="pill ${TYPE[e.type] ? TYPE[e.type][1] : ''}"><i></i>${TYPE[e.type] ? TYPE[e.type][0] : ''}</span><span class="mono">:${Number(e.port)}</span><span class="ell" style="flex:1">${esc(e.app)}</span>${e.exposed && e.type !== 'closed' ? '<span class="sub" style="color:var(--amber-t)">ağa açık</span>' : ''}</div>`).join('');
    const d = this.dialog(`
      <h2>Port değişiklikleri</h2>
      <p class="sub">Porty açıkken taramalar arasında açılan, kapanan ve ağa açık hale gelen portlar (en yeni üstte, son ${list.length} kayıt).</p>
      <div class="chgs">${rows || '<span class="sub">Henüz değişiklik yok.</span>'}</div>
      <div class="row"><button class="btn" data-x="clear" ${list.length ? '' : 'disabled'}>Listeyi temizle</button><button class="btn primary" data-x="cancel">Kapat</button></div>`, { id: 'dlg-changes' });
    d.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'clear') await window.porty.changesClear();
      d.close();
    });
  },

  // ---------- Dışa aktarma ----------
  exportDialog(ids, total) {
    const d = this.dialog(`
      <h2>Port listesini dışa aktar</h2>
      <p>${ids.length === total ? `Listedeki ${total} portun tamamı` : `Süzgece uyan ${ids.length} port (toplam ${total})`} kaydedilecek. Etiketlerin ve notların da dosyaya yazılır.</p>
      <div class="row"><button class="btn" data-x="cancel">Vazgeç</button><button class="btn" data-x="md">Markdown (.md)</button><button class="btn primary" data-x="csv">CSV (.csv)</button></div>`, { id: 'dlg-export' });
    d.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'cancel') return d.close();
      let r;
      try { r = await window.porty.exportPorts({ format: b.dataset.x, ids }); } catch (err) { r = { ok: false, error: err.message }; }
      d.close();
      if (r.ok) this.toast(`${r.rows} port kaydedildi.`);
      else if (!r.canceled) this.toast(r.error || 'Kaydedilemedi.', true);
    });
  },

  // Yetki yetmediğinde: yalnızca bu tek sonlandırma için yönetici izni istenir.
  confirmElevatedKill(row) {
    const win = window.porty.platform === 'win32';
    const d = this.dialog(`
      <h2 id="dlg-t">Yönetici izni gerekiyor</h2>
      <p><b>${esc(row.app)}</b> (<span class="mono">PID ${row.pid}</span>) başka bir kullanıcıya ya da sisteme ait olduğu için standart izinlerle kapatılamadı.</p>
      <p class="sub">${win ? 'Devam edersen Windows izin penceresi (UAC) açılır.' : 'Devam edersen sistem parola penceresi açılır.'} İzin yalnızca bu süreci sonlandırmak için kullanılır; Porty yönetici olarak çalışmaya başlamaz.</p>
      <div class="row"><button class="btn" data-x="cancel">Vazgeç</button><button class="btn danger" data-x="ok">Yönetici izniyle sonlandır</button></div>`, { id: 'dlg-elev' });
    d.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'cancel') return d.close();
      b.disabled = true;
      b.textContent = 'İzin bekleniyor…';
      let res;
      try { res = await window.porty.kill({ id: row.id, elevate: true }); } catch (err) { res = { ok: false, error: err.message }; }
      d.close();
      if (res.ok) this.toast(`${row.app} sonlandırıldı. :${row.port} serbest kalmalı.`);
      else this.toast(res.error || 'Süreç sonlandırılamadı.', true);
    });
  },

  async settingsDialog() {
    const s = this.settings;
    const a = await window.porty.assistantGet();
    const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
    const localModels = [...new Set([a.localModel, a.local.recommended, ...a.local.installed.filter((m) => !/embed|bge|nomic/i.test(m))])];
    const secs = [5, 10, 15, 30, 60];
    if (!secs.includes(s.intervalSec)) secs.push(s.intervalSec);
    secs.sort((x, y) => x - y);
    const d = this.dialog(`
      <h2>Ayarlar</h2>
      <label>Tarama sıklığı
        <select id="set-int">${secs.map((v) => opt(v, s.intervalSec, v + ' saniye')).join('')}</select>
      </label>
      <label>"Boşta" sayılma süresi
        <select id="set-idle">${opt(15, s.idleMinutes, '15 dakika')}${opt(60, s.idleMinutes, '1 saat')}${opt(360, s.idleMinutes, '6 saat')}${opt(1440, s.idleMinutes, '1 gün')}${opt(4320, s.idleMinutes, '3 gün')}</select>
      </label>
      <p class="sub">Bir servis, Porty açıkken bu süre boyunca hiç bağlantı almadıysa "boşta" olarak işaretlenir. Porty yalnızca kendi izlediği süreyi sayar.</p>
      <label class="inl"><input type="checkbox" id="set-probe" ${s.probeHttp !== false ? 'checked' : ''}> Ön yüz / API ayrımı için portları yokla</label>
      <p class="sub">Açıkken Porty, bu bilgisayardaki uygulama portlarına bir kez <span class="mono">GET /</span> isteği atıp yanıtın sayfa mı yoksa API mi olduğuna bakar. Sistem ve veritabanı portlarına, başka bilgisayarlara istek atılmaz.</p>
      <label>Port değişikliği bildirimi
        <select id="set-notify">${opt('off', s.notify || 'exposed', 'Kapalı')}${opt('exposed', s.notify || 'exposed', 'Yalnızca ağa açık portlar')}${opt('all', s.notify || 'exposed', 'Yeni açılan tüm portlar')}</select>
      </label>
      <p class="sub">Yeni bir port açıldığında ya da bir port ağa açık hale geldiğinde masaüstü bildirimi gösterilir. Tüm değişiklikler Portlar ekranındaki "Değişiklikler" listesinde tutulur.</p>
      <div class="sep"></div>
      <h3 class="dh">Asistan</h3>
      <label>Çalışma şekli
        <select id="as-prov">${opt('local', a.provider, 'Yerel model (önerilen, anahtar gerekmez)')}${opt('anthropic', a.provider, 'Anthropic API (anahtar gerekir)')}</select>
      </label>
      <div id="as-loc">
        <label>Yerel model
          <select id="as-lmodel">${localModels.map((m) => opt(m, a.localModel, m + (a.local.installed.includes(m) ? '' : ' (indirilmedi)'))).join('')}</select>
        </label>
        <span class="sub">${a.local.ollamaFound ? 'Ollama bulundu. Porty modeli yalnızca bu bilgisayardan erişilen özel bir portta kendisi çalıştırır ve kapanırken durdurur.' : '<span style="color:var(--amber-t)">Ollama bulunamadı. Asistan panelinden kurulum bağlantısına ulaşabilirsin.</span>'}</span>
      </div>
      <div id="as-anth">
        <label>Model <input type="text" id="as-model" value="${esc(a.model)}" autocomplete="off" spellcheck="false"></label>
        <label>API anahtarı <input type="password" id="as-key" placeholder="${a.hasKey ? 'Kayıtlı. Değiştirmek için yenisini yaz' : 'sk-ant-…'}" autocomplete="off" spellcheck="false"></label>
        ${a.hasKey ? '<label class="inl"><input type="checkbox" id="as-clear"> Kayıtlı anahtarı sil</label>' : ''}
        ${a.canEncrypt ? '<span class="sub">Anahtar, işletim sisteminin şifreleme deposuyla bu kullanıcıya özel saklanır.</span>' : '<span class="sub" style="color:var(--amber-t)">Bu sistemde anahtar şifrelenemiyor; anahtar kaydedilemez.</span>'}
      </div>
      <p class="sub" id="as-note"></p>
      <div class="row"><button class="btn" data-x="cancel">Kapat</button><button class="btn primary" data-x="ok">Kaydet</button></div>`);
    const sync = () => {
      const cloud = $('#as-prov', d.el).value === 'anthropic';
      $('#as-anth', d.el).hidden = !cloud;
      $('#as-loc', d.el).hidden = cloud;
      $('#as-note', d.el).textContent = cloud
        ? 'Asistana soru sorduğunda port listesi (süreç adları, portlar, adresler ve kısa özetler) Anthropic’e gönderilir; ham komut satırları gönderilmez. Sormadıkça hiçbir şey gönderilmez.'
        : 'Yerel modelde hiçbir veri bilgisayarından çıkmaz. İlk kullanımda model bir kez indirilir.';
    };
    sync();
    $('#as-prov', d.el).addEventListener('change', sync);
    d.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-x]');
      if (!b) return;
      if (b.dataset.x === 'ok') {
        try {
          this.settings = await window.porty.setSettings({ intervalSec: Number($('#set-int', d.el).value), idleMinutes: Number($('#set-idle', d.el).value), probeHttp: $('#set-probe', d.el).checked, notify: $('#set-notify', d.el).value });
          const patch = {
            provider: $('#as-prov', d.el).value,
            model: $('#as-model', d.el).value,
            localModel: $('#as-lmodel', d.el).value
          };
          const key = $('#as-key', d.el).value;
          if (key) patch.apiKey = key;
          else if ($('#as-clear', d.el) && $('#as-clear', d.el).checked) patch.apiKey = '';
          await window.porty.assistantSet(patch);
          this.renderShell();
          if (window.Assistant) window.Assistant.refreshConfig();
          this.toast('Ayarlar kaydedildi.');
        } catch (err) {
          return this.toast(err.message || 'Kaydedilemedi.', true);
        }
      }
      d.close();
    });
  },

};

// Ortak: panoya kopyala
async function copyText(text) {
  await window.porty.copy(text);
  App.toast(`${text} panoya kopyalandı`);
}

// Ortak: bir portun durum anahtarı
function statusOf(row) {
  return row.conns > 0 ? 'conn' : row.idle ? 'idle' : 'listen';
}
const STATUS_LABEL = (row) => (row.conns > 0 ? `Bağlı · ${row.conns}` : row.idle ? 'Boşta' : 'Dinliyor');
const STATUS_COLOR = { conn: '#B7F04A', listen: '#8CC8FF', idle: '#C4B5FF' };
const initial = (name) => (String(name || '?').replace(/\.exe$/i, '')[0] || '?').toUpperCase();

// Ortak: geçmiş dizisinden polyline noktaları
function polyPoints(values, w, h, max) {
  const n = values.length;
  const top = Math.max(1, max == null ? Math.max(...values, 1) : max);
  if (n === 0) return `0,${h - 2} ${w},${h - 2}`;
  if (n === 1) values = [values[0], values[0]];
  const len = values.length;
  return values.map((v, i) => `${((i * w) / (len - 1)).toFixed(1)},${(h - 3 - (v / top) * (h - 6)).toFixed(1)}`).join(' ');
}
