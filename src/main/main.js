'use strict';

const { app, BrowserWindow, ipcMain, clipboard, shell, Menu, safeStorage, session, dialog, Notification } = require('electron');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

const { scan } = require('./scanner');
const { analyze, buildGraph, isProtected } = require('./analyze');
const { Tracker } = require('./tracker');
const { Store } = require('./store');
const { killProcess, probePorts, safeLocalUrl, selfPids, redact } = require('./actions');
const assistant = require('./assistant');
const localllm = require('./localllm');
const { WebProber } = require('./webprobe');
const remote = require('./remote');
const docker = require('./docker');
const changes = require('./changes');
const exporter = require('./exporter');
const prober = new WebProber();

// Geliştirme anahtarları (duman testi, örnek veri) kurulu sürümde çalışmaz.
const SMOKE = !app.isPackaged && process.argv.includes('--smoke');
const DEMO = !app.isPackaged && !!process.env.PORTY_DEMO;
if (SMOKE) {
  // Pencere başka pencerelerin arkasında kalsa da boyanmaya devam etsin; yoksa ekran görüntüleri bayat kalır.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}
const INDEX = path.join(__dirname, '..', 'renderer', 'index.html');

let win = null;
let store = null;
let tracker = null;
let latest = null; // son model
let live = true;
let scanning = null;
let timer = null;
let targetId = 'local'; // 'local' ya da kayıtlı bir uzak sunucunun kimliği
const remoteTrackers = new Map(); // uzak sunucuların izleme durumu (kalıcı değil)
let prevSnap = null; // değişiklik takibi için önceki taramanın özeti
let feed = []; // son değişiklikler
let demoHosts = null; // yalnızca örnek veri modunda (tanıtım görüntüleri)

/** Örnek veri modu: yoklama, docker ve etiketlerden gelecek bilgileri örnek dosyadan işler. Kurulu sürümde çalışmaz. */
function applyDemo(rows, d) {
  for (const r of rows) {
    if (r.proto !== 'TCP') continue;
    if (d.http && d.http[r.port]) r.http = d.http[r.port];
    if (d.labels && d.labels[r.port]) r.label = d.labels[r.port];
    if (d.containers && d.containers[r.port]) { r.container = d.containers[r.port]; r.kind = `Docker · ${r.container.name}`; }
  }
  if (Array.isArray(d.changes) && !feed.length) feed = d.changes.map((e) => ({ ...e, group: 'dev', at: Date.now() - (Number(e.ago) || 0) * 1000 }));
  if (Array.isArray(d.hosts)) demoHosts = d.hosts;
}

/** İzlenen uzak sunucu (yerel makine izleniyorsa null). */
function currentHost() {
  if (targetId === 'local') return null;
  const h = store.getHosts().find((x) => x.id === targetId);
  if (!h) { targetId = 'local'; return null; }
  return h;
}
const targetInfo = () => { const h = currentHost(); return { id: targetId, remote: !!h, name: h ? h.name : '', address: h ? h.target : '' }; };

function notifyChanges(events, mode) {
  const n = changes.summarize(changes.notable(events, mode));
  if (!n || SMOKE || !Notification.isSupported()) return;
  try {
    const note = new Notification({ title: n.title, body: n.body });
    note.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
    note.show();
  } catch { /* bildirim gösterilemedi */ }
}

// ---------- Tek örnek ----------
async function acquireLock() {
  return app.requestSingleInstanceLock();
}

// ---------- Tarama döngüsü ----------
function emitState() {
  if (latest && win && !win.isDestroyed()) win.webContents.send('porty:scan', latest);
}

async function runScan() {
  if (scanning) return scanning;
  scanning = (async () => {
    try {
      const host = currentHost();
      const scannedTarget = targetId;
      const raw = host ? await remote.scanRemote(host) : await scan();
      if (scannedTarget !== targetId) return; // tarama sürerken makine değiştirildi: bu sonuç atılır
      const model = analyze(raw);
      const settings = store.getSettings();
      if (host) {
        if (!remoteTrackers.has(host.id)) remoteTrackers.set(host.id, new Tracker());
        remoteTrackers.get(host.id).apply(model.ports, raw.scannedAt, settings.idleMinutes * 60000);
      } else {
        tracker.apply(model.ports, raw.scannedAt, settings.idleMinutes * 60000);
        // Yönetici/root modunda yerel model başlatılmaz
        localllm.setElevated(!!raw.isAdmin || (typeof process.getuid === 'function' && process.getuid() === 0));
        if (!DEMO) { // örnek veriler gerçek geçmişe karışmasın
          store.data.tracker = tracker.snapshot();
          store.save();
        }
      }
      // Kullanıcının verdiği adlar ve notlar
      const labels = store.getLabels();
      for (const r of model.ports) r.label = labels[`${targetId}|${r.proto}:${r.port}`] || null;
      // Docker: süreç adı yerine portu yayınlayan konteyner (yalnızca bu makinede)
      if (!host && !DEMO && model.ports.some((r) => r.group === 'container')) {
        try { docker.apply(model.ports, await docker.list()); } catch { /* docker yanıt vermedi */ }
      }
      if (DEMO && raw.demo) applyDemo(model.ports, raw.demo);
      // Değişiklik takibi: ilk taramada (ya da makine değişince) yalnızca başlangıç durumu alınır
      const events = changes.diff(prevSnap, model.ports, raw.scannedAt);
      prevSnap = changes.snapshot(model.ports);
      if (events.length) { feed = changes.push(feed, events); notifyChanges(events, settings.notify); }
      const probing = settings.probeHttp !== false && !DEMO && !host;
      if (probing) prober.apply(model.ports);
      latest = { ...model, graph: buildGraph(model.ports, model.connections), settings, error: null, live, appVersion: app.getVersion(), target: targetInfo(), changes: feed };
      // Ön yüz / arka uç yoklaması taramayı bekletmez; sonuç gelince arayüz yeniden çizilir.
      if (probing) {
        const mine = latest;
        prober.refresh(model.ports).then((changed) => {
          if (changed && latest === mine) { prober.apply(latest.ports); emitState(); }
        }).catch(() => {});
      }
    } catch (e) {
      console.error('[porty] tarama hatası:', redact(e.message));
      latest = { ...(latest || { meta: null, ports: [], connections: [], graph: { nodes: [], edges: [], layers: 0 }, settings: store.getSettings() }), error: redact(e.message), live, target: targetInfo(), changes: feed };
    } finally {
      scanning = null;
    }
    emitState();
    return latest;
  })();
  return scanning;
}

function schedule() {
  clearTimeout(timer);
  if (!live) return;
  const ms = store.getSettings().intervalSec * 1000;
  timer = setTimeout(async () => {
    await runScan();
    schedule();
  }, ms);
}

// ---------- Pencere ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0F1317',
    title: 'Porty',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0A0D10', symbolColor: '#B4BEC8', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  win.once('ready-to-show', () => { if (!SMOKE) win.show(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Uygulama tek sayfadır (ekranlar # ile değişir): başka hiçbir adrese, sürüklenen dosyaya ya da ağ paylaşımına gidilmez.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
  win.loadFile(INDEX);
}

const INDEX_URL = pathToFileURL(INDEX).href;

/** Yalnızca kendi penceremizin ana çerçevesi ve tam olarak index.html IPC çağırabilir. */
function trustedSender(event) {
  const frame = event.senderFrame;
  if (!frame || !win || win.isDestroyed() || frame !== win.webContents.mainFrame) return false;
  try {
    const u = new URL(frame.url);
    u.hash = '';
    u.search = '';
    return u.href === INDEX_URL;
  } catch {
    return false;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedSender(event)) throw new Error('Güvenilmeyen kaynak');
    return fn(...args);
  });
}

function registerIpc() {
  handle('porty:get-state', async () => latest || (await runScan()));
  handle('porty:refresh', async () => runScan());
  handle('porty:set-live', async (v) => {
    live = !!v;
    if (latest) latest.live = live;
    if (live) { runScan().then(schedule); } else clearTimeout(timer);
    emitState();
    return live;
  });
  handle('porty:get-settings', async () => store.getSettings());
  handle('porty:set-settings', async (patch) => {
    const s = store.setSettings(patch || {});
    schedule();
    return s;
  });
  handle('porty:get-reservations', async () => store.getReservations());
  handle('porty:set-reservation', async (port, name) => store.setReservation(port, name));
  handle('porty:probe', async (ports) => {
    const list = Array.isArray(ports) ? ports : [];
    if (!currentHost()) return probePorts(list);
    // Uzak sunucuda bağlanmayı deneyemeyiz: son taramada dinlenmeyen portlar boş sayılır.
    const used = new Set((latest ? latest.ports : []).map((r) => r.port));
    const out = {};
    for (const p of [...new Set(list)].filter((x) => Number.isInteger(x) && x >= 1 && x <= 65535).slice(0, 200)) out[p] = used.has(p) ? 'busy' : 'free';
    return out;
  });
  handle('porty:copy', async (text) => { clipboard.writeText(String(text).slice(0, 2000)); return true; });
  handle('porty:open-url', async (url) => {
    const ok = safeLocalUrl(url);
    if (!ok || currentHost()) return false; // uzak sunucunun portu bu makinede açılamaz
    await shell.openExternal(ok);
    return true;
  });
  handle('porty:reveal', async (id) => {
    // Yol arayüzden alınmaz: satır kimliğiyle son taramadaki sürecin kendi yoluna bakılır.
    const row = typeof id === 'string' && latest ? latest.ports.find((r) => r.id === id) : null;
    const p = !currentHost() && row && row.process && row.process.path;
    if (typeof p !== 'string' || !path.isAbsolute(p) || p.startsWith('\\\\') || !fs.existsSync(p)) return false;
    shell.showItemInFolder(p);
    return true;
  });
  handle('porty:kill', async ({ id, elevate } = {}) => {
    if (DEMO) return { ok: false, error: 'Örnek veri modunda süreç sonlandırılamaz.' };
    // Taze tarama ile doğrula: hedef süreç hâlâ aynı mı, korumalı mı?
    const row = latest && latest.ports.find((r) => r.id === id);
    if (!row) return { ok: false, error: 'Port artık listede değil. Listeyi yenile.' };
    const host = currentHost();
    if (host) {
      // Uzak sunucu: taze tarama ile kimliği doğrula, sonra sunucuda doğrula-ve-sonlandır (sudo kullanılmaz)
      let res;
      try {
        const rr = await remote.scanRemote(host);
        const cur = rr.processes[row.pid];
        if (!cur) res = { ok: false, error: 'Süreç artık çalışmıyor.' };
        else if (isProtected(cur, 'linux') || /^sshd/.test(cur.name)) res = { ok: false, error: 'Bu süreç korumalı (sistem süreci ya da SSH sunucusu).' };
        else if (cur.name !== row.process.name || cur.started !== row.process.started || !cur.ticks) res = { ok: false, error: 'Süreç değişmiş görünüyor (PID yeniden kullanılmış olabilir). Listeyi yenile.' };
        else res = await remote.killRemote(host, row.pid, cur.ticks);
      } catch (e) { res = { ok: false, error: e.message }; }
      await new Promise((r) => setTimeout(r, 400));
      await runScan();
      return res;
    }
    const raw = await scan();
    const current = raw.processes[row.pid];
    if (selfPids(raw.processes).has(row.pid)) return { ok: false, error: 'Porty kendini ya da üst sürecini sonlandıramaz.' };
    if (isProtected(current, raw.platform)) return { ok: false, error: 'Bu bir sistem süreci, korumalı.' };
    const res = await killProcess({
      pid: row.pid,
      expected: { name: row.process.name, started: row.process.started },
      current,
      // Yönetici izni yalnızca bu tek sonlandırma için istenir; Porty'nin kendisi yükseltilmez.
      elevate: elevate === true
    });
    await new Promise((r) => setTimeout(r, 400));
    await runScan();
    return res;
  });
  // ---- Etiketler ----
  handle('porty:set-label', async ({ id, name, note } = {}) => {
    const row = typeof id === 'string' && latest ? latest.ports.find((r) => r.id === id) : null;
    if (!row) throw new Error('Port artık listede değil.');
    row.label = store.setLabel(`${targetId}|${row.proto}:${row.port}`, name, note);
    emitState();
    return row.label;
  });
  // ---- Uzak sunucular ----
  const hostsView = () => ({ hosts: DEMO && demoHosts ? demoHosts : store.getHosts(), target: targetInfo(), sshAvailable: !!remote.sshPath() });
  const switchTarget = async (id) => {
    targetId = id;
    prevSnap = null;
    feed = [];
    latest = null;
    clearTimeout(timer);
    if (scanning) { try { await scanning; } catch { /* önceki tarama */ } }
    await runScan();
    if (!SMOKE) schedule();
    return hostsView();
  };
  handle('porty:hosts-get', async () => hostsView());
  handle('porty:host-add', async (h) => { store.addHost(h || {}); return hostsView(); });
  handle('porty:host-remove', async (id) => {
    if (typeof id !== 'string') return hostsView();
    store.removeHost(id);
    remoteTrackers.delete(id);
    return targetId === id ? switchTarget('local') : hostsView();
  });
  handle('porty:set-target', async (id) => {
    if (id !== 'local' && !store.getHosts().some((h) => h.id === id)) throw new Error('Sunucu bulunamadı.');
    return switchTarget(id);
  });
  // ---- Değişiklikler ve dışa aktarma ----
  handle('porty:changes-clear', async () => { feed = []; if (latest) latest.changes = feed; emitState(); return true; });
  handle('porty:export', async ({ format, ids } = {}) => {
    if (!latest || !latest.meta) return { ok: false, error: 'Henüz tarama yok.' };
    const fmt = format === 'md' ? 'md' : 'csv';
    const want = Array.isArray(ids) ? new Set(ids.filter((x) => typeof x === 'string').slice(0, 5000)) : null;
    const rows = want ? latest.ports.filter((r) => want.has(r.id)) : latest.ports;
    const text = fmt === 'md' ? exporter.toMarkdown(rows, latest.meta) : exporter.toCsv(rows);
    if (SMOKE) return { ok: true, rows: rows.length, bytes: Buffer.byteLength(text), head: text.slice(0, 200) };
    const safeHost = String(latest.meta.hostname || 'porty').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40);
    // Dosyanın yeri yalnızca işletim sisteminin kaydetme penceresinde, kullanıcı tarafından seçilir.
    const r = await dialog.showSaveDialog(win, {
      title: 'Port listesini kaydet',
      defaultPath: path.join(app.getPath('documents'), `porty-${safeHost}-${new Date().toISOString().slice(0, 10)}.${fmt}`),
      filters: fmt === 'md' ? [{ name: 'Markdown', extensions: ['md'] }] : [{ name: 'CSV', extensions: ['csv'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { fs.writeFileSync(r.filePath, text, 'utf8'); } catch (e) { return { ok: false, error: 'Dosya yazılamadı: ' + e.message }; }
    return { ok: true, rows: rows.length, path: r.filePath };
  });
  // ---- Asistan ----
  const assistantView = async () => {
    const a = store.getAssistant();
    const local = await localllm.status(a.localModel);
    return { provider: a.provider, model: a.model, localModel: a.localModel, hasKey: !!a.keyEnc, canEncrypt: await safeStorage.isAsyncEncryptionAvailable(), local };
  };
  const readKey = async () => {
    const a = store.getAssistant();
    if (!a.keyEnc) return '';
    try { return (await safeStorage.decryptStringAsync(Buffer.from(a.keyEnc, 'base64'))).result; } catch { return ''; }
  };
  const sendToUi = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
  handle('porty:assistant-get', async () => assistantView());
  handle('porty:assistant-set', async (patch) => {
    patch = patch || {};
    const next = { ...patch };
    delete next.keyEnc;
    if (next.localModel !== undefined && !localllm.MODEL_RE.test(String(next.localModel))) throw new Error('Geçersiz model adı.');
    if (typeof patch.apiKey === 'string') {
      const key = patch.apiKey.trim();
      if (!key) next.keyEnc = '';
      else {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Bu sistemde anahtar şifrelenemiyor; anahtar saklanmadı.');
        // Linux'ta anahtar deposu yoksa Electron sabit bir anahtarla "şifreler"; bu gerçek koruma değildir.
        if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') throw new Error('Bu sistemde güvenli anahtar deposu (keyring) yok; anahtar saklanmadı.');
        next.keyEnc = (await safeStorage.encryptStringAsync(key)).toString('base64');
      }
    }
    store.setAssistant(next);
    store.save(true);
    return assistantView();
  });
  handle('porty:assistant-chat', async ({ messages, focusId, streamId } = {}) => {
    try {
      const cfg = store.getAssistant();
      const text = await assistant.chat({
        cfg,
        apiKey: cfg.provider === 'anthropic' ? await readKey() : '',
        messages,
        context: assistant.buildContext(latest, typeof focusId === 'string' ? focusId : '', { maxChars: cfg.provider === 'anthropic' ? 14000 : 6000, includeCmd: cfg.provider !== 'anthropic' }),
        onDelta: (t) => sendToUi('porty:assistant-delta', { streamId, text: t })
      });
      return { ok: true, text };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  let pulling = false;
  handle('porty:assistant-pull', async (name) => {
    const model = String(name || store.getAssistant().localModel || localllm.RECOMMENDED);
    if (!localllm.MODEL_RE.test(model)) return { ok: false, error: 'Geçersiz model adı.' };
    if (pulling) return { ok: false, error: 'Bir indirme zaten sürüyor.' };
    pulling = true;
    try {
      await localllm.pull(model, (p) => sendToUi('porty:assistant-pull', { model, ...p }));
      store.setAssistant({ localModel: model });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      pulling = false;
    }
  });
  handle('porty:assistant-warm', async () => {
    const a = store.getAssistant();
    if (a.provider === 'local') localllm.warm(a.localModel); // beklemeden: arka planda yüklensin
    return true;
  });
  handle('porty:open-ollama-site', async () => { await shell.openExternal('https://ollama.com/download'); return true; });
}

// ---------- Duman testi (geliştirme): her ekranın görüntüsünü alır ----------
async function smoke() {
  const outArg = process.argv.find((a) => a.startsWith('--smoke-out='));
  const outDir = outArg ? outArg.slice('--smoke-out='.length) : path.join(app.getPath('temp'), 'porty-smoke');
  fs.mkdirSync(outDir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const report = {};
  win.setSize(1440, 900);
  win.showInactive(); // gizli pencere yeniden boyanmıyor; ekran görüntüleri bayat kalmasın
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await wait(3500);
  const js = (code) => win.webContents.executeJavaScript(code);
  // Gizli pencerede kare bir adım geriden gelebilir: yeniden boyatıp bekle
  const shot = async (name) => { win.webContents.invalidate(); await wait(500); win.webContents.invalidate(); await wait(400); fs.writeFileSync(path.join(outDir, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
  for (const route of ['ports', 'connections', 'free']) {
    await js(`location.hash = '#/${route}'`);
    await wait(1200);
    report[route] = await js(`({ rows: document.querySelectorAll('.prow, .crow, .node, .sugg').length, text: document.querySelector('main') ? document.querySelector('main').innerText.slice(0, 300) : '' })`);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, `${route}.png`), img.toPNG());
  }
  // Süzgeç düğmeleri: ilk açılışta ve başka ekrandan dönünce çalışmalı
  await js(`location.hash = '#/ports'`);
  await wait(800);
  const filterProbe = `(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    const n = () => document.querySelectorAll('.prow').length;
    const out = { all: n() };
    document.querySelector('[data-a=status][data-v=listen]').click(); await w(150); out.listen = n();
    document.querySelector('[data-a=status][data-v=conn]').click(); await w(150); out.conn = n();
    document.querySelector('[data-a=status][data-v=all]').click(); await w(150); out.backToAll = n();
    document.querySelector('[data-a=stat][data-v=exposed]').click(); await w(150); out.exposedCard = n();
    document.querySelector('[data-a=stat][data-v=exposed]').click(); await w(150); out.cardToggleOff = n();
    return out;
  })()`;
  report.filters1 = await js(filterProbe);
  // Kaydırma: tablo kırpılmamalı, #view içerik kadar uzayıp kaydırılabilmeli
  report.scroll = await js(`(async () => {
    const v = document.getElementById('view'), card = document.querySelector('.tablecard');
    const out = { viewClient: v.clientHeight, viewScroll: v.scrollHeight, cardH: Math.round(card.getBoundingClientRect().height), rows: document.querySelectorAll('.prow').length };
    v.scrollTop = 100000; await new Promise((r) => setTimeout(r, 100));
    out.scrolled = v.scrollTop;
    v.scrollTop = 0;
    return out;
  })()`);
  await js(`location.hash = '#/connections'`);
  await wait(600);
  await js(`location.hash = '#/ports'`);
  await wait(800);
  report.filters2 = await js(filterProbe);
  // Bağlantılar: kutuya tıklayınca tablo süzülmeli, tekrar tıklayınca açılmalı (ekran gidip gelindikten sonra da)
  await js(`location.hash = '#/connections'`);
  await wait(700);
  await js(`location.hash = '#/ports'`);
  await wait(500);
  await js(`location.hash = '#/connections'`);
  await wait(900);
  report.mapFocus = await js(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    const rows = () => document.querySelectorAll('#crows .crow').length;
    const out = { before: rows() };
    const node = document.querySelector('.node:not(.dim)');
    if (!node) return Object.assign(out, { note: 'düğüm yok' });
    node.click(); await w(200);
    out.focused = rows(); out.chip = !!document.querySelector('#focuschip button');
    document.querySelector('.node.on').click(); await w(200);
    out.after = rows();
    return out;
  })()`);
  await js(`location.hash = '#/ports'`);
  await wait(800);
  // Gruplar: her grup düğmesi yalnızca o grubu göstermeli
  report.groups = await js(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { chips: [...document.querySelectorAll('[data-a=group]')].map((b) => b.innerText.replace(/\\s+/g, ' ').trim()), headers: document.querySelectorAll('.grow').length };
    const chip = document.querySelectorAll('[data-a=group][data-v]:not([data-v=all])')[0];
    if (chip) { chip.click(); await w(150); out.firstGroup = chip.dataset.v; out.firstGroupRows = document.querySelectorAll('.prow').length; }
    document.querySelector('[data-a=group][data-v=all]').click(); await w(150);
    return out;
  })()`);
  await wait(900);
  await shot('ports-grouped');
  // Etkileşim: bir satıra tıkla -> ortada açılan ayrıntı kartı, sonra sonlandırma onayı
  await wait(300);
  report.select = await js(`(() => { const want = ${JSON.stringify(String(Number(process.env.PORTY_SMOKE_DETAIL) || ''))}; const all = [...document.querySelectorAll('.prow .main')]; const b = (want && all.find(x => x.querySelector('.portno') && x.querySelector('.portno').innerText.trim() === want)) || all.find(x => /Bağlı · [1-9]/.test(x.innerText)) || document.querySelector('.prow .main'); b.click(); const big = document.querySelector('#dlg-detail .big'); return big ? big.innerText + ' | ' + document.querySelector('#dlg-detail .dcard .sum').innerText : 'detay yok'; })()`);
  await wait(900);
  await shot('detail');
  // Ön yüz / API rozetleri ve ayrıntıdaki Web bölümü
  report.roles = await js(`({ rows: [...document.querySelectorAll('.prow')].filter((r) => r.querySelector('.role')).map((r) => r.querySelector('.portno').innerText + ' ' + r.querySelector('.role').innerText + ' | ' + r.querySelector('.sub.ell').innerText), web: (document.querySelector('#dlg-detail .websec') || {}).innerText || '', buttons: [...document.querySelectorAll('#dlg-detail .dlg-foot button')].map((b) => b.innerText.trim()) })`);
  // Etiket: yazarken tarama gelse de metin kaybolmamalı; kaydedilince satırda görünmeli; sonra temizlenir
  if (!DEMO) report.label = await js(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    const box = () => document.getElementById('dlg-detail');
    const out = {};
    const id = box().querySelector('[data-a=savelabel]').dataset.id;
    const inp = box().querySelector('#lbl-name');
    inp.focus(); inp.value = 'Smoke Etiketi';
    await window.porty.refresh(); await w(400);
    out.keptWhileTyping = box().querySelector('#lbl-name').value;
    box().querySelector('#lbl-note').value = 'deneme notu';
    box().querySelector('[data-a=savelabel]').click(); await w(500);
    const row = App.model.ports.find((r) => r.id === id);
    out.saved = row.label;
    out.headName = box().querySelector('.dh-name b').innerText;
    out.rowText = [...document.querySelectorAll('.prow .main')].find((b) => b.dataset.id === id).querySelector('.app').innerText.replace(/\\s+/g, ' ');
    out.exportCsv = await window.porty.exportPorts({ format: 'csv', ids: [id] });
    out.exportMd = await window.porty.exportPorts({ format: 'md' });
    await window.porty.setLabel({ id, name: '', note: '' }); await w(300);
    out.cleared = App.model.ports.find((r) => r.id === id).label;
    return out;
  })()`);
  // Docker ayrıntısı ve değişiklik listesi
  report.docker = await js(`App.model.ports.filter((r) => r.container).map((r) => r.port + ' ' + r.kind + ' [' + r.container.project + '/' + r.container.service + ']')`);
  report.target = await js(`JSON.stringify(App.model.target) + ' değişiklik:' + (App.model.changes || []).length`);
  // Açık pencere taramada yenilenmeli (kapanmamalı)
  report.detailSurvivesScan = await js(`(async () => { await window.porty.refresh(); await new Promise((r) => setTimeout(r, 400)); return !!document.querySelector('#dlg-detail .big'); })()`);
  report.dialog = await js(`(() => { const k = document.querySelector('#dlg-detail button[data-a=kill]:not([disabled])'); if (!k) return 'kapatılabilir buton yok'; k.click(); const d = document.querySelector('.dialog h2'); return d ? d.innerText : 'diyalog yok'; })()`);
  await wait(300);
  await shot('dialog');
  await js(`document.querySelector('.dialog [data-x=cancel]') && document.querySelector('.dialog [data-x=cancel]').click()`);
  // Asistan paneli (yapılandırılmamış durum) ve ayarlar penceresi
  await js(`document.querySelector('#ai-fab').click()`);
  await wait(500);
  report.assistant = await js(`({ open: !document.querySelector('#assistant').hidden, cfgNotice: !!document.querySelector('.ai-cfg'), sugg: document.querySelectorAll('#ai-sugg .chip').length })`);
  await shot('assistant');
  // Gerçek yerel model denemesi (yalnızca PORTY_SMOKE_LLM=1 ile): akışlı yanıt ve konu koruması
  if (process.env.PORTY_SMOKE_LLM) try {
    report.llmCfg = await js(`window.porty.assistantGet().then((a) => ({ provider: a.provider, ready: a.local.modelReady, model: a.localModel }))`);
    const t0 = Date.now();
    await js(`window.Assistant.send('3000 portunu hangi süreç kullanıyor, nasıl bulurum?')`);
    report.llmAnswer = await js(`document.querySelector('#ai-msgs .msg:last-child').innerText.slice(0, 700)`);
    report.llmSeconds = Math.round((Date.now() - t0) / 100) / 10;
    await shot('assistant-answer');
    await js(`window.Assistant.send('Bana bir pasta tarifi ver')`);
    report.llmOffTopic = await js(`document.querySelector('#ai-msgs .msg:last-child').innerText.slice(0, 300)`);
  } catch (e) { report.llmError = String(e.message || e); }
  // Modeli-indir akışı (yalnızca PORTY_SMOKE_PULL=<küçük model> ile): kart, ilerleme, hazır olma
  if (process.env.PORTY_SMOKE_PULL) try {
    const m = String(process.env.PORTY_SMOKE_PULL).replace(/[^a-z0-9.:_-]/gi, '');
    await js(`window.porty.assistantSet({ localModel: '${m}' }).then(() => window.Assistant.refreshConfig())`);
    await wait(600);
    report.pullCard = await js(`(document.querySelector('.ai-cfg') || {}).innerText || 'kart yok'`);
    await js(`document.querySelector('[data-ai=pull]').click()`);
    await wait(2500);
    report.pullProgress = await js(`(document.querySelector('.ai-cfg') || {}).innerText || 'kart yok'`);
    await shot('assistant-pull');
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) { ready = await js(`window.porty.assistantGet().then((a) => a.local.modelReady)`); if (!ready) await wait(2000); }
    report.pullReady = ready;
  } catch (e) { report.pullError = String(e.message || e); }
  if (process.env.PORTY_SMOKE_PULL) await js(`window.porty.assistantSet({ localModel: 'gemma3n:e2b' }).then(() => window.Assistant.refreshConfig())`);
  await js(`document.querySelector('#assistant [data-ai=close]').click()`);
  await js(`document.querySelector('#btn-settings').click()`);
  await wait(500);
  report.settings = await js(`({ interval: document.querySelector('#set-int').value, options: [...document.querySelectorAll('#set-int option')].map((o) => o.value) })`);
  await shot('settings');
  await js(`document.querySelector('.dialog [data-x=cancel]').click()`);
  // Makine değiştirme: pencere açılır; var olmayan bir sunucuya geçiş anlaşılır hata verir ve yerel makineye dönülür
  await js(`document.querySelector('#btn-machine').click()`);
  await wait(500);
  await shot('hosts');
  if (!DEMO) report.hosts = await js(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    document.querySelector('#btn-machine').click(); await w(500);
    out.dialog = !!document.querySelector('#dlg-hosts'); out.rows = document.querySelectorAll('#dlg-hosts .hostrow').length;    try { await window.porty.hostAdd({ name: 'x', target: '-oProxyCommand=calc' }); out.badTarget = 'kabul edildi!'; } catch (e) { out.badTarget = 'reddedildi'; }
    const v = await window.porty.hostAdd({ name: 'Smoke sunucu', target: 'porty-smoke-test.invalid', port: null });
    const h = v.hosts.find((x) => x.target === 'porty-smoke-test.invalid');
    try {
      const nv = await window.porty.setTarget(h.id); await w(300);
      out.remoteTarget = nv.target.remote; out.remoteError = App.model.error; out.hostShown = document.querySelector('#host').innerText + ' | ' + document.querySelector('#oslabel').innerText;
    } finally {
      const back = await window.porty.hostRemove(h.id); await w(300);
      out.backToLocal = back.target.id; out.hostsLeft = back.hosts.filter((x) => x.target === 'porty-smoke-test.invalid').length;
    }
    await w(600);
    out.localRows = App.model.ports.length; out.localError = App.model.error;
    const x = document.querySelector('#dlg-hosts [data-x=cancel]'); if (x) x.click();
    return out;
  })()`);
  await js(`location.hash = '#/ports'`);
  await wait(500);
  report.changesDialog = await js(`(async () => { document.querySelector('[data-a=changes]').click(); await new Promise((r) => setTimeout(r, 300)); const ok = !!document.querySelector('#dlg-changes'); const x = document.querySelector('#dlg-changes [data-x=cancel]'); if (x) x.click(); return ok; })()`);
  // Gerçek sonlandırma testi: PORTY_SMOKE_KILL_PORT ile başlatılmış sahte bir sunucuyu kapat
  const kp = process.env.PORTY_SMOKE_KILL_PORT;
  if (kp) {
    await js(`document.querySelector('#q').value = '${Number(kp)}'; document.querySelector('#q').dispatchEvent(new Event('input', { bubbles: true }))`);
    await wait(500);
    report.killBefore = await js(`document.querySelectorAll('.prow').length`);
    await js(`document.querySelector('#toast').textContent = ''; document.querySelector('.prow .kill').click()`);
    await wait(300);
    await js(`document.querySelector('.dialog [data-x=ok]').click()`);
    // Sonlandırma = taze tarama + doğrula-ve-sonlandır + yeniden tarama: bitene kadar bekle (en çok 30 sn)
    for (let i = 0; i < 60; i++) {
      await wait(500);
      report.killToast = await js(`document.querySelector('#toast').innerText`);
      if (report.killToast) break;
    }
    report.killElevDialog = await js(`!!document.querySelector('#dlg-elev')`);
    report.killAfter = await js(`document.querySelectorAll('.prow').length`);
  }
  report.errors = await js('window.__errors || []');
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log('SMOKE_OK ' + outDir);
  app.quit();
}

app.whenReady().then(async () => {
  if (!(await acquireLock())) { app.quit(); return; }
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  store = new Store(path.join(app.getPath('userData'), 'porty-data.json'));
  tracker = new Tracker(store.data.tracker);
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32') app.setAppUserModelId('com.porty.app'); // bildirimler Porty adıyla görünsün
  // Uygulama hiçbir tarayıcı iznine (kamera, konum, bildirim...) ihtiyaç duymaz: hepsi reddedilir.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  registerIpc();
  createWindow();
  runScan().then(() => { if (!SMOKE) schedule(); });
  if (SMOKE) smoke().catch((e) => { console.error('SMOKE_FAIL', e); app.exit(1); });
});

app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', () => { clearTimeout(timer); localllm.stopServer(); if (store) store.save(true); });
