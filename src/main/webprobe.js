'use strict';
// Bir portun ön yüz mü (tarayıcıda açılan sayfa) yoksa arka uç mu (API) olduğunu anlamak için
// yalnızca BU makinedeki dinleyen porta tek bir "GET /" isteği atar. Hiçbir zaman dış adrese bağlanmaz,
// yönlendirmeleri yalnızca aynı port içinde ve bir kez izler, gövdenin en fazla 64 KB'ını okur.

const http = require('node:http');
const https = require('node:https');

const TIMEOUT_MS = 1500;
const MAX_BODY = 64 * 1024;
const DOC_PATHS = ['/docs', '/swagger', '/swagger-ui/index.html', '/api-docs', '/api/docs', '/redoc'];
const PROBE_GROUPS = new Set(['dev', 'app', 'container', 'vscode']);
const RETRY_MS = 60000; // HTTP konuşmayan portu en erken bu kadar sonra yeniden dene
const MAX_PARALLEL = 6;

/** Yoklanacak adres: yalnızca sürecin gerçekten dinlediği yerel adreslerden biri. */
function hostFor(binds) {
  const b = binds || [];
  if (b.some((a) => a === '0.0.0.0' || a === '127.0.0.1' || a === '::' || a === '*')) return '127.0.0.1';
  if (b.includes('::1')) return '::1';
  return b[0] || null;
}

function get(scheme, host, port, path) {
  return new Promise((resolve) => {
    const mod = scheme === 'https' ? https : http;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = mod.request(
      {
        host, port, path, method: 'GET', timeout: TIMEOUT_MS, agent: false,
        // Yerel geliştirme sunucularının kendinden imzalı sertifikaları olur; istek zaten bu makineye gidiyor.
        rejectUnauthorized: false,
        headers: { 'user-agent': 'Porty', accept: 'text/html,application/json;q=0.9,*/*;q=0.5', connection: 'close' }
      },
      (res) => {
        const chunks = [];
        let size = 0;
        const end = () => finish({
          ok: true,
          status: res.statusCode || 0,
          type: String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
          server: String(res.headers.server || res.headers['x-powered-by'] || '').slice(0, 60),
          location: String(res.headers.location || ''),
          body: Buffer.concat(chunks).toString('utf8')
        });
        res.on('data', (c) => {
          size += c.length;
          if (size <= MAX_BODY) chunks.push(c);
          else { end(); req.destroy(); }
        });
        res.on('end', end);
        res.on('error', end);
      }
    );
    req.on('timeout', () => { req.destroy(); finish({ ok: false, reason: 'timeout' }); });
    req.on('error', (e) => finish({ ok: false, reason: e.code || 'error' }));
    req.end();
  });
}

function titleOf(html) {
  const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html || '');
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 80) : '';
}

/** Aynı porta işaret eden bir yönlendirmenin yolunu döndürür; başka yere gidiyorsa null. */
function samePortPath(location, scheme, port) {
  if (!location) return null;
  if (location.startsWith('/') && !location.startsWith('//')) return location.slice(0, 300);
  try {
    const u = new URL(location);
    const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') && p === port && u.protocol === scheme + ':') return (u.pathname + u.search).slice(0, 300);
  } catch { /* geçersiz adres */ }
  return null;
}

const isHtml = (r) => r.ok && r.status >= 200 && r.status < 300 && (r.type === 'text/html' || r.type === 'application/xhtml+xml');

/** Yanıta bakıp rolü belirler (saf işlev; testlerde doğrudan kullanılır). */
function classify(r) {
  if (!r || !r.ok) return 'none';
  if (isHtml(r)) return 'frontend';
  return 'backend';
}

async function probe(binds, port, fetchImpl = get) {
  const host = hostFor(binds);
  if (!host) return { role: 'none' };
  let scheme = 'http';
  let r = await fetchImpl('http', host, port, '/');
  // Düz HTTP'ye yanıt vermeyen ama bağlantıyı kabul eden sunucu HTTPS olabilir
  if (!r.ok && r.reason !== 'timeout' && r.reason !== 'ECONNREFUSED') {
    const s = await fetchImpl('https', host, port, '/');
    if (s.ok) { r = s; scheme = 'https'; }
  }
  if (!r.ok) return { role: 'none' };
  let path = '/';
  if (r.status >= 300 && r.status < 400) {
    const next = samePortPath(r.location, scheme, port);
    if (next) {
      const f = await fetchImpl(scheme, host, port, next);
      if (f.ok) { r = f; path = next; }
    }
  }
  const role = classify(r);
  const out = { role, scheme, status: r.status, type: r.type, server: r.server, path, title: role === 'frontend' ? titleOf(r.body) : '', docs: '' };
  if (role === 'backend') {
    for (const p of DOC_PATHS) {
      const d = await fetchImpl(scheme, host, port, p);
      if (isHtml(d)) { out.docs = p; break; }
    }
  }
  return out;
}

class WebProber {
  constructor() { this.cache = new Map(); this.running = false; }

  key(row) { return `${row.port}|${row.pid}|${(row.process && row.process.started) || ''}`; }

  eligible(row) {
    return row.proto === 'TCP' && !row.protected && PROBE_GROUPS.has(row.group);
  }

  /** Bilinen sonuçları satırlara işler. */
  apply(rows) {
    for (const r of rows) {
      const c = this.cache.get(this.key(r));
      r.http = c ? c.info : null;
    }
  }

  /** Henüz bilinmeyen portları arka planda yoklar; yeni bilgi geldiyse true döner. */
  async refresh(rows, now = Date.now()) {
    if (this.running) return false;
    const todo = rows.filter((r) => {
      if (!this.eligible(r)) return false;
      const c = this.cache.get(this.key(r));
      return !c || (c.info.role === 'none' && now - c.at > RETRY_MS);
    });
    if (!todo.length) return false;
    this.running = true;
    try {
      const live = new Set(rows.map((r) => this.key(r)));
      for (const k of this.cache.keys()) if (!live.has(k)) this.cache.delete(k); // kapanan portları unut
      for (let i = 0; i < todo.length; i += MAX_PARALLEL) {
        await Promise.all(todo.slice(i, i + MAX_PARALLEL).map(async (r) => {
          let info;
          try { info = await probe(r.binds, r.port); } catch { info = { role: 'none' }; }
          this.cache.set(this.key(r), { info, at: Date.now() });
        }));
      }
      return true;
    } finally {
      this.running = false;
    }
  }
}

module.exports = { WebProber, probe, classify, titleOf, samePortPath, hostFor, DOC_PATHS };
