'use strict';
// Yerel model: Porty, kullanıcının makinesindeki Ollama'yı her oturumda rastgele seçtiği boş bir yerel portta
// (127.0.0.1) kendisi başlatır ve küçük bir modelle konuşur. Böylece API anahtarı gerekmez, veri bilgisayardan çıkmaz.
// Yalnızca Porty'nin kendi başlattığı sunucuya güvenilir: portta önceden duran başka bir programa asla veri gönderilmez.
// 11434 kasıtlı olarak kullanılmaz: orada başka bir Ollama ya da bir SSH yönlendirmesi olabilir.

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { sys32, safeCwd, safeEnv } = require('./actions');

const HOST = '127.0.0.1';
let port = 0; // sunucu başlatılırken seçilir
const base = () => `http://${HOST}:${port}`;
let elevated = false;

/** Yönetici/root modunda yerel model başlatılmaz: kullanıcı klasöründeki bir program yükseltilmiş yetkiyle çalışmasın. */
function setElevated(v) { elevated = !!v; if (elevated) stopServer(); }

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen({ port: 0, host: HOST, exclusive: true }, () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
const RECOMMENDED = 'gemma3n:e2b'; // etkin 2B; denenen 1-4B adaylar içinde Türkçesi en tutarlısı (qwen2.5:3b Çince'ye kayıyor, llama3.2:3b döngüye giriyor)
// Yalnızca Ollama'nın resmi kitaplığındaki modeller: "/" yok, yani başka bir sunucudan indirme yaptırılamaz.
const MODEL_RE = /^[a-z0-9][a-z0-9._-]*(:[a-z0-9._-]+)?$/i;

let child = null;
let starting = null;

function candidates() {
  const list = [];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) list.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'));
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) if (base) list.push(path.join(base, 'Ollama', 'ollama.exe'));
  } else {
    list.push('/usr/local/bin/ollama', '/usr/bin/ollama', '/opt/homebrew/bin/ollama', path.join(os.homedir(), '.local', 'bin', 'ollama'));
  }
  return list;
}

function whichOllama() {
  return new Promise((resolve) => {
    // where.exe mutlak yolla ve System32'den çalıştırılır; böylece çalışma klasöründeki sahte ollama.exe bulunmaz.
    const cmd = process.platform === 'win32' ? sys32('where.exe') : 'which';
    execFile(cmd, ['ollama'], { windowsHide: true, timeout: 4000, cwd: safeCwd(), env: safeEnv() }, (err, out) => {
      if (err) return resolve(null);
      const found = String(out).split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
      resolve(found && path.isAbsolute(found) ? found : null);
    });
  });
}

/** Ollama programının yolunu bulur (yoksa null). */
async function findOllama() {
  for (const c of candidates()) if (fs.existsSync(c)) return c;
  return whichOllama();
}

function modelsDir() {
  return process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
}

/** İndirilmiş modellerin adları: sunucuyu başlatmadan manifest klasöründen okunur. */
function installedModels() {
  const root = path.join(modelsDir(), 'manifests', 'registry.ollama.ai', 'library');
  const out = [];
  try {
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const tag of fs.readdirSync(dir)) { const full = `${name}:${tag}`; if (MODEL_RE.test(full)) out.push(full); }
    }
  } catch { /* klasör yok: hiç model yok */ }
  return out.sort();
}

function hasModel(name) {
  const list = installedModels();
  return list.includes(name) || (!name.includes(':') && list.includes(name + ':latest'));
}

async function ping(timeoutMs = 1500) {
  try {
    const r = await fetch(base() + '/api/version', { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return false;
    const j = await r.json();
    return !!(j && j.version);
  } catch {
    return false;
  }
}

/** Özel portta sunucu yoksa başlatır. */
async function ensureServer() {
  if (elevated) throw new Error('Yönetici modunda yerel asistan kapalıdır. Asistanı kullanmak için Porty\u2019yi normal modda başlat.');
  if (child && (await ping())) return; // yalnızca kendi başlattığımız sunucu
  if (starting) return starting;
  starting = (async () => {
    const exe = await findOllama();
    if (!exe) throw new Error('Ollama bulunamadı. Yerel model için Ollama kurulu olmalı (ollama.com/download).');
    stopServer();
    port = await freePort();
    child = spawn(exe, ['serve'], {
      // Ollama'ya kullanıcının ortamındaki API anahtarları / parolalar aktarılmaz
      env: safeEnv({ OLLAMA_HOST: `${HOST}:${port}`, OLLAMA_KEEP_ALIVE: '5m' }),
      cwd: path.dirname(exe),
      windowsHide: true,
      stdio: 'ignore'
    });
    child.on('exit', () => { child = null; });
    child.on('error', () => { child = null; });
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await ping(800)) return;
      if (!child) break;
    }
    throw new Error('Yerel model sunucusu başlatılamadı.');
  })().finally(() => { starting = null; });
  return starting;
}

function stopServer() {
  if (child) {
    const pid = child.pid;
    try {
      // Ollama model çalıştırıcısını alt süreç olarak başlatır; ağacın tamamını kapat ki GPU belleği boşalsın.
      if (process.platform === 'win32' && pid) require('node:child_process').spawnSync(sys32('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000, cwd: safeCwd(), env: safeEnv() });
      else child.kill();
    } catch { /* zaten kapanmış */ }
    child = null;
  }
}

async function* ndjson(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { yield JSON.parse(line); } catch { /* bozuk satır */ } }
    }
  }
  if (buf.trim()) { try { yield JSON.parse(buf); } catch { /* yoksay */ } }
}

/** Modeli indirir; onProgress({status, pct}) çağrılır. */
async function pull(name, onProgress = () => {}) {
  if (!MODEL_RE.test(name)) throw new Error('Geçersiz model adı.');
  await ensureServer();
  const res = await fetch(base() + '/api/pull', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: name, stream: true })
  });
  if (!res.ok) throw new Error('İndirme başlatılamadı (' + res.status + ').');
  let ok = false;
  for await (const m of ndjson(res)) {
    if (m.error) throw new Error(String(m.error).slice(0, 200));
    const pct = m.total ? Math.min(100, Math.round((m.completed / m.total) * 100)) : null;
    onProgress({ status: m.status || '', pct, total: m.total || 0, completed: m.completed || 0 });
    if (m.status === 'success') ok = true;
  }
  if (!ok) throw new Error('İndirme tamamlanamadı.');
}

/** Akışlı sohbet; her parça için onDelta(text) çağrılır, tüm metni döndürür. */
async function chat({ model, system, messages, onDelta = () => {}, signal }) {
  if (!MODEL_RE.test(model || '')) throw new Error('Geçersiz model adı.');
  if (!hasModel(model)) throw new Error(`"${model}" modeli indirilmemiş. Asistan panelinden indirebilirsin.`);
  await ensureServer();
  let res;
  try {
    res = await fetch(base() + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        think: false,
        keep_alive: '5m',
        options: { temperature: 0.2, num_ctx: 8192, num_predict: 900 },
        messages: [{ role: 'system', content: system }, ...messages]
      }),
      signal: signal || AbortSignal.timeout(180000)
    });
  } catch (e) {
    throw new Error('Yerel modele ulaşılamadı: ' + e.message);
  }
  if (!res.ok) {
    let d = '';
    try { d = (await res.json()).error || ''; } catch { /* gövde yok */ }
    throw new Error(`Yerel model hata verdi (${res.status}). ${String(d).slice(0, 160)}`.trim());
  }
  let text = '';
  for await (const m of ndjson(res)) {
    if (m.error) throw new Error(String(m.error).slice(0, 200));
    const piece = m.message && m.message.content;
    if (piece) { text += piece; onDelta(piece); }
  }
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) throw new Error('Model boş yanıt verdi.');
  return text;
}

/** Modeli belleğe önceden yükler: ilk sorudaki bekleme 10-20 sn'den birkaç saniyeye iner. */
async function warm(model) {
  if (!MODEL_RE.test(model || '') || !hasModel(model)) return false;
  try {
    await ensureServer();
    const r = await fetch(base() + '/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, keep_alive: '5m' }),
      signal: AbortSignal.timeout(120000)
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function status(wanted) {
  const exe = await findOllama();
  const installed = installedModels();
  const model = wanted || RECOMMENDED;
  return { ollamaFound: !!exe, installed, model, modelReady: hasModel(model), recommended: RECOMMENDED, running: !!child && (await ping(400)), blocked: elevated };
}

module.exports = { chat, pull, warm, status, ensureServer, stopServer, setElevated, findOllama, installedModels, hasModel, RECOMMENDED, MODEL_RE };
