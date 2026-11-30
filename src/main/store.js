'use strict';
// Küçük JSON deposu: ayarlar, port rezervasyonları ve izleme durumu.

const fs = require('node:fs');
const path = require('node:path');

const VERSION = 5; // v2: tarama aralığı 15 sn; v3: asistan varsayılanı yerel model; v4: önerilen model gemma3n:e2b

const DEFAULTS = {
  version: VERSION,
  settings: { idleMinutes: 60, intervalSec: 15, probeHttp: true, notify: 'exposed' },
  labels: {},
  hosts: [],
  reservations: {},
  tracker: { seen: {} },
  assistant: { provider: 'local', model: 'claude-haiku-5-5', localModel: 'gemma3n:e2b', keyEnc: '' }
};

const MODEL_NAME = /^[a-z0-9][a-z0-9._-]*(:[a-z0-9._-]+)?$/i;

function cleanSettings(patch, base) {
  const s = { ...base };
  const p = patch && typeof patch === 'object' ? patch : {};
  if (Number.isFinite(p.idleMinutes)) s.idleMinutes = Math.min(10080, Math.max(1, Math.round(p.idleMinutes)));
  if (Number.isFinite(p.intervalSec)) s.intervalSec = Math.min(120, Math.max(5, Math.round(p.intervalSec)));
  if (typeof p.probeHttp === 'boolean') s.probeHttp = p.probeHttp;
  if (p.notify === 'off' || p.notify === 'exposed' || p.notify === 'all') s.notify = p.notify;
  return s;
}

// Etiket anahtarı: "<makine>|<PROTO>:<port>"  (makine: "local" ya da kayıtlı sunucu kimliği)
const LABEL_KEY = /^(local|h[a-z0-9]{6,16})\|(TCP|UDP):([1-9]\d{0,4})$/;
const HOST_ID = /^h[a-z0-9]{6,16}$/;
const HOST_TARGET = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}@)?[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const cleanText = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function cleanLabels(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const m = LABEL_KEY.exec(k);
    if (!m || Number(m[3]) > 65535 || !v || typeof v !== 'object') continue;
    const name = cleanText(v.name, 40);
    const note = cleanText(v.note, 200);
    if (name || note) out[k] = { name, note };
    if (Object.keys(out).length >= 2000) break;
  }
  return out;
}

function cleanHost(h) {
  if (!h || typeof h !== 'object') return null;
  const target = typeof h.target === 'string' ? h.target.trim() : '';
  if (target.length > 320 || !HOST_TARGET.test(target)) return null;
  const port = h.port == null || h.port === '' ? null : Number(h.port);
  if (port !== null && !(Number.isInteger(port) && port >= 1 && port <= 65535)) return null;
  const id = typeof h.id === 'string' && HOST_ID.test(h.id) ? h.id : null;
  return { id, name: cleanText(h.name, 40) || target, target, port };
}

function cleanHosts(raw) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (const h of raw) {
    const c = cleanHost(h);
    if (c && c.id && !out.some((x) => x.id === c.id)) out.push(c);
    if (out.length >= 30) break;
  }
  return out;
}

function cleanReservations(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const p = Number(k);
    if (Number.isInteger(p) && p >= 1 && p <= 65535 && typeof v === 'string' && v) out[p] = v.slice(0, 60);
  }
  return out;
}

function cleanAssistant(raw) {
  const a = { ...DEFAULTS.assistant };
  const r = raw && typeof raw === 'object' ? raw : {};
  if (r.provider === 'local' || r.provider === 'anthropic') a.provider = r.provider;
  else if (typeof r.provider === 'string') a.provider = r.provider; // eski sürüm değeri; aşağıda yerel modele çevrilir
  if (typeof r.model === 'string' && /^[\w.:-]{1,80}$/.test(r.model)) a.model = r.model;
  if (typeof r.localModel === 'string' && r.localModel.length <= 80 && MODEL_NAME.test(r.localModel)) a.localModel = r.localModel;
  if (typeof r.keyEnc === 'string' && /^[A-Za-z0-9+/=]{0,8192}$/.test(r.keyEnc)) a.keyEnc = r.keyEnc;
  return a;
}

class Store {
  constructor(file) {
    this.file = file;
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    this._timer = null;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = {
        version: VERSION,
        // Dosyadaki değerlere güvenilmez: her alan türüne göre doğrulanır, uymayan varsayılana döner.
        settings: cleanSettings(raw.settings, DEFAULTS.settings),
        reservations: cleanReservations(raw.reservations),
        tracker: raw.tracker && raw.tracker.seen && typeof raw.tracker.seen === 'object' ? raw.tracker : { seen: {} },
        assistant: cleanAssistant(raw.assistant),
        labels: cleanLabels(raw.labels),
        hosts: cleanHosts(raw.hosts)
      };
      // v3: anahtarı olmayan ya da eski 'ollama' seçili kullanıcılar yerel modele geçer
      const as = this.data.assistant;
      if (as.provider !== 'local' && as.provider !== 'anthropic') as.provider = 'local';
      if (as.provider === 'anthropic' && !as.keyEnc) as.provider = 'local';

      // v4: eski varsayılan (qwen2.5:3b) yerine yeni önerilen model; kullanıcının kendi seçtiği başka model korunur
      if ((raw.version || 1) < 4 && as.localModel === 'qwen2.5:3b') as.localModel = DEFAULTS.assistant.localModel;
      // Eski sürümde 4 sn varsayılandı ve dosyaya yazılmıştı; kullanıcı seçmediyse yeni varsayılana al.
      if ((raw.version || 1) < 2 && this.data.settings.intervalSec < 10) this.data.settings.intervalSec = DEFAULTS.settings.intervalSec;
    } catch { /* ilk çalıştırma ya da bozuk dosya: varsayılanlar */ }
  }

  /** Yazmayı birleştirir (en fazla ~1 sn'de bir). */
  save(immediate = false) {
    clearTimeout(this._timer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 }); // yalnızca bu kullanıcı okuyabilsin
        fs.renameSync(tmp, this.file);
      } catch (e) {
        console.error('[porty] ayarlar yazılamadı:', e.message);
      }
    };
    if (immediate) write();
    else this._timer = setTimeout(write, 1000);
  }

  getSettings() { return { ...this.data.settings }; }

  setSettings(patch) {
    const s = cleanSettings(patch, this.data.settings);
    this.data.settings = s;
    this.save();
    return { ...s };
  }

  // ---- Port etiketleri ----
  getLabels() { return this.data.labels; }

  setLabel(key, name, note) {
    const m = LABEL_KEY.exec(String(key));
    if (!m || Number(m[3]) > 65535) throw new Error('Geçersiz etiket anahtarı');
    const n = cleanText(name, 40);
    const t = cleanText(note, 200);
    if (n || t) {
      if (!this.data.labels[key] && Object.keys(this.data.labels).length >= 2000) throw new Error('Çok fazla etiket var.');
      this.data.labels[key] = { name: n, note: t };
    } else delete this.data.labels[key];
    this.save();
    return this.data.labels[key] || null;
  }

  // ---- Uzak sunucular ----
  getHosts() { return this.data.hosts.map((h) => ({ ...h })); }

  addHost(h) {
    const c = cleanHost(h);
    if (!c) throw new Error('Geçersiz sunucu adresi. Örnek: kullanici@sunucu ya da ssh takma adı.');
    if (this.data.hosts.length >= 30) throw new Error('En fazla 30 sunucu eklenebilir.');
    if (this.data.hosts.some((x) => x.target === c.target && x.port === c.port)) throw new Error('Bu sunucu zaten ekli.');
    c.id = 'h' + require('node:crypto').randomBytes(5).toString('hex');
    this.data.hosts.push(c);
    this.save(true);
    return { ...c };
  }

  removeHost(id) {
    this.data.hosts = this.data.hosts.filter((h) => h.id !== id);
    for (const k of Object.keys(this.data.labels)) if (k.startsWith(id + '|')) delete this.data.labels[k];
    this.save(true);
    return this.getHosts();
  }

  /** Asistan ayarları (şifreli anahtar dahil; renderer'a asla ham gönderilmez). */
  getAssistant() { return { ...this.data.assistant }; }

  setAssistant(patch) {
    const a = { ...this.data.assistant };
    if (patch.provider === 'anthropic' || patch.provider === 'local') a.provider = patch.provider;
    if (typeof patch.localModel === 'string' && MODEL_NAME.test(patch.localModel.trim())) a.localModel = patch.localModel.trim().slice(0, 80);
    if (typeof patch.model === 'string') a.model = patch.model.trim().slice(0, 80) || DEFAULTS.assistant.model;
    if (typeof patch.keyEnc === 'string') a.keyEnc = patch.keyEnc;
    this.data.assistant = a;
    this.save();
    return { ...a };
  }

  getReservations() { return { ...this.data.reservations }; }

  setReservation(port, name) {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('Geçersiz port');
    if (name) this.data.reservations[p] = String(name).slice(0, 60);
    else delete this.data.reservations[p];
    this.save();
    return this.getReservations();
  }
}

module.exports = { Store, DEFAULTS };
